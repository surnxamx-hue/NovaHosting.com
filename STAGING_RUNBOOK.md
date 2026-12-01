# คู่มือตั้ง Staging (HTTPS) และ Cutover สู่ Production — NOVA Hosting

## 1. เตรียมเซิร์ฟเวอร์

```bash
ADMIN_IP="<YOUR_ADMIN_IP>" bash nova-hosting/infrastructure/scripts/deploy-ubuntu.sh control-plane

ADMIN_IP="<YOUR_ADMIN_IP>" CONTROL_IP="<CONTROL_PLANE_IP>" AGENT_PORT="443" \\
  bash nova-hosting/infrastructure/scripts/deploy-ubuntu.sh node-agent
```

สคริปต์ติดตั้ง chrony, ufw, MySQL bind 127.0.0.1, สร้าง `nova_app@127.0.0.1` ลงไฟล์ 0600

## 2. Nginx + HTTPS

1. คัดลอก `infrastructure/nginx/control-plane.conf`
2. `certbot --nginx -d DOMAIN --redirect`
3. ทดสอบ:
```bash
BASE_URL="https://DOMAIN" bash nova-hosting/infrastructure/scripts/path-bypass.sh
BASE_URL="https://DOMAIN" bash nova-hosting/infrastructure/scripts/verify-staging.sh
```

## 3. Cutover (บังคับ owner-recovery ก่อนเปิด DNS)

```bash
bash nova-hosting/infrastructure/scripts/cutover.sh \\
  --zip=nova-hosting-php82-multinode.zip \\
  --sqlite=storage/nova_control_plane.db \\
  --env-file=/var/www/nova-shared/.env \\
  --rotate-owner-out=/root/nova-owner-recovery.secret \\
  --health-url=https://DOMAIN/api/health
```

## 4. Bootstrap .env

```bash
bash nova-hosting/infrastructure/scripts/bootstrap-env.sh \\
  --app-root=/var/www/nova-hosting \\
  --out-env=/var/www/nova-shared/.env \\
  --app-url=https://DOMAIN \\
  --db-pass-file=/root/.nova-db-credentials \\
  --lock-file=/var/www/nova-hosting/storage/installation.lock
```

ดู `CUTOVER_DAY.md` และ `OPERATIONS.md` เพิ่มเติม
