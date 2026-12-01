# คู่มือปฏิบัติการวัน Cutover / Rollback — NOVA Public Web Hosting

> แทนที่ `DOMAIN`, `CONTROL_IP`, `ADMIN_IP`, `AGENT_IP` ด้วยค่าจริงก่อนรัน และทดสอบบน **Staging** ให้ผ่านครบก่อนขึ้น **Production** เสมอ
> **ข้อบังคับ**: ต้องรัน `owner-recovery.php` หลัง migrate และก่อนเปิด DNS สาธารณะ

## 1. ตั้งค่า chrony + ufw + certbot (VPS จริง)

```bash
sudo apt update && sudo apt install -y chrony
sudo systemctl enable --now chrony

# Control Plane ufw
sudo ufw default deny incoming
sudo ufw allow from ADMIN_IP to any port 22 proto tcp
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw enable

# Node Agent ufw — เปิด Agent เฉพาะ CONTROL_IP
sudo ufw allow from CONTROL_IP to any port 443 proto tcp

sudo certbot --nginx -d DOMAIN --redirect
```

## 2. Path Bypass

```bash
BASE_URL="https://DOMAIN" bash nova-hosting/infrastructure/scripts/path-bypass.sh
```

## 3. เช็กลิสต์วัน Cutover

### T-1
- [ ] Staging ผ่าน: verify-staging, path-bypass, webhook, node agent
- [ ] ซ้อม cutover.sh + rollback.sh บน Staging
- [ ] ลด DNS TTL, chrony sync, secrets 4 ตัวสุ่มใหม่

### T-0
```bash
bash nova-hosting/infrastructure/scripts/cutover.sh \\
  --zip=nova-hosting-php82-multinode.zip \\
  --sqlite=storage/nova_control_plane.db \\
  --env-file=/var/www/nova-shared/.env \\
  --rotate-owner-out=/root/nova-owner-recovery.secret \\
  --health-url=https://DOMAIN/api/health
```

### Rollback
```bash
bash nova-hosting/infrastructure/scripts/rollback.sh \\
  --manifest=/var/www/nova-releases/backups/cutover_manifest_<TS>.env \\
  --env-file=/var/www/nova-shared/.env \\
  --health-url=https://DOMAIN/api/health
```

ดูรายละเอียดเต็มใน `STAGING_RUNBOOK.md` และ `OPERATIONS.md`
