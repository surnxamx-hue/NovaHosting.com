# Production checklist (NOVA Hosting)

See also `deploy/PRODUCTION_WORKFLOW.md` and `STAGING_RUNBOOK.md` in the full source tree.

## Before go-live

1. Set strong secrets: `NOVA_SESSION_SECRET`, `NODE_AGENT_SHARED_SECRET`, `PAYMENT_WEBHOOK_SECRET`
2. Configure `DATABASE_URL` (PostgreSQL) or accept local SQLite only for demo
3. `APP_URL` = public HTTPS URL of the panel
4. TLS certificates for Nginx (`deploy/nginx/certs/`)
5. Cloudflare API token if using live DNS
6. Run `npm run build` and smoke-test `/api/health`
7. Verify billing webhook HMAC and agent heartbeat auth

## After deploy

- Monitor node heartbeats and storage pool
- Confirm backup schedules and ticket workflow
- Rotate secrets if any were used in staging
