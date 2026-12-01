#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Production .env & installation.lock Bootstrapper (No install/ Required)
#
# Generates a fresh 0600 .env file from .env.example with 4 independent 32-byte hex secrets
# created via `openssl rand -hex 32` without ever printing secrets to stdout/stderr.
# Reads the DB password strictly from a 0600/0400 file (--db-pass-file) or hidden prompt.
#
# Usage:
#   bash nova-hosting/infrastructure/scripts/bootstrap-env.sh \
#     --app-root=/path/to/nova-hosting \
#     --out-env=/var/www/nova-shared/.env \
#     --app-url=https://panel.novahost.cloud \
#     --db-name=nova_hosting \
#     --db-user=nova_app \
#     --db-pass-file=/root/.nova-db-pass.secret \
#     [--lock-file=/path/to/storage/installation.lock]

APP_ROOT=""
OUT_ENV=""
TEMPLATE=""
APP_ENV="production"
APP_URL="https://panel.novahost.cloud"
DB_HOST="127.0.0.1"
DB_PORT="3306"
DB_NAME="nova_hosting"
DB_USER="nova_app"
DB_PASS_FILE=""
LOCK_FILE=""

for arg in "$@"; do
  case "$arg" in
    --app-root=*) APP_ROOT="${arg#*=}" ;;
    --out-env=*) OUT_ENV="${arg#*=}" ;;
    --template=*) TEMPLATE="${arg#*=}" ;;
    --app-env=*) APP_ENV="${arg#*=}" ;;
    --app-url=*) APP_URL="${arg#*=}" ;;
    --db-host=*) DB_HOST="${arg#*=}" ;;
    --db-port=*) DB_PORT="${arg#*=}" ;;
    --db-name=*) DB_NAME="${arg#*=}" ;;
    --db-user=*) DB_USER="${arg#*=}" ;;
    --db-pass-file=*) DB_PASS_FILE="${arg#*=}" ;;
    --lock-file=*) LOCK_FILE="${arg#*=}" ;;
    --db-pass=*|--pass=*|--password=*)
      echo "ERROR: Passing DB passwords on CLI flags is prohibited. Use --db-pass-file=<0600-file>." >&2
      exit 1
      ;;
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

command -v openssl >/dev/null 2>&1 || { echo "ERROR: openssl CLI is required." >&2; exit 2; }

if [ -z "$TEMPLATE" ]; then
  if [ -n "$APP_ROOT" ] && [ -f "${APP_ROOT%/}/.env.example" ]; then
    TEMPLATE="${APP_ROOT%/}/.env.example"
  else
    echo "ERROR: Provide --app-root=<dir> containing .env.example or --template=<file>." >&2
    exit 1
  fi
fi
[ -f "$TEMPLATE" ] || { echo "ERROR: Template not found: ${TEMPLATE}" >&2; exit 1; }

if [ -z "$OUT_ENV" ]; then
  if [ -n "$APP_ROOT" ]; then
    OUT_ENV="${APP_ROOT%/}/.env"
  else
    echo "ERROR: --out-env=<path> or --app-root=<dir> is required." >&2
    exit 1
  fi
fi

if [ "$DB_USER" = "root" ]; then
  echo "ERROR: Using DB_USER=root is prohibited in production bootstrap. Create a least-privilege user (e.g. nova_app)." >&2
  exit 1
fi

DB_PASS=""
if [ -n "$DB_PASS_FILE" ]; then
  [ -f "$DB_PASS_FILE" ] || { echo "ERROR: DB pass file not found: ${DB_PASS_FILE}" >&2; exit 1; }
  PERMS="$(stat -c '%a' "$DB_PASS_FILE")"
  if [ "$PERMS" != "600" ] && [ "$PERMS" != "400" ]; then
    echo "ERROR: DB pass file must have 0600 or 0400 permissions (found ${PERMS})." >&2
    exit 1
  fi
  DB_PASS="$(tr -d '\r\n' < "$DB_PASS_FILE")"
else
  if [ -t 0 ]; then
    read -r -s -p "Enter DB password for ${DB_USER}@${DB_HOST}: " DB_PASS
    echo ""
  else
    echo "ERROR: --db-pass-file=<0600-file> is required in non-interactive mode." >&2
    exit 1
  fi
fi

mkdir -p "$(dirname "$OUT_ENV")"
OLD_UMASK="$(umask)"
umask 077

APP_KEY_GEN="$(openssl rand -hex 32)"
SESSION_SEC_GEN="$(openssl rand -hex 32)"
AGENT_SEC_GEN="$(openssl rand -hex 32)"
WEBHOOK_SEC_GEN="$(openssl rand -hex 32)"

TMP_ENV="$(mktemp "${OUT_ENV}.tmp.XXXXXX")"
chmod 600 "$TMP_ENV"

# Render cleanly from .env.example without echoing secret values
NOVA_TPL="$TEMPLATE" \
NOVA_OUT="$TMP_ENV" \
B_APP_ENV="$APP_ENV" \
B_APP_URL="$APP_URL" \
B_APP_KEY="$APP_KEY_GEN" \
B_SESS_SEC="$SESSION_SEC_GEN" \
B_DB_HOST="$DB_HOST" \
B_DB_PORT="$DB_PORT" \
B_DB_NAME="$DB_NAME" \
B_DB_USER="$DB_USER" \
B_DB_PASS="$DB_PASS" \
B_AGENT_SEC="$AGENT_SEC_GEN" \
B_HOOK_SEC="$WEBHOOK_SEC_GEN" \
php <<'PHP'
<?php
declare(strict_types=1);
$tpl = file_get_contents((string) getenv('NOVA_TPL'));
if ($tpl === false) {
    exit(2);
}
$overrides = [
    'APP_ENV' => (string) getenv('B_APP_ENV'),
    'APP_URL' => (string) getenv('B_APP_URL'),
    'APP_KEY' => (string) getenv('B_APP_KEY'),
    'NOVA_SESSION_SECRET' => (string) getenv('B_SESS_SEC'),
    'DB_HOST' => (string) getenv('B_DB_HOST'),
    'DB_PORT' => (string) getenv('B_DB_PORT'),
    'DB_NAME' => (string) getenv('B_DB_NAME'),
    'DB_USER' => (string) getenv('B_DB_USER'),
    'DB_PASS' => (string) getenv('B_DB_PASS'),
    'NODE_AGENT_SHARED_SECRET' => (string) getenv('B_AGENT_SEC'),
    'PAYMENT_WEBHOOK_SECRET' => (string) getenv('B_HOOK_SEC'),
];
$seen = [];
$lines = preg_split("/\r\n|\n|\r/", $tpl) ?: [];
$out = [];
foreach ($lines as $line) {
    if (preg_match('/^\s*([A-Z0-9_]+)\s*=/', $line, $m)) {
        $k = $m[1];
        if (array_key_exists($k, $overrides)) {
            $out[] = $k . '=' . $overrides[$k];
            $seen[$k] = true;
            continue;
        }
    }
    $out[] = $line;
}
foreach ($overrides as $k => $v) {
    if (!isset($seen[$k])) {
        $out[] = $k . '=' . $v;
    }
}
file_put_contents((string) getenv('NOVA_OUT'), implode("\n", $out) . "\n");
PHP

chmod 600 "$TMP_ENV"
mv -f "$TMP_ENV" "$OUT_ENV"
umask "$OLD_UMASK"

if [ -n "$LOCK_FILE" ]; then
  mkdir -p "$(dirname "$LOCK_FILE")"
  printf '{"installed_at":"%s","bootstrap":"bootstrap-env.sh","installer_removed":true}\n' "$(date -Iseconds)" > "$LOCK_FILE"
  chmod 640 "$LOCK_FILE"
  echo "[bootstrap-env] Created installation lock: ${LOCK_FILE} (mode $(stat -c '%a' "$LOCK_FILE"))"
fi

echo "[bootstrap-env] Generated hardened .env at ${OUT_ENV} (mode $(stat -c '%a' "$OUT_ENV"), 4 unique 32-byte hex secrets)"
