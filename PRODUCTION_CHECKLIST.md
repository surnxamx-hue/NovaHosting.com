# เช็กลิสต์ก่อนขึ้น Production — NOVA Public Web Hosting Platform

> **ข้อบังคับสำคัญ**: ฐาน SQLite ต้นฉบับในโปรเจกต์ยังมี `owner@novahost.cloud` เป็น hash เดิม และ `maya@aurora-studio.io` เป็น `active` จึง **ต้อง** รัน `owner-recovery.php --generate --output-file=... --disable-demo` (หรือ `cutover.sh --rotate-owner-out=...`) หลัง migrate บน Production และ **ก่อนเปิด DNS สาธารณะ** เสมอ

---

## 1. ทดสอบแล้วใน Sandbox (`Nginx 1.22.1` + `PHP 8.2.36-FPM` + `MariaDB 10.11.19` + Self-Signed TLS)

- [x] **`.gitignore` & ความสะอาด Release ZIP**: เพิ่ม `storage/`, `*.db`, `*.db-wal`, `*.db-shm`, `.aistudio/`, `*.zip`, `nova-hosting/storage/` (หมายเหตุ: Sandbox ไม่ได้ init `.git` จึงตรวจ pattern และตรวจเนื้อหา ZIP ด้วย `zipinfo` โดยตรง ไม่พบ `.env`, `storage/`, `.aistudio/` หรือ zip ซ้อน)
- [x] **Installer Hardening (`nova-hosting/install/index.php`)**: ค่าเริ่มต้น DB User เป็น `nova_app`, ปฏิเสธ `db_user=root` (`HTTP 400` ทั้งภาษาไทยและ EN), ติดตั้งด้วย `nova_vrf_usr` สำเร็จ, เขียน `storage/installation.lock` โดยไม่เก็บรหัสผ่าน, และบล็อกการเข้าซ้ำด้วย `HTTP 403`
- [x] **Script Provision & Hardening (`shellcheck` 0 issues)**: `deploy-ubuntu.sh` บังคับ `ADMIN_IP`/`CONTROL_IP` (ทดสอบ error guard จริง), `harden-release.sh` ลบ `install/` และ `tests/` จริงหลัง deploy
- [x] **Password Rehash (`scrypt` → `Argon2id`)**: `SecurityService::verifyAndUpgradePassword()` พร้อม unit test ใน `NovaPlatformTest.php` ยืนยัน scrypt เดิม login ได้ → อัปเกรดเป็น `$argon2id$` ทันที → รหัสผิดถูกปฏิเสธและไม่กระทบ session เดิมของผู้ใช้ทุกบัญชี
- [x] **Mandatory Gate ใน `cutover.sh` + `rollback.sh` (`--dry-run`)**: ทดสอบจริงแล้วว่า `cutover.sh` ปฏิเสธด้วย `exit 4` และไม่สลับ symlink เมื่อ `maya` ยัง `active` หรือ `owner` ยังใช้ hash เดิม; เมื่อใช้ `--rotate-owner-out` Gate ผ่าน, สลับ symlink atomic, ตรวจ `/api/health` (`200`), และเรียก `harden-release.sh --dry-run`
- [x] **Nginx + `path-bypass.sh` (44 probes)**: ตรวจ `nginx/1.22.1` (`listen 443 ssl http2;`) ผ่าน `nginx -t` และยิง `path-bypass.sh` รวม `.db-wal`, `.db-shm`, `/.aistudio/`, `nova-hosting-php82-multinode.zip`, `/walkthrough.md`, `/README.md`, `/uploads/shell.php` -> **คืนค่า `403`/`400` ทั้ง 44/44 รายการ (ไม่มี `200`)**
- [x] **Headless Chromium CSP Audit**: เปิด `/`, `/?route=/login`, `/?route=/portal`, `/?route=/admin` ทั้งภาษาไทยและ EN บน Desktop (`1440x900`) และ Mobile (`390x844`) ผ่าน Nginx + PHP-FPM + TLS -> **`0` CSP violations และ `0` console/page errors**
- [x] **Regression Suite ครบชุด**: `php -l` (`18/18`), `NovaPlatformTest.php` (`62` i18n keys + scrypt rehash), `shellcheck` (`6/6` ไฟล์ `0` issues), `npx tsx --test` (`15/15`), `tsc --noEmit`, `vite build` ผ่านทั้งหมด และ `storage/nova_control_plane.db*` เดิม SHA-256 ไม่เปลี่ยน

---

## 2. ต้องทดสอบและตั้งค่าบน VPS จริงก่อนเปิดสาธารณะ (Production Gate)

- [ ] **รัน `deploy-ubuntu.sh` จริงบน Ubuntu/Debian VPS**: ตั้ง `ADMIN_IP` (และ `CONTROL_IP` สำหรับ `node-agent`), เปิด `chrony`, ตรวจสอบ `ufw status verbose`, ยืนยัน MySQL `bind-address = 127.0.0.1` (`ss -lnt`), และตรวจไฟล์ `/root/.nova-db-credentials` สิทธิ์ `0600`
- [ ] **Public DNS & Let's Encrypt (`certbot --nginx`)**: ออกใบรับรอง TLS จริง, ทดสอบ `certbot renew --dry-run`, และตรวจหลังรัน certbot ว่า HSTS, CSP, `server_tokens off`, และกฎบล็อก `403` ยังอยู่ครบ
- [ ] **Mandatory Owner Rotation & Demo Lockdown**: รัน `cutover.sh --rotate-owner-out=...` (หรือ `owner-recovery.php --generate --output-file=... --disable-demo`) บน Production หลัง migrate และ **ก่อนเปิด DNS สาธารณะ**
- [ ] **Node Agent ข้ามเครื่องจริง & System Cron**: ทดสอบ `/api/admin/nodes/heartbeat-pull` ข้าม IP จริง, รัน `path-bypass.sh` ผ่านโดเมนจริง, และติดตั้ง `/etc/cron.d/nova-hosting` พร้อมซ้อม restore จาก backup นอกเครื่อง
