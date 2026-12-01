# คู่มือปฏิบัติการวัน Cutover / Rollback — NOVA Public Web Hosting

> แทนที่ `DOMAIN`, `CONTROL_IP`, `ADMIN_IP`, `AGENT_IP` ด้วยค่าจริงก่อนรัน และทดสอบบน **Staging** ให้ผ่านครบก่อนขึ้น **Production** เสมอ  
> **ข้อบังคับ**: ฐาน SQLite ในซิปต้นฉบับยังมี `owner@novahost.cloud` เป็น hash เดิม และ `maya@aurora-studio.io` เป็น `active` — **ต้อง** รัน `owner-recovery.php` (`--generate --output-file=... --disable-demo`) หลัง migrate และ **ก่อนเปิด DNS สาธารณะ** (`cutover.sh` จะหยุดและไม่สลับ symlink ทันทีหากยังไม่หมุนรหัส/ปิด Demo)

---

## 1. ตั้งค่า `chrony` + `ufw` + `certbot` (ต้องทำบน VPS จริง)

ใช้ `nova-hosting/infrastructure/scripts/deploy-ubuntu.sh` หรือรันคำสั่งด้านล่าง:

```bash
# 1) chrony (ทั้ง Control Plane และ Node Agent — จำเป็นต่อ HMAC +-300s)
sudo apt update && sudo apt install -y chrony
sudo systemctl enable --now chrony
chronyc tracking && chronyc sources -v && timedatectl

# 2) ufw บน Control Plane (จำกัด SSH เฉพาะ ADMIN_IP; ห้ามเปิดพอร์ต 3306)
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from ADMIN_IP to any port 22 proto tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable && sudo ufw status verbose

# 3) ufw บน Node Agent (เปิดพอร์ต Agent เฉพาะ CONTROL_IP)
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from ADMIN_IP to any port 22 proto tcp
sudo ufw allow from CONTROL_IP to any port 443 proto tcp
sudo ufw enable && sudo ufw status verbose

# 4) MySQL bind 127.0.0.1 + สร้าง nova_app@127.0.0.1 (ดูใน deploy-ubuntu.sh)
ss -lnt | grep 3306   # ต้องเห็นเฉพาะ 127.0.0.1:3306

# 5) certbot (หมายเหตุ: Nginx 1.18-1.22 ใช้ listen 443 ssl http2; ส่วน Nginx 1.25.1+ ใช้ http2 on;)
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d DOMAIN --redirect --agree-tos -m you@example.com
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
systemctl list-timers | grep certbot
```

---

## 2. ทดสอบ Path Bypass (44 Probes)

ชุดสคริปต์ `nova-hosting/infrastructure/scripts/path-bypass.sh` ทดสอบจริงใน Sandbox (`nginx/1.22.1` + `php8.2-fpm`) แล้วได้ `403`/`400` ทั้ง `44/44` รายการ:

```bash
BASE_URL="https://DOMAIN" bash nova-hosting/infrastructure/scripts/path-bypass.sh
```

---

## 3. เช็กลิสต์วัน Cutover / Rollback

### ก่อนวัน Cutover (T-1)
- [ ] ทดสอบบน Staging จริงผ่านครบ: `verify-staging.sh`, `path-bypass.sh`, Owner HTTPS Login, Payment Webhook, Node Agent ข้ามเครื่อง
- [ ] ซ้อม `cutover.sh` จริงและ `rollback.sh` จริง (ไม่ใช่ `--dry-run`) บน Staging อย่างน้อย 1 รอบ
- [ ] ตรวจ SHA-256 ของ `nova-hosting-php82-multinode.zip` ให้ตรงกับ:
  `60a4f10e550a8d06f5f2147fb3517d563b84567fe6044c1f143ba8a6a572cb6d`
- [ ] ตรวจว่าใน ZIP ไม่มี `.env`, `storage/`, `.aistudio/` หรือไฟล์ `.zip` ซ้อน
- [ ] ลด DNS TTL ล่วงหน้า (`300` วินาที), `chrony` ซิงก์แล้ว, `ufw` ตั้งแล้ว, `certbot renew --dry-run` ผ่าน
- [ ] สุ่ม Secrets แยก 4 ตัว (`openssl rand -hex 32`) และหมุน `CLOUDFLARE_API_TOKEN` จำกัดโซน

### วัน Cutover (T-0)
1. [ ] สำรอง SQLite ต้นฉบับ (`sqlite3 storage/nova_control_plane.db ".backup <dest>"`) และ `mysqldump` แล้วคัดลอกออกนอกเครื่อง
2. [ ] จด path release/zip เดิมและ symlink ปัจจุบัน
3. [ ] เปิดโหมด Maintenance หรือหยุดการเขียนข้อมูล
4. [ ] รัน `cutover.sh` พร้อม `--rotate-owner-out` (Migrate → รัน `owner-recovery.php` เปลี่ยนรหัสผ่าน Owner + ปิด `maya` → ผ่าน Gate ตรวจ hash & demo → สลับ symlink atomic → ตรวจ `/api/health` → `harden-release.sh` ลบ `install/` และ `tests/`):
   ```bash
   bash nova-hosting/infrastructure/scripts/cutover.sh \
     --zip=nova-hosting-php82-multinode.zip \
     --sqlite=storage/nova_control_plane.db \
     --env-file=/var/www/nova-shared/.env \
     --rotate-owner-out=/root/nova-owner-recovery.secret \
     --health-url=https://DOMAIN/api/health
   ```
5. [ ] `nginx -t && systemctl reload nginx php8.2-fpm`, ตรวจ `systemctl status php8.2-fpm nginx`
6. [ ] Health check: `curl -I https://DOMAIN/api/health` ต้องได้ `HTTP/2 200`
7. [ ] ยืนยัน Owner login ด้วยรหัสผ่านใหม่จาก `/root/nova-owner-recovery.secret` (สิทธิ์ `0600`) ✔ และบัญชี Demo `maya@aurora-studio.io` ถูกระงับ (`403`) ✔ (จากนั้นย้ายรหัสลง Password Manager แล้วลบทิ้งอย่างปลอดภัย)
8. [ ] สลับภาษา `ไทย | EN` เปิดพอร์ทัลลูกค้าและแผงแอดมินอย่างละ 1 หน้า ตรวจว่าไม่มี error ใน Console
9. [ ] ทดสอบ Payment Webhook (ลายเซ็นผิดต้อง `401`) และ Node Agent Heartbeat (`/api/admin/nodes/heartbeat-pull`)
10. [ ] รัน `BASE_URL="https://DOMAIN" bash /var/www/nova-hosting/infrastructure/scripts/path-bypass.sh` ซ้ำผ่านโดเมนจริง
11. [ ] เปิด Cron (`/etc/cron.d/nova-hosting`) และตรวจ log 15–30 นาทีแรก
12. [ ] ปิดโหมด Maintenance และชี้ DNS (ต้องทำหลังข้อ 4–10 ผ่านเท่านั้น)

### เงื่อนไขที่ต้อง Rollback ทันที
- `/api/health` ไม่ผ่านเกิน 5 นาที หรือ error `5xx` ต่อเนื่อง
- Owner login ไม่ได้ หรือจำนวนแถวหลัง migrate ไม่ตรง
- พบ path ลับตอบ `200` หรือ Cookie ไม่มีธง `Secure` / `HttpOnly`
- Webhook หรือ Node Agent ล้มเหลวต่อเนื่อง

### ขั้นตอน Rollback
1. [ ] เปิด Maintenance
2. [ ] รัน `rollback.sh --manifest=<ไฟล์ manifest จาก cutover.sh> --env-file=/var/www/nova-shared/.env --health-url=https://DOMAIN/api/health`
3. [ ] ยืนยัน DB คืนสู่สถานะก่อน cutover (ไฟล์ SQLite ต้นฉบับไม่เคยถูกแก้ จึงใช้ได้ทันที)
4. [ ] Reload `nginx` / `php8.2-fpm`, ตรวจ `/api/health` และ login
5. [ ] ชี้ DNS กลับ (หากสลับแล้ว) และบันทึกสาเหตุ

### หลัง Cutover (24–48 ชั่วโมง)
- [ ] ตรวจ log Nginx/PHP ทุกชั่วโมงในวันแรก เฝ้าดู `429` / `403` / `5xx`
- [ ] ยืนยัน Backup รายวันถูกสร้างและคัดลอกออกนอกเครื่อง พร้อมซ้อม Restore 1 ครั้ง
- [ ] ยืนยันว่า `install/` และ `tests/` ถูกลบโดย `harden-release.sh` แล้ว
- [ ] เก็บ SQLite ต้นฉบับแบบอ่านอย่างเดียวไว้อย่างน้อย 30 วัน
