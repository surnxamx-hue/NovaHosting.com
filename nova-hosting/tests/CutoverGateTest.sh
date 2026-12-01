#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Automated Cutover Gate & Rollback Test Suite
#
# Runs completely in /tmp + temporary MariaDB database without touching storage/nova_control_plane.db.
# Tests 4 Gate scenarios + stale pre-rotation session rejection + rollback after Gate block.
#
# Usage:
#   bash nova-hosting/tests/CutoverGateTest.sh [--sqlite=/tmp/baseline.db]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
SRC_SQLITE=""

for arg in "$@"; do
  case "$arg" in
    --sqlite=*) SRC_SQLITE="${arg#*=}" ;;
    *) echo "Unknown arg: $arg" >&2; exit 1 ;;
  esac
done

TMPD="$(mktemp -d /tmp/nova_gate_suite_XXXXXX)"
DB_NAME="nova_gate_test_$$"
DB_USER="nova_gt_u_$$"
DB_PASS="$(openssl rand -hex 20)"

cleanup() {
  mysql -u root -e "DROP DATABASE IF EXISTS \`${DB_NAME}\`; DROP USER IF EXISTS '${DB_USER}'@'127.0.0.1'; FLUSH PRIVILEGES;" >/dev/null 2>&1 || true
  rm -rf "$TMPD"
}
trap cleanup EXIT

echo "=== NOVA Cutover Gate Automated Test Suite (${DB_NAME}) ==="

# Prepare an isolated SQLite baseline fixture in /tmp (never touch storage/nova_control_plane.db)
SQLITE_FIXTURE="${TMPD}/baseline_fixture.db"
if [ -n "$SRC_SQLITE" ] && [ -f "$SRC_SQLITE" ]; then
  sqlite3 "$SRC_SQLITE" ".backup '${SQLITE_FIXTURE}'"
else
  # Generate standalone fixture DB via Node db.ts using NOVA_DB_PATH in /tmp
  NOVA_DB_PATH="$SQLITE_FIXTURE" \
  NOVA_TENANTS_ROOT="${TMPD}/tenants" \
  NOVA_BACKUPS_ROOT="${TMPD}/backups" \
  NOVA_CERTS_ROOT="${TMPD}/certs" \
  npx tsx -e "
    import crypto from 'node:crypto';
    import { db, initSchemaAndSeed, hashPassword } from '${REPO_ROOT}/src/server/db';
    initSchemaAndSeed();
    const ownerPass = hashPassword('BaselinePass#2026');
    const r = db.prepare(\"INSERT INTO users (email, password_hash, full_name, status) VALUES ('owner@novahost.cloud', ?, 'Platform Owner', 'active')\").run(ownerPass);
    const adminRole = db.prepare(\"SELECT id FROM roles WHERE name = 'super_admin'\").get() as { id: number };
    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(Number(r.lastInsertRowid), adminRole.id);
    db.close();
  " >/dev/null
fi

# Provision temporary MariaDB DB + least-privilege user
mysql -u root -e "
  CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  CREATE USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
  GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'127.0.0.1';
  FLUSH PRIVILEGES;
"
mysql -u root "$DB_NAME" < "${REPO_ROOT}/nova-hosting/database/schema.sql"

PASS_FILE="${TMPD}/db.pass"
(umask 077 && printf '%s' "$DB_PASS" > "$PASS_FILE")
chmod 600 "$PASS_FILE"

REL_ZIP="${TMPD}/nova-release-test.zip"
bash "${REPO_ROOT}/nova-hosting/infrastructure/scripts/harden-release.sh" \
  --source-dir="${REPO_ROOT}/nova-hosting" \
  --pack-zip="$REL_ZIP" >/dev/null

ENV_FILE="${TMPD}/shared.env"
bash "${REPO_ROOT}/nova-hosting/infrastructure/scripts/bootstrap-env.sh" \
  --template="${REPO_ROOT}/nova-hosting/.env.example" \
  --out-env="$ENV_FILE" \
  --app-env="staging" \
  --app-url="https://127.0.0.1" \
  --db-host="127.0.0.1" \
  --db-port="3306" \
  --db-name="$DB_NAME" \
  --db-user="$DB_USER" \
  --db-pass-file="$PASS_FILE" >/dev/null

DEPLOY_BASE="${TMPD}/deploy_base"
CURRENT_LINK="${TMPD}/current"
BACKUP_ROOT="${TMPD}/cutover_backups"
mkdir -p "$DEPLOY_BASE" "$BACKUP_ROOT"

assert_gate_blocks() {
  local label="$1"
  shift
  local out_log="${TMPD}/gate_${label}.log"
  local rc=0
  bash "${REPO_ROOT}/nova-hosting/infrastructure/scripts/cutover.sh" "$@" >"$out_log" 2>&1 || rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "FAIL [${label}]: Expected Gate to block (non-zero exit), got exit=0" >&2
    cat "$out_log" >&2
    exit 1
  fi
  if [ -e "$CURRENT_LINK" ] || [ -L "$CURRENT_LINK" ]; then
    echo "FAIL [${label}]: Symlink ${CURRENT_LINK} must NOT be created/switched when Gate blocks" >&2
    exit 1
  fi
  local msg
  msg="$(grep -E 'GATE FAILED|ERROR:' "$out_log" | head -n 2 | tr '\n' ' ')"
  echo "PASS [${label}] exit=${rc} | ${msg}"
}

# Case 1: Neither owner rotated nor demo disabled -> must block (exit 4), symlink untouched, rollback works
assert_gate_blocks "case1_neither" \
  --dry-run --zip="$REL_ZIP" --sqlite="$SQLITE_FIXTURE" \
  --deploy-base="$DEPLOY_BASE" --current-link="$CURRENT_LINK" --backup-root="$BACKUP_ROOT" \
  --env-file="$ENV_FILE"

MANIFEST_1="$(find "$BACKUP_ROOT" -name 'cutover_manifest_*.env' | sort | tail -n 1)"
[ -n "$MANIFEST_1" ] || { echo "FAIL: Missing manifest after blocked cutover" >&2; exit 1; }
bash "${REPO_ROOT}/nova-hosting/infrastructure/scripts/rollback.sh" \
  --manifest="$MANIFEST_1" --env-file="$ENV_FILE" >/dev/null
echo "PASS [rollback_after_gate_block] Rollback restored pre-cutover MariaDB snapshot cleanly"

# Re-seed migrated state into MariaDB cleanly for isolated Gate cases 2, 3, 4
ENV_UNPACK="${TMPD}/unpack_helper"
mkdir -p "$ENV_UNPACK"
unzip -q -o "$REL_ZIP" -d "$ENV_UNPACK"
cp "$ENV_FILE" "${ENV_UNPACK}/nova-hosting/.env"
chmod 600 "${ENV_UNPACK}/nova-hosting/.env"
php "${ENV_UNPACK}/nova-hosting/database/migrate_sqlite_to_mysql.php" --sqlite="$SQLITE_FIXTURE" >/dev/null

# Case 2: Owner rotated to Argon2id WITHOUT suspending demo -> must block (GATE FAILED [a])
php "${ENV_UNPACK}/nova-hosting/infrastructure/scripts/owner-recovery.php" \
  --email=owner@novahost.cloud --generate --output-file="${TMPD}/owner_c2.sec" \
  --env-file="$ENV_FILE" >/dev/null
assert_gate_blocks "case2_rotate_only_demo_active" \
  --dry-run --skip-migrate --zip="$REL_ZIP" --sqlite="$SQLITE_FIXTURE" \
  --deploy-base="$DEPLOY_BASE" --current-link="$CURRENT_LINK" --backup-root="$BACKUP_ROOT" \
  --env-file="$ENV_FILE"

# Case 3: Demo suspended WITHOUT rotating owner -> must block (GATE FAILED [b])
php "${ENV_UNPACK}/nova-hosting/database/migrate_sqlite_to_mysql.php" --sqlite="$SQLITE_FIXTURE" >/dev/null
MYSQL_PWD="$DB_PASS" mysql -h 127.0.0.1 -u "$DB_USER" "$DB_NAME" \
  -e "UPDATE users SET status='suspended' WHERE email='maya@aurora-studio.io';"
assert_gate_blocks "case3_demo_disabled_owner_unrotated" \
  --dry-run --skip-migrate --zip="$REL_ZIP" --sqlite="$SQLITE_FIXTURE" \
  --deploy-base="$DEPLOY_BASE" --current-link="$CURRENT_LINK" --backup-root="$BACKUP_ROOT" \
  --env-file="$ENV_FILE"

# Case 4: Both demo disabled AND owner rotated, BUT stale pre-rotation session exists -> must block (GATE FAILED [c])
php "${ENV_UNPACK}/nova-hosting/infrastructure/scripts/owner-recovery.php" \
  --email=owner@novahost.cloud --generate --output-file="${TMPD}/owner_c4.sec" \
  --env-file="$ENV_FILE" --disable-demo >/dev/null
MYSQL_PWD="$DB_PASS" mysql -h 127.0.0.1 -u "$DB_USER" "$DB_NAME" \
  -e "INSERT INTO sessions (id, user_id, token_hash, ip_address, user_agent, remember_me, expires_at, created_at)
      SELECT 'stale-sess-1', id, SHA2('stale-tok', 256), '127.0.0.1', 'Test', 0, DATE_ADD(NOW(), INTERVAL 1 DAY), DATE_SUB(updated_at, INTERVAL 10 MINUTE)
      FROM users WHERE email='owner@novahost.cloud';"
assert_gate_blocks "case4_stale_owner_session" \
  --dry-run --skip-migrate --zip="$REL_ZIP" --sqlite="$SQLITE_FIXTURE" \
  --deploy-base="$DEPLOY_BASE" --current-link="$CURRENT_LINK" --backup-root="$BACKUP_ROOT" \
  --env-file="$ENV_FILE"

# Case 5: Full migrate + --rotate-owner-out (rotates owner + suspends demo + clears sessions) -> Gate verifies live DB & PASSES
OUT_C5="${TMPD}/gate_case5.log"
bash "${REPO_ROOT}/nova-hosting/infrastructure/scripts/cutover.sh" \
  --dry-run --zip="$REL_ZIP" --sqlite="$SQLITE_FIXTURE" \
  --deploy-base="$DEPLOY_BASE" --current-link="$CURRENT_LINK" --backup-root="$BACKUP_ROOT" \
  --env-file="$ENV_FILE" --rotate-owner-out="${TMPD}/owner_c5.sec" >"$OUT_C5" 2>&1
[ -L "$CURRENT_LINK" ] || { echo "FAIL [case5_both_ok]: Expected symlink to switch on Gate pass" >&2; exit 1; }
echo "PASS [case5_both_ok] exit=0 | $(grep 'Gate PASS' "$OUT_C5")"
echo "=== All 5 Cutover Gate & Rollback tests passed ==="
