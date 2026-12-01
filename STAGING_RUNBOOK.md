# คู่มือตั้ง Staging (HTTPS) และ Cutover สู่ Production — NOVA Hosting

> **การแบ่งขอบเขตการทดสอบ**:
> - **ทดสอบแล้วใน Sandbox**: `.gitignore`, `deploy-ubuntu.sh` (`ADMIN_IP`/`CONTROL_IP` guards + `shellcheck`), `install/index.php` (ค่าเริ่มต้น `nova_app`, ปฏิเสธ `root` ไทย/EN, สร้าง `installation.lock`, ปฏิเสธการรันซ้ำ `403`), `nginx/1.22.1` + `php8.2-fpm` + `MariaDB 10.11.19` + Self-Signed CA, `path-bypass.sh` ครบ **44 probes** (`403`/`400`), Security Headers + `CSP` ผ่าน headless Chromium ทั้ง 16 หน้าจอ (`0` CSP violations / console errors), `SecurityService::verifyAndUpgradePassword()` rehash `scrypt` -> `Argon2id` โดยไม่กระทบ session เดิม, `cutover.sh --dry-run` (บังคับ Gate ตรวจ `maya`=`suspended` และ `owner` เปลี่ยน hash แล้ว + `harden-release.sh` ลบ `install/` และ `tests/`), `rollback.sh --dry-run`
> - **ต้องทดสอบบน VPS จริง**: รัน `deploy-ubuntu.sh` จริง (`chrony`, `ufw`, MySQL `bind-address=127.0.0.1`), Public DNS, Let's Encrypt (`certbot --nginx`), Node Agent ข้ามเครื่องต่าง IP/Subnet, และ System Cron (`/etc/cron.d/nova-hosting`)

---

## 1. เตรียมเซิร์ฟเวอร์ด้วย `deploy-ubuntu.sh`, MySQL User เฉพาะแอป และ Secrets

```bash
# Control Plane (บังคับระบุ ADMIN_IP เพื่อล็อก SSH เฉพาะ IP ผู้ดูแล)
ADMIN_IP="<YOUR_ADMIN_IP>" bash nova-hosting/infrastructure/scripts/deploy-ubuntu.sh control-plane

# Worker Node Agent (บังคับระบุทั้ง ADMIN_IP และ CONTROL_IP)
ADMIN_IP="<YOUR_ADMIN_IP>" CONTROL_IP="<CONTROL_PLANE_IP>" AGENT_PORT="443" \
  bash nova-hosting/infrastructure/scripts/deploy-ubuntu.sh node-agent
```

สคริปต์จะติดตั้งและเปิดใช้ `chrony`, ตั้ง `ufw default deny incoming`, บังคับ MySQL bind เฉพาะ `127.0.0.1` (ไม่เปิดพอร์ต `3306` ใน `ufw`), และสร้าง `nova_app@127.0.0.1` พร้อมรหัสผ่านสุ่ม 32 bytes ลงไฟล์สิทธิ์ `0600` (`/root/.nova-db-credentials`) โดยไม่พิมพ์ลงหน้าจอ

จากนั้นสร้าง Secrets แยกกัน 4 ตัว (`openssl rand -hex 32`) และตั้งค่า `.env` (`chmod 600` ที่ `/var/www/nova-shared/.env`), หมุน `CLOUDFLARE_API_TOKEN` จำกัดสิทธิ์เฉพาะ Zone และแตก `nova-hosting-php82-multinode.zip` (SHA-256: `60a4f10e550a8d06f5f2147fb3517d563b84567fe6044c1f143ba8a6a572cb6d`)

---

## 2. ตั้ง Nginx Document Root -> `nova-hosting/public` และ HTTPS จริง (VPS จริง)

1. คัดลอก `nova-hosting/infrastructure/nginx/control-plane.conf` ไปยัง `/etc/nginx/sites-available/nova-hosting.conf` (หมายเหตุ: บน Nginx 1.18–1.22 ใช้ `listen 443 ssl http2;`; หากใช้ Nginx 1.25.1+ ให้แยกเป็น `listen 443 ssl;` + `http2 on;`)
2. ออกใบรับรอง TLS จริงด้วย Let's Encrypt (`certbot --nginx -d DOMAIN --redirect`) แล้วตรวจซ้ำว่า HSTS, CSP, `server_tokens off`, และกฎบล็อก path ลับ `403` ยังครบ
3. ทดสอบจากเครื่องภายนอก:
   ```bash
   BASE_URL="https://DOMAIN" bash nova-hosting/infrastructure/scripts/path-bypass.sh
   BASE_URL="https://DOMAIN" bash nova-hosting/infrastructure/scripts/verify-staging.sh
   ```

---

## 3. ข้อบังคับ Cutover, Migrate สำเนา SQLite → MySQL และ `owner-recovery.php`

> **ข้อบังคับสำคัญ (Mandatory Gate)**: ฐาน SQLite ต้นฉบับในซิปยังคงมี `owner@novahost.cloud` เป็นรหัสผ่าน/hash เดิม และ `maya@aurora-studio.io` ยังเป็น `active` ดังนั้น **ต้อง** รัน `owner-recovery.php` (`--generate --output-file=... --disable-demo`) หลัง migrate และ **ก่อนเปิด DNS สาธารณะ** โดย `cutover.sh` จะตรวจบังคับก่อนสลับ symlink เสมอ (หาก `maya` ยังไม่ `suspended` หรือ `owner` ยังใช้ hash เดิม สคริปต์จะหยุดทันทีโดยไม่สลับ symlink)

```bash
# 1) ซ้อม Dry-Run ก่อนขึ้นจริง
bash nova-hosting/infrastructure/scripts/cutover.sh \
  --dry-run \
  --zip=nova-hosting-php82-multinode.zip \
  --sqlite=storage/nova_control_plane.db \
  --env-file=/var/www/nova-shared/.env \
  --rotate-owner-out=/tmp/stage-owner-recovery.secret \
  --health-url=https://staging.yourdomain.com/api/health

# 2) รัน Cutover จริง (สำรอง SQLite ด้วย .backup -> mysqldump -> migrate 40 ตาราง -> owner-recovery -> ตรวจ Gate -> สลับ symlink -> /api/health -> harden-release.sh ลบ install/ & tests/)
bash nova-hosting/infrastructure/scripts/cutover.sh \
  --zip=nova-hosting-php82-multinode.zip \
  --sqlite=storage/nova_control_plane.db \
  --env-file=/var/www/nova-shared/.env \
  --rotate-owner-out=/root/nova-owner-recovery.secret \
  --health-url=https://DOMAIN/api/health

# 3) สร้าง installation.lock
echo '{"installed_at":"'$(date -Iseconds)'"}' > /var/www/nova-hosting/storage/installation.lock

# กรณีฉุกเฉินต้องการ Rollback:
bash nova-hosting/infrastructure/scripts/rollback.sh \
  --manifest=/var/www/nova-releases/backups/cutover_manifest_<TIMESTAMP>.env \
  --env-file=/var/www/nova-shared/.env \
  --health-url=https://DOMAIN/api/health
```

---

## 4. ทดสอบ Node Agent ข้ามเครื่อง, Backup & Cron

```bash
PAYMENT_WEBHOOK_SECRET="<YOUR_SECRET>" NODE_AGENT_SHARED_SECRET="<YOUR_AGENT_SECRET>" \
  BASE_URL="https://DOMAIN" NODE_AGENT_URL="https://node02.yourdomain.com/agent.php" \
  bash /var/www/nova-hosting/infrastructure/scripts/verify-staging.sh

php /var/www/nova-hosting/infrastructure/scripts/cron-maintenance.php --backup --restore-drill
cp /var/www/nova-hosting/infrastructure/scripts/nova-cron /etc/cron.d/nova-hosting && chmod 644 /etc/cron.d/nova-hosting
```
