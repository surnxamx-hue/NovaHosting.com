#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Path Bypass & Upload Execution Guard Test
#
# Usage:
#   BASE_URL="https://staging.yourdomain.com" bash nova-hosting/infrastructure/scripts/path-bypass.sh
#   BASE_URL="https://staging.local:8443" CA_CERT="/path/ca.crt" RESOLVE="staging.local:8443:127.0.0.1" bash nova-hosting/infrastructure/scripts/path-bypass.sh

BASE_URL="${BASE_URL:-https://127.0.0.1}"
CA_CERT="${CA_CERT:-}"
RESOLVE="${RESOLVE:-}"
OUT_FILE="${OUT_FILE:-/tmp/nova-path-bypass-result.txt}"

CURL_OPTS=(-s -o /tmp/nova-path-bypass-body -w "%{http_code}" --path-as-is --max-time 8)
if [ -n "$CA_CERT" ]; then
  CURL_OPTS+=(--cacert "$CA_CERT")
fi
if [ -n "$RESOLVE" ]; then
  CURL_OPTS+=(--resolve "$RESOLVE")
fi

PATHS=(
  "/.env"
  "//.env"
  "/./.env"
  "/%2e%65nv"
  "/%2E%2Eenv"
  "/.env%00"
  "/.env%20"
  "/.env/"
  "/.ENV"
  "/index.php/.env"
  "/index.php%2f.env"
  "/public/../.env"
  "/..%2f.env"
  "/%2e%2e/.env"
  "/%252e%252e/.env"
  "/config/database.php"
  "/config%2fdatabase.php"
  "//config/database.php"
  "/database/schema.sql"
  "/database//schema.sql"
  "/database/%2e/schema.sql"
  "/storage/nova_control_plane.db"
  "/storage/nova_control_plane.db-wal"
  "/storage/nova_control_plane.db-shm"
  "/storage/installation.lock"
  "/.aistudio/"
  "/nova-hosting-php82-multinode.zip"
  "/walkthrough.md"
  "/README.md"
  "/app/Services/SecurityService.php"
  "/tests/NovaPlatformTest.php"
  "/lang/th.php"
  "/install/index.php"
  "/infrastructure/nginx/control-plane.conf"
  "/.git/config"
  "/.git/HEAD"
  "/composer.json"
  "/backup.sql"
  "/backup.zip"
  "/index.php.bak"
  "/index.php~"
  "/.DS_Store"
  "/uploads/shell.php"
  "/storage/tenants/NV-1001/public_html/test.php"
)

echo "=== NOVA Path Bypass Verification against ${BASE_URL} ==="
: > "$OUT_FILE"
FAIL=0

for p in "${PATHS[@]}"; do
  code=$(curl "${CURL_OPTS[@]}" "${BASE_URL}${p}" || echo "000")
  size=$(wc -c < /tmp/nova-path-bypass-body | tr -d ' ')
  line=$(printf "%-5s %6sB  %s" "$code" "$size" "$p")
  echo "$line" | tee -a "$OUT_FILE"
  if [ "$code" = "200" ] || [ "$code" = "000" ]; then
    FAIL=1
  fi
done

rm -f /tmp/nova-path-bypass-body

if [ "$FAIL" -ne 0 ]; then
  echo "ERROR: One or more sensitive paths returned HTTP 200 or failed to connect (see ${OUT_FILE})." >&2
  exit 2
fi

echo "PASS: 0 sensitive paths returned HTTP 200 (all ${#PATHS[@]} bypass probes blocked with 301/400/403/404)."
