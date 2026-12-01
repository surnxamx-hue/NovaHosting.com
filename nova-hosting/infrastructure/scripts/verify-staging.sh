#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Staging Security & Cutover Verification Script
# Usage:
#   BASE_URL="https://staging.yourdomain.com" NODE_AGENT_URL="https://node02.yourdomain.com/agent.php" bash nova-hosting/infrastructure/scripts/verify-staging.sh

BASE_URL="${BASE_URL:-http://127.0.0.1:8089}"
NODE_AGENT_URL="${NODE_AGENT_URL:-}"
PAYMENT_WEBHOOK_SECRET="${PAYMENT_WEBHOOK_SECRET:-}"
NODE_AGENT_SHARED_SECRET="${NODE_AGENT_SHARED_SECRET:-}"

echo "=== 1. Generate 4 Unique 32-Byte Secrets (openssl rand -hex 32) ==="
S1=$(openssl rand -hex 32)
S2=$(openssl rand -hex 32)
S3=$(openssl rand -hex 32)
S4=$(openssl rand -hex 32)
if [ "$S1" = "$S2" ] || [ "$S2" = "$S3" ] || [ "$S3" = "$S4" ]; then
  echo "ERROR: Duplicate secret generated!" >&2
  exit 1
fi
echo "Sample unique secrets generated (paste into .env and NEVER reuse across services):"
echo "APP_KEY=$S1"
echo "NOVA_SESSION_SECRET=$S2"
echo "NODE_AGENT_SHARED_SECRET=$S3"
echo "PAYMENT_WEBHOOK_SECRET=$S4"

echo ""
echo "=== 2. Verify Document Root Confinement ($BASE_URL) ==="
for p in "/.env" "/config/" "/database/" "/storage/" "/app/" "/tests/"; do
  code=$(curl -sS -o /dev/null -w "%{http_code}" -I "${BASE_URL}${p}" || echo "000")
  echo "HEAD ${BASE_URL}${p} -> HTTP ${code} (expect 403 or 404)"
  if [ "$code" != "403" ] && [ "$code" != "404" ]; then
    echo "ERROR: Sensitive path ${p} returned unexpected HTTP ${code}!" >&2
    exit 2
  fi
done

if [ -n "$PAYMENT_WEBHOOK_SECRET" ]; then
  echo ""
  echo "=== 3. Verify Payment Webhook HMAC Signature & Anti-Replay ==="
  TS=$(date +%s)
  EVT_ID="stage-evt-${TS}-$$"
  BODY="{\"event_id\":\"${EVT_ID}\",\"event_type\":\"payment.succeeded\",\"gateway\":\"stripe\"}"

  BAD_CODE=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "${BASE_URL}/api/billing/webhook" \
    -H "Content-Type: application/json" \
    -H "X-Nova-Webhook-Timestamp: ${TS}" \
    -H "X-Nova-Webhook-Signature: deadbeef" \
    -d "$BODY")
  echo "Invalid Webhook Signature -> HTTP ${BAD_CODE} (expect 401)"
  [ "$BAD_CODE" = "401" ] || { echo "ERROR: Invalid webhook signature was not rejected!"; exit 3; }

  SIG=$(php -r "echo hash_hmac('sha256', '${TS}.' . '${BODY}', getenv('PAYMENT_WEBHOOK_SECRET'));")
  GOOD_RESP=$(curl -sS -w "\nHTTP_CODE:%{http_code}" -X POST "${BASE_URL}/api/billing/webhook" \
    -H "Content-Type: application/json" \
    -H "X-Nova-Webhook-Timestamp: ${TS}" \
    -H "X-Nova-Webhook-Signature: ${SIG}" \
    -d "$BODY")
  echo "Valid Webhook -> $GOOD_RESP"

  REPLAY_RESP=$(curl -sS -w "\nHTTP_CODE:%{http_code}" -X POST "${BASE_URL}/api/billing/webhook" \
    -H "Content-Type: application/json" \
    -H "X-Nova-Webhook-Timestamp: ${TS}" \
    -H "X-Nova-Webhook-Signature: ${SIG}" \
    -d "$BODY")
  echo "Replay Webhook (expect duplicate:true) -> $REPLAY_RESP"
fi

if [ -n "$NODE_AGENT_URL" ] && [ -n "$NODE_AGENT_SHARED_SECRET" ]; then
  echo ""
  echo "=== 4. Verify Remote Node Agent HTTPS HMAC & Nonce Replay Protection ==="
  TS=$(date +%s)
  NONCE="stage-nonce-${TS}-$$"
  AGENT_BODY='{"action":"heartbeat"}'
  ASIG=$(php -r "echo hash_hmac('sha256', '${TS}.' . '${AGENT_BODY}', getenv('NODE_AGENT_SHARED_SECRET'));")

  HB_RESP=$(curl -sS -w "\nHTTP_CODE:%{http_code}" -X POST "$NODE_AGENT_URL" \
    -H "Content-Type: application/json" \
    -H "X-Nova-Timestamp: ${TS}" \
    -H "X-Nova-Nonce: ${NONCE}" \
    -H "X-Nova-Signature: ${ASIG}" \
    -d "$AGENT_BODY")
  echo "Node Agent Heartbeat -> $HB_RESP"

  HB_REPLAY=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$NODE_AGENT_URL" \
    -H "Content-Type: application/json" \
    -H "X-Nova-Timestamp: ${TS}" \
    -H "X-Nova-Nonce: ${NONCE}" \
    -H "X-Nova-Signature: ${ASIG}" \
    -d "$AGENT_BODY")
  echo "Node Agent Duplicate Nonce Replay -> HTTP ${HB_REPLAY} (expect 401)"
  [ "$HB_REPLAY" = "401" ] || { echo "ERROR: Node Agent nonce replay was not rejected!"; exit 4; }
fi

echo ""
echo "=== Staging checks complete! ==="
