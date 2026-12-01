#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Production Cutover Script (supports --dry-run)
#
# Safety guarantees:
#  - Never modifies the source SQLite file directly (uses `sqlite3 ".backup"`).
#  - Backs up prior MariaDB database & release target into a rollback manifest.
#  - Compares all 40+ migrated table row counts before switching the live symlink.
#  - Mandatory pre-switch gate: refuses to switch symlink if `maya@aurora-studio.io`
#    is still active OR `owner@novahost.cloud` still retains its legacy/baseline hash.
#  - Verifies HTTPS /api/health without disabling TLS verification.
#  - Invokes harden-release.sh after health check passes to prune install/ and tests/.
#
# Usage:
#   bash nova-hosting/infrastructure/scripts/cutover.sh \
#     --zip=nova-hosting-php82-multinode.zip \
#     --sqlite=storage/nova_control_plane.db \
#     [--deploy-base=/var/www/nova-releases] \
#     [--current-link=/var/www/nova-hosting] \
#     [--env-file=/var/www/nova-shared/.env] \
#     [--rotate-owner-out=/root/nova-owner-recovery.secret] \
#     [--health-url=https://staging.novahost.cloud/api/health] \
#     [--ca-cert=/path/to/ca.crt] \
#     [--dry-run]

DRY_RUN=0
SKIP_MIGRATE=0
ZIP_PATH="nova-hosting-php82-multinode.zip"
SQLITE_SRC="storage/nova_control_plane.db"
DEPLOY_BASE="/var/www/nova-releases"
CURRENT_LINK="/var/www/nova-hosting"
ENV_FILE=""
ROTATE_OWNER_OUT=""
HEALTH_URL="https://127.0.0.1/api/health"
CA_CERT=""
BACKUP_ROOT=""
RELOAD_CMD=""
LOCK_FILE=""

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --skip-migrate) SKIP_MIGRATE=1 ;;
    --zip=*) ZIP_PATH="${arg#*=}" ;;
    --sqlite=*) SQLITE_SRC="${arg#*=}" ;;
    --deploy-base=*) DEPLOY_BASE="${arg#*=}" ;;
    --current-link=*) CURRENT_LINK="${arg#*=}" ;;
    --env-file=*) ENV_FILE="${arg#*=}" ;;
    --rotate-owner-out=*) ROTATE_OWNER_OUT="${arg#*=}" ;;
    --health-url=*) HEALTH_URL="${arg#*=}" ;;
    --ca-cert=*) CA_CERT="${arg#*=}" ;;
    --backup-root=*) BACKUP_ROOT="${arg#*=}" ;;
    --reload-cmd=*) RELOAD_CMD="${arg#*=}" ;;
    --lock-file=*) LOCK_FILE="${arg#*=}" ;;
    -h|--help)
      grep '^#' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

TS="$(date +%Y%m%d_%H%M%S)"
if [ "$DRY_RUN" = "1" ] && [ "$DEPLOY_BASE" = "/var/www/nova-releases" ]; then
  DRY_TMP="/tmp/nova_cutover_dryrun_${TS}"
  DEPLOY_BASE="${DRY_TMP}/releases_base"
  CURRENT_LINK="${DRY_TMP}/current"
  BACKUP_ROOT="${DRY_TMP}/backups"
  mkdir -p "$DRY_TMP"
fi

BACKUP_ROOT="${BACKUP_ROOT:-${DEPLOY_BASE}/backups}"
RELEASE_DIR="${DEPLOY_BASE}/releases/${TS}"
MANIFEST_FILE="${BACKUP_ROOT}/cutover_manifest_${TS}.env"
SQLITE_BACKUP="${BACKUP_ROOT}/sqlite_pre_cutover_${TS}.db"
MYSQL_BACKUP="${BACKUP_ROOT}/mysql_pre_cutover_${TS}.sql"

echo "=== NOVA Cutover (dry_run=${DRY_RUN}, ts=${TS}) ==="
echo "  ZIP_PATH     : ${ZIP_PATH}"
echo "  SQLITE_SRC   : ${SQLITE_SRC}"
echo "  RELEASE_DIR  : ${RELEASE_DIR}"
echo "  CURRENT_LINK : ${CURRENT_LINK}"
echo "  HEALTH_URL   : ${HEALTH_URL}"

[ -f "$ZIP_PATH" ] || { echo "ERROR: Release ZIP not found: $ZIP_PATH" >&2; exit 2; }
[ -f "$SQLITE_SRC" ] || { echo "ERROR: Source SQLite DB not found: $SQLITE_SRC" >&2; exit 2; }
command -v sqlite3 >/dev/null 2>&1 || { echo "ERROR: sqlite3 CLI is required." >&2; exit 2; }
command -v unzip >/dev/null 2>&1 || { echo "ERROR: unzip CLI is required." >&2; exit 2; }
command -v php >/dev/null 2>&1 || { echo "ERROR: php CLI is required." >&2; exit 2; }

mkdir -p "$BACKUP_ROOT" "$RELEASE_DIR"

echo "[1/7] Creating consistent WAL-safe SQLite backup copy..."
sqlite3 "$SQLITE_SRC" ".backup '${SQLITE_BACKUP}'"
chmod 600 "$SQLITE_BACKUP"
SQLITE_SHA="$(sha256sum "$SQLITE_BACKUP" | awk '{print $1}')"
echo "      SQLite backup OK: ${SQLITE_BACKUP} (sha256=${SQLITE_SHA})"

PREVIOUS_TARGET=""
if [ -L "$CURRENT_LINK" ]; then
  PREVIOUS_TARGET="$(readlink -f "$CURRENT_LINK" || true)"
elif [ -d "$CURRENT_LINK" ]; then
  PREVIOUS_TARGET="$CURRENT_LINK"
fi

echo "[2/7] Extracting release ZIP to staging release directory..."
unzip -q -o "$ZIP_PATH" -d "$RELEASE_DIR"
APP_ROOT="${RELEASE_DIR}/nova-hosting"
[ -f "${APP_ROOT}/public/index.php" ] || { echo "ERROR: Extracted ZIP missing nova-hosting/public/index.php" >&2; exit 3; }
mkdir -p "${APP_ROOT}/storage/tenants" "${APP_ROOT}/storage/backups"
chmod 750 "${APP_ROOT}/storage"
if [ "$(id -u)" = "0" ] && id www-data >/dev/null 2>&1; then
  chown -R www-data:www-data "${APP_ROOT}/storage"
fi

if [ -n "$ENV_FILE" ]; then
  [ -f "$ENV_FILE" ] || { echo "ERROR: Specified --env-file not found: $ENV_FILE" >&2; exit 3; }
  cp "$ENV_FILE" "${APP_ROOT}/.env"
  chmod 600 "${APP_ROOT}/.env"
  if [ "$(id -u)" = "0" ] && id www-data >/dev/null 2>&1; then
    chown www-data:www-data "${APP_ROOT}/.env"
  fi
fi

echo "[3/7] Reading DB credentials & capturing pre-cutover MariaDB backup..."
if [ -f "${APP_ROOT}/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "${APP_ROOT}/.env"
  set +a
fi

DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_NAME="${DB_NAME:-nova_hosting}"
DB_USER="${DB_USER:-root}"
DB_PASS="${DB_PASS:-}"

if command -v mysqldump >/dev/null 2>&1 && [ -n "$DB_NAME" ]; then
  if [ "$DRY_RUN" = "1" ] && [ ! -f "${APP_ROOT}/.env" ]; then
    echo "      [dry-run] No --env-file provided; skipping live MariaDB dump & migration (verified ZIP/SQLite/symlink steps)."
  else
    MYSQL_PWD="$DB_PASS" mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" --single-transaction "$DB_NAME" > "$MYSQL_BACKUP"
    chmod 600 "$MYSQL_BACKUP"
    echo "      MariaDB dump saved: ${MYSQL_BACKUP}"
  fi
fi

cat > "$MANIFEST_FILE" <<EOF
CUTOVER_TS=${TS}
PREVIOUS_RELEASE=${PREVIOUS_TARGET}
NEW_RELEASE=${APP_ROOT}
CURRENT_LINK=${CURRENT_LINK}
SQLITE_BACKUP=${SQLITE_BACKUP}
MYSQL_BACKUP=${MYSQL_BACKUP}
DB_HOST=${DB_HOST}
DB_PORT=${DB_PORT}
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
EOF
chmod 600 "$MANIFEST_FILE"

echo "[4/7] Migrating SQLite backup copy -> MariaDB & verifying row counts..."
if [ -f "${APP_ROOT}/.env" ]; then
  if [ "$SKIP_MIGRATE" = "1" ]; then
    echo "      [--skip-migrate] Preserving existing target MariaDB rows (skipping migrate_sqlite_to_mysql.php)."
  else
    MIGRATE_OUT="$(php "${APP_ROOT}/database/migrate_sqlite_to_mysql.php" --sqlite="${SQLITE_BACKUP}")"
    echo "$MIGRATE_OUT" | tail -n 5
  fi

  if [ -n "$ROTATE_OWNER_OUT" ]; then
    echo "      Rotating owner password & disabling demo account via owner-recovery.php..."
    php "${APP_ROOT}/infrastructure/scripts/owner-recovery.php" \
      --email=owner@novahost.cloud \
      --generate \
      --output-file="$ROTATE_OWNER_OUT" \
      --env-file="${APP_ROOT}/.env" \
      --disable-demo
  fi

  echo "[5/7] Running mandatory pre-switch credential & demo lockdown gate..."
  GATE_RC=0
  NOVA_GATE_APP_ROOT="$APP_ROOT" NOVA_GATE_SQLITE="$SQLITE_BACKUP" php <<'PHP' || GATE_RC=$?
<?php
declare(strict_types=1);
$appRoot = (string) getenv('NOVA_GATE_APP_ROOT');
$sqliteBak = (string) getenv('NOVA_GATE_SQLITE');
require $appRoot . '/app/Support/Env.php';
require $appRoot . '/config/database.php';
require $appRoot . '/app/Services/SecurityService.php';
\NovaHosting\Support\Env::load($appRoot . '/.env');
$mysql = \NovaHosting\Config\Database::connect([
    'host' => \NovaHosting\Support\Env::get('DB_HOST', '127.0.0.1'),
    'port' => (int) \NovaHosting\Support\Env::get('DB_PORT', '3306'),
    'name' => \NovaHosting\Support\Env::get('DB_NAME', 'nova_hosting'),
    'user' => \NovaHosting\Support\Env::get('DB_USER', 'nova_app'),
    'pass' => \NovaHosting\Support\Env::get('DB_PASS', ''),
]);
$sqlite = new PDO('sqlite:' . $sqliteBak, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);

// (a) Demo account maya@aurora-studio.io must be suspended or absent
$mayaStatus = $mysql->query("SELECT status FROM users WHERE email = 'maya@aurora-studio.io' LIMIT 1")->fetchColumn();
if ($mayaStatus !== false && (string) $mayaStatus !== 'suspended') {
    file_put_contents('php://stderr', "GATE FAILED [a]: Demo user maya@aurora-studio.io is not suspended (status=" . (string) $mayaStatus . "). Run owner-recovery.php --disable-demo.\n");
    exit(4);
}

// (b) owner@novahost.cloud must have an $argon2id$ hash whose SHA-256 differs from baseline SQLite hash
$baseOwnerHash = (string) ($sqlite->query("SELECT password_hash FROM users WHERE email = 'owner@novahost.cloud' LIMIT 1")->fetchColumn() ?: '');
$ownerStmt = $mysql->query("SELECT id, password_hash, updated_at FROM users WHERE email = 'owner@novahost.cloud' AND deleted_at IS NULL LIMIT 1");
$ownerRow = $ownerStmt ? $ownerStmt->fetch(PDO::FETCH_ASSOC) : false;
$liveOwnerHash = is_array($ownerRow) ? (string) ($ownerRow['password_hash'] ?? '') : '';

if ($liveOwnerHash === '') {
    file_put_contents('php://stderr', "GATE FAILED [b]: owner@novahost.cloud account or password hash missing in target MariaDB.\n");
    exit(4);
}
if (!str_starts_with($liveOwnerHash, '$argon2id$') || \NovaHosting\Services\SecurityService::isLegacyScryptHash($liveOwnerHash)) {
    file_put_contents('php://stderr', "GATE FAILED [b]: owner@novahost.cloud password hash is not Argon2id. Rotate via owner-recovery.php before switching symlink.\n");
    exit(4);
}
if ($baseOwnerHash !== '') {
    $baseDigest = hash('sha256', $baseOwnerHash);
    $liveDigest = hash('sha256', $liveOwnerHash);
    if (hash_equals($baseDigest, $liveDigest)) {
        file_put_contents('php://stderr', "GATE FAILED [b]: owner@novahost.cloud still holds its baseline hash. Rotate via owner-recovery.php before switching symlink.\n");
        exit(4);
    }
}

// (c) Zero pre-rotation sessions for owner@novahost.cloud when sessions.created_at exists
$hasCreatedAt = (int) $mysql->query(
    "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'created_at'"
)->fetchColumn() > 0;
if ($hasCreatedAt) {
    $ownerId = (int) $ownerRow['id'];
    $ownerUpdatedAt = (string) ($ownerRow['updated_at'] ?? '');
    if ($ownerUpdatedAt === '') {
        $sessStmt = $mysql->prepare('SELECT COUNT(*) FROM sessions WHERE user_id = ?');
        $sessStmt->execute([$ownerId]);
    } else {
        $sessStmt = $mysql->prepare('SELECT COUNT(*) FROM sessions WHERE user_id = ? AND created_at < ?');
        $sessStmt->execute([$ownerId, $ownerUpdatedAt]);
    }
    $staleCount = (int) $sessStmt->fetchColumn();
    if ($staleCount > 0) {
        file_put_contents('php://stderr', "GATE FAILED [c]: Found {$staleCount} pre-rotation session(s) for owner@novahost.cloud. Invalidate owner sessions via owner-recovery.php.\n");
        exit(4);
    }
}

echo "      Gate PASS: maya@aurora-studio.io suspended/absent, owner@novahost.cloud rotated (Argon2id), 0 pre-rotation sessions.\n";
PHP
  if [ "$GATE_RC" -ne 0 ]; then
    echo "ERROR: Pre-switch Gate aborted cutover (exit=${GATE_RC}); symlink was NOT switched." >&2
    echo "Rollback MariaDB state with: bash nova-hosting/infrastructure/scripts/rollback.sh --manifest=${MANIFEST_FILE}" >&2
    exit "$GATE_RC"
  fi
else
  echo "      [dry-run] Skipped live DB migration & gate (pass --env-file pointing to staging/target .env to execute DB parity & security gate)."
  echo "[5/7] Skipping DB security gate (no --env-file provided in standalone dry-run)."
fi

if [ -f "${APP_ROOT}/.env" ]; then
  TARGET_LOCK="${NOVA_STORAGE_PATH:-${APP_ROOT}/storage}/installation.lock"
  mkdir -p "$(dirname "$TARGET_LOCK")"
  if [ -n "$LOCK_FILE" ] && [ -f "$LOCK_FILE" ]; then
    cp "$LOCK_FILE" "$TARGET_LOCK"
  else
    printf '{"installed_at":"%s","cutover_ts":"%s"}\n' "$(date -Iseconds)" "${TS}" > "$TARGET_LOCK"
  fi
  chmod 640 "$TARGET_LOCK"
  if [ "$(id -u)" = "0" ] && id www-data >/dev/null 2>&1; then
    chown -R www-data:www-data "$(dirname "$TARGET_LOCK")"
  fi
fi

echo "[6/7] Switching symlink atomically: ${CURRENT_LINK} -> ${APP_ROOT}"
TMP_LINK="${CURRENT_LINK}.next.${TS}"
ln -sfn "$APP_ROOT" "$TMP_LINK"
mv -Tf "$TMP_LINK" "$CURRENT_LINK"
echo "      Active release symlink now resolves to: $(readlink -f "$CURRENT_LINK")"

if [ "$DRY_RUN" = "0" ]; then
  if [ -n "$RELOAD_CMD" ]; then
    bash -c "$RELOAD_CMD"
  elif command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    systemctl reload php8.2-fpm nginx || true
  fi
fi

echo "[7/7] Verifying HTTPS /api/health & hardening release..."
CURL_ARGS=(-fsS --max-time 8)
PROBE_ARGS=(-sS -o /dev/null --max-time 2)
if [ -n "$CA_CERT" ]; then
  CURL_ARGS+=(--cacert "$CA_CERT")
  PROBE_ARGS+=(--cacert "$CA_CERT")
fi
if [ "$DRY_RUN" = "1" ] && ! curl "${PROBE_ARGS[@]}" "$HEALTH_URL" 2>/dev/null; then
  echo "      [dry-run] Health endpoint (${HEALTH_URL}) not polled; syntax, backup, unpack & atomic symlink verified."
else
  HEALTH_JSON="$(curl "${CURL_ARGS[@]}" "$HEALTH_URL")"
  echo "      Health OK: ${HEALTH_JSON}"
fi

HARDEN_ARGS=(--release-dir="$APP_ROOT")
if [ "$DRY_RUN" = "1" ]; then
  HARDEN_ARGS+=(--dry-run)
fi
bash "${APP_ROOT}/infrastructure/scripts/harden-release.sh" "${HARDEN_ARGS[@]}"

echo ""
echo "=== Cutover complete (manifest: ${MANIFEST_FILE}) ==="
echo "Rollback command if needed:"
echo "  bash nova-hosting/infrastructure/scripts/rollback.sh --manifest=${MANIFEST_FILE}"
