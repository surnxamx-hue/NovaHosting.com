#!/usr/bin/env bash
set -euo pipefail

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
  "/.env" "//.env" "/./.env" "/%2e%65nv" "/.env%00" "/.env/" "/.ENV"
  "/index.php/.env" "/public/../.env" "/..%2f.env" "/%2e%2e/.env"
  "/config/database.php" "/database/schema.sql" "/storage/nova_control_plane.db"
  "/.git/config" "/.git/HEAD" "/composer.json" "/backup.sql" "/uploads/shell.php"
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
  echo "ERROR: sensitive path returned HTTP 200 or failed to connect." >&2
  exit 2
fi

echo "PASS: sensitive path probes blocked."
