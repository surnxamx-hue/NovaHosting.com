# NOVA Public Web Hosting — Production Operations & Security Runbook

## 1. Ubuntu 22.04 / 24.04 LTS Production Setup

1. Run the baseline provisioning script as root:
   ```bash
   sudo bash infrastructure/scripts/deploy-ubuntu.sh control-plane
   # Or on a worker hosting node:
   sudo bash infrastructure/scripts/deploy-ubuntu.sh hosting-node
   ```
2. Configure `.env` outside the web-accessible `public/` directory (never commit `.env` to git):
   - Set strong 32+ byte random secrets for `APP_KEY`, `NOVA_SESSION_SECRET`, `NODE_AGENT_SHARED_SECRET`, and `PAYMENT_WEBHOOK_SECRET`.
   - Never run PHP-FPM or Apache as `root`; run under `www-data` or a dedicated `novactl` user with `0750` directory permissions on `storage/`.
3. Point Nginx document root to `/var/www/nova-hosting/public` (never expose `/app`, `/config`, `/database`, `/storage`, or `.env`), copy `infrastructure/nginx/control-plane.conf`, and issue TLS via Let's Encrypt:
   ```bash
   sudo certbot --nginx -d panel.yourdomain.com
   ```

## 2. Cloudflare DNS API v4 Integration

1. Create a scoped Cloudflare API Token (`Zone:Zone:Read`, `Zone:DNS:Edit`).
2. Store it via `CLOUDFLARE_API_TOKEN` in `.env` or configure it inside **Admin -> DNS / Cloudflare** (encrypted at rest).
3. External domains require live `_nova-verify.<domain>` TXT DNS resolution before activation.

## 3. Multi-Node Agent Setup & Anti-Replay

1. Deploy `infrastructure/node-agent/agent.php` on each worker node behind TLS.
2. Set `NODE_AGENT_SHARED_SECRET` identically on the worker node and control plane.
3. Every heartbeat requires `X-Nova-Timestamp`, `X-Nova-Nonce`, `X-Nova-Signature` (HMAC-SHA256).
4. Nodes reporting `cpu_usage_pct >= 95` are marked `degraded` and excluded from scheduling.

## 4. Payment Webhooks (Idempotent HMAC)

1. Point gateway webhooks to `POST /api/billing/webhook`.
2. Sign with `PAYMENT_WEBHOOK_SECRET` using timestamp + signature headers.
3. Duplicate `event_id` deliveries are idempotent.

## 5. Backup, SHA-256 Integrity & Restore

- Backups generate ZIP archives with SHA-256 checksums.
- Restores recompute hash and reject Zip-Slip / tampered archives.

## 6. Pre-Launch Security Checklist

- [ ] `storage/installation.lock` exists; `/install/` blocked on production
- [ ] HTTPS + HSTS + Secure cookies
- [ ] Dedicated MySQL user (no root)
- [ ] Secrets only in `.env` (`chmod 600`)
- [ ] `php tests/NovaPlatformTest.php` passes
