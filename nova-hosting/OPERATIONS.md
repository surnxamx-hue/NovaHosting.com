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

---

## 2. Cloudflare DNS API v4 Integration

1. Create a scoped Cloudflare API Token (`Zone:Zone:Read`, `Zone:DNS:Edit`).
2. Store it via `CLOUDFLARE_API_TOKEN` in `.env` or configure it inside **Admin -> DNS / Cloudflare** (encrypted at rest; never returned to client browsers).
3. External domains require live `_nova-verify.<domain>` TXT DNS resolution before activation. Subdomains under the platform domain are provisioned automatically.

---

## 3. Multi-Node Agent Setup & Anti-Replay

1. Deploy `infrastructure/node-agent/agent.php` on each worker node behind TLS (`https://node02.yourdomain.com/agent.php`).
2. Set `NODE_AGENT_SHARED_SECRET` identically on the worker node and control plane (or register per-node bearer tokens in **Admin -> Server Nodes**).
3. Every heartbeat and control request requires:
   - `X-Nova-Timestamp` within ±300 seconds
   - `X-Nova-Nonce` (unique per request; duplicates rejected)
   - `X-Nova-Signature` (`HMAC-SHA256("<timestamp>.<rawBody>", secret)`)
4. Nodes reporting `cpu_usage_pct >= 95` are automatically marked `degraded` and excluded from new scheduling decisions.

---

## 4. Payment Webhooks (Idempotent HMAC)

1. Point Stripe / PromptPay / gateway webhooks to `POST /api/billing/webhook`.
2. Sign payloads with `PAYMENT_WEBHOOK_SECRET` using `X-Nova-Webhook-Timestamp` and `X-Nova-Webhook-Signature`.
3. Duplicate `event_id` deliveries are safely recorded as idempotent (`duplicate: true`) without double-crediting accounts.

---

## 5. Backup, SHA-256 Integrity & Restore

- Full/website/database backups generate ZIP archives alongside a `SHA-256` checksum stored in `backups.checksum_sha256`.
- Restores recompute the archive SHA-256 hash prior to extraction, verify all ZIP entries against Zip-Slip traversal and allowlists, and reject tampered archives before touching tenant files.

---

## 6. Pre-Launch Security Checklist

- [ ] `storage/installation.lock` exists and `/install/` is blocked (`403`) or removed on production servers.
- [ ] HTTPS enforced with HSTS and `Secure; HttpOnly; SameSite=Lax` cookies.
- [ ] Dedicated MySQL user with least-privilege permissions (no passwordless `root` in production).
- [ ] All secrets stored in `.env` (`chmod 600`) with zero secrets in version control.
- [ ] Periodic verification run: `php tests/NovaPlatformTest.php`.
