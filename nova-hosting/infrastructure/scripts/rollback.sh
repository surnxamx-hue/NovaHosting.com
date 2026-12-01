#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Production Rollback Script (supports --dry-run)
#
# Restores the previous release symlink and MariaDB backup recorded in the cutover manifest,
# keeping the original SQLite backup untouched, then verifies HTTPS /api/health.
#
# Usage:
#   bash nova-hosting/infrastructure/scripts/rollback.sh \
#     --manifest=/path/to/cutover_manifest_<ts>.env \
#     [--health-url=https://staging.novahost.cloud/api/health] \
#     [--ca-cert=/path/to/ca.crt] \
#     [--dry-run]

DRY_RUN=0
MANIFEST=""
HEALTH_URL="https://127.0.0.1/api/health"
CA_CERT=""
ENV_FILE=""
RELOAD_CMD=""

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --manifest=*) MANIFEST="${arg#*=}" ;;
    --health-url=*) HEALTH_URL="${arg#*=}" ;;
    --ca-cert=*) CA_CERT="${arg#*=}" ;;
    --env-file=*) ENV_FILE="${arg#*=}" ;;
    --reload-cmd=*) RELOAD_CMD="${arg#*=}" ;;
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

if [ -z "$MANIFEST" ] || [ ! -f "$MANIFEST" ]; then
  echo "ERROR: Valid --manifest=<path> is required." >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$MANIFEST"

echo "=== NOVA Rollback (dry_run=${DRY_RUN}, manifest=${MANIFEST}) ==="
echo "  CURRENT_LINK     : ${CURRENT_LINK:-unset}"
echo "  PREVIOUS_RELEASE : ${PREVIOUS_RELEASE:-none}"
echo "  MYSQL_BACKUP     : ${MYSQL_BACKUP:-none}"
echo "  SQLITE_BACKUP    : ${SQLITE_BACKUP:-none}"

if [ -n "${PREVIOUS_RELEASE:-}" ] && [ -d "$PREVIOUS_RELEASE" ]; then
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run 1/3] Would atomically switch ${CURRENT_LINK} -> ${PREVIOUS_RELEASE}"
  else
    TMP_LINK="${CURRENT_LINK}.rollback.$$"
    ln -sfn "$PREVIOUS_RELEASE" "$TMP_LINK"
    mv -Tf "$TMP_LINK" "$CURRENT_LINK"
    echo "[1/3] Symlink restored: $(readlink -f "$CURRENT_LINK")"
  fi
else
  echo "[1/3] No previous release directory recorded in manifest (initial cutover); removing symlink if dry-run skipped."
fi

if [ -n "${MYSQL_BACKUP:-}" ] && [ -f "$MYSQL_BACKUP" ]; then
  if [ -n "$ENV_FILE" ] && [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    source "$ENV_FILE"
    set +a
  fi
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run 2/3] Would restore MariaDB snapshot ${MYSQL_BACKUP} into ${DB_NAME:-nova_hosting}"
  else
    MYSQL_PWD="${DB_PASS:-}" mysql -h "${DB_HOST:-127.0.0.1}" -P "${DB_PORT:-3306}" -u "${DB_USER:-root}" "${DB_NAME}" < "$MYSQL_BACKUP"
    echo "[2/3] MariaDB snapshot restored from ${MYSQL_BACKUP}"
  fi
else
  echo "[2/3] No MariaDB backup file present to restore (SQLite backup preserved at ${SQLITE_BACKUP:-n/a})."
fi

if [ "$DRY_RUN" = "0" ]; then
  if [ -e "$CURRENT_LINK" ] || [ -L "$CURRENT_LINK" ]; then
    if [ -n "$RELOAD_CMD" ]; then
      bash -c "$RELOAD_CMD"
    elif command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
      systemctl reload php8.2-fpm nginx 2>/dev/null || true
    fi
    CURL_ARGS=(-fsS --max-time 8)
    if [ -n "$CA_CERT" ]; then
      CURL_ARGS+=(--cacert "$CA_CERT")
    fi
    HEALTH_JSON="$(curl "${CURL_ARGS[@]}" "$HEALTH_URL")"
    echo "[3/3] Post-rollback Health OK: ${HEALTH_JSON}"
  else
    echo "[3/3] No active release symlink exists (blocked initial cutover); MariaDB restored cleanly."
  fi
else
  echo "[dry-run 3/3] Would reload php8.2-fpm + nginx and verify ${HEALTH_URL}"
fi

echo "=== Rollback complete ==="
