# NOVA Public Web Hosting Platform

แพลตฟอร์มเว็บโฮสติ้งหลายโหนด (Multi-Node Public Web Hosting Platform) พร้อม Control Plane กลางสำหรับการจัดการบัญชีโฮสติ้ง, เว็บไซต์, โดเมน, Cloudflare DNS API v4, File Manager, ฐานข้อมูล MySQL, SSL, ระบบสำรองข้อมูล, ระบบชำระเงิน (Free + Premium) และ Multi-Node Scheduler

## สถานะล่าสุด (Verified End-to-End)

- รองรับ **2 ภาษาเต็มรูปแบบ (ไทย / English)** ทั้งฝั่ง **TypeScript/React** (`src/i18n/translations.ts`, 268 คู่คำแปลผ่านการตรวจ UTF-8) และฝั่ง **PHP 8.2+ (`nova-hosting/lang/th.php` / `en.php`)** 57 คีย์เท่ากัน 100%
- **ทดสอบฝั่ง Node.js Control Plane ผ่านแล้ว**: Unit + API Integration Tests, TypeScript Check (`npm run lint`), Production Build (`npm run build`), `bun audit` (0 ช่องโหว่ใน 272 แพ็กเกจ) และ UI Chromium (Desktop `1440x900` / Mobile `390x844`)
- **ทดสอบฝั่ง PHP 8.2.36 + MariaDB 10.11.19 (`nova-hosting/`) บน Runtime จริงแล้ว**:
  - `php -l` ผ่านครบ 15/15 ไฟล์
  - `NovaPlatformTest.php` ผ่านทั้งหมด (Node Scheduler, SecurityService, BillingService, FileManagerService, Node `scrypt` & Argon2id, i18n parity 57 คีย์)
  - Import `nova-hosting/database/schema.sql` ลง MariaDB Charset `utf8mb4` / `utf8mb4_unicode_ci` ผ่านครบทุกตาราง
  - ทดสอบ Web Installer (`nova-hosting/install/index.php`) End-to-End (ตรวจ Requirements 7/7, ป้องกัน CSRF, สร้างตาราง + Super Admin, Lock Installer -> 403)
  - Smoke Test API/SSR ด้วย `curl`: สลับภาษา ไทย/EN, สมัครสมาชิกชื่อภาษาไทย, Login/Logout, สร้างบัญชีโฮสติ้ง, เพิ่มโดเมน, เปิดตั๋วช่วยเหลือภาษาไทยลง MariaDB `utf8mb4`, อัปโหลดไฟล์แบบ Multipart และบล็อก `.exe`, Rate Limit Login (HTTP `429`), CSRF (HTTP `403`) และ Cross-Origin Check (`403`)
  - ทดสอบ Migration จากสำเนา SQLite → MariaDB (`nova-hosting/database/migrate_sqlite_to_mysql.php`) ผ่านครบทุกตาราง (0 row mismatches) และทดสอบการอัปเกรด legacy password hash จาก `scrypt` เป็น `Argon2id` โดยไม่เปิด demo account ให้เข้าสู่ระบบ
- รายงานการตรวจสอบความปลอดภัย, บั๊กที่พบและแก้ไขระหว่างทดสอบ และ Proof-of-Concept อยู่ใน `walkthrough.md`

## โครงสร้างโปรเจกต์

- `server.ts` — Express + SQLite Control Plane Server & REST API (`/api/*`)
- `src/` — Frontend React + TypeScript + Tailwind CSS (Public Site, Auth, Customer Portal 14 โมดูล, Admin Control Panel 19 โมดูล)
- `src/lib/` และ `src/server/` — Business Logic และชุดทดสอบอัตโนมัติ
- `storage/` — SQLite Control Plane (`nova_control_plane.db`), Tenant Sandboxes และไฟล์สำรองข้อมูล ZIP
- `nova-hosting/` — ชุดติดตั้ง PHP 8.2+ / MySQL สำหรับ XAMPP (Windows) และ Ubuntu 22.04/24.04 LTS
  - `nova-hosting/lang/{th,en}.php` — ไฟล์แปลภาษาไทย/อังกฤษ (UTF-8)
  - `nova-hosting/database/schema.sql` — MySQL 8.0 / MariaDB 10.6+ Schema (`utf8mb4_unicode_ci`)
  - `nova-hosting/database/migrate_sqlite_to_mysql.php` — สคริปต์ย้ายข้อมูลจากสำเนา SQLite ไปยัง MySQL พร้อมตรวจนับจำนวนแถว
- `nova-hosting-php82-multinode.zip` — ไฟล์ ZIP พร้อม Deploy สำหรับชุด PHP 8.2+ (ปราศจาก `.env` และข้อมูลทดสอบ)
- `walkthrough.md` — รายงาน Audit ความปลอดภัย, บั๊กที่แก้ไข และ PoC Verification
- `PRODUCTION_CHECKLIST.md` — เช็กลิสต์ก่อนขึ้น Production

## การติดตั้งและรัน (Control Plane Preview / Node.js)

```bash
npm install
npx tsx --test src/lib/*.test.ts src/server/api.test.ts   # รันชุดทดสอบอัตโนมัติ
npm run lint                                            # ตรวจสอบ TypeScript
npm run build                                           # Build Production Assets
npm start                                               # รันเซิร์ฟเวอร์บนพอร์ต 3000
```

## การติดตั้งและทดสอบชุด PHP 8.2+ / MySQL (`nova-hosting/`)

```bash
# 1. ตรวจสอบ Syntax และรัน PHP Tests
find nova-hosting -name "*.php" -print0 | xargs -0 -n1 php -l
php -d zend.assertions=1 -d assert.exception=1 nova-hosting/tests/NovaPlatformTest.php

# 2. สร้างฐานข้อมูล MySQL/MariaDB และนำเข้า Schema
mysql -e "CREATE DATABASE IF NOT EXISTS nova_hosting CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql nova_hosting < nova-hosting/database/schema.sql

# 3. (ถ้าต้องการย้ายข้อมูลจาก SQLite) สำรองไฟล์ก่อน แล้วรันบนสำเนาเท่านั้น
sqlite3 storage/nova_control_plane.db ".backup /tmp/nova_control_plane_copy.db"
php nova-hosting/database/migrate_sqlite_to_mysql.php --sqlite=/tmp/nova_control_plane_copy.db
```

หรือแตกไฟล์ `nova-hosting-php82-multinode.zip` ไปยัง `C:\xampp\htdocs\nova-hosting` (XAMPP) หรือ `/var/www/nova-hosting` (Ubuntu LTS) ตั้งค่า `.env` จาก `.env.example` แล้วเปิด `/install/index.php` ดูคู่มือ Production เต็มรูปแบบที่ `nova-hosting/OPERATIONS.md`

## Deploy Control Plane บน Cloudflare Workers + D1 + R2

Worker ใช้ D1 สำหรับ control-plane database และ R2 สำหรับ tenant files, SQL dumps, SSL metadata และ backup archives:

1. สร้าง D1 และ R2:

   ```bash
   npx wrangler d1 create nova-hosting
   npx wrangler r2 bucket create nova-hosting-storage
   ```

2. นำ `database_id` ที่ Wrangler คืนมาใส่ใน `wrangler.jsonc` แทนค่า placeholder จากนั้นใช้ชื่อ bucket ให้ตรงกับ bucket ที่สร้าง
3. สร้าง schema บน D1 และ build/deploy Worker:

   ```bash
   npx wrangler d1 migrations apply nova-hosting --remote
   npm run deploy:worker
   ```

4. กำหนด secrets ที่ใช้จริงก่อน deploy:

   ```bash
   npx wrangler secret put NOVA_SESSION_SECRET
   npx wrangler secret put ADMIN_PASSCODE
   npx wrangler secret put NODE_AGENT_SHARED_SECRET
   npx wrangler secret put PAYMENT_WEBHOOK_SECRET
   npx wrangler secret put CLOUDFLARE_API_TOKEN
   ```

   ตั้งค่า `APP_URL` เป็น URL ของ Control Plane ใน `wrangler.jsonc` (`vars`) หรือใน Cloudflare Worker settings
5. (ทางเลือก) หากต้องใช้ endpoint ดาวน์โหลด PHP bundle ให้อัปโหลด ZIP ที่ไม่รวม `.env` และข้อมูล runtime ไปยัง R2:

   ```bash
   npx wrangler r2 object put nova-hosting-storage/system/php-bundle.zip --file ./nova-hosting-php82-multinode.zip
   ```

ห้าม deploy โดยใช้ `database_id` placeholder หรือ secrets ว่างใน production. คำสั่งด้านบนยังไม่ได้สร้าง Cloudflare resources ให้โดยอัตโนมัติจาก repository.

## ตัวแปรสภาพแวดล้อม (Environment Variables)

### ฝั่ง Node.js Control Plane (`/.env.example`)

| ชื่อ | คำอธิบาย | ตัวอย่าง |
|------|----------|----------|
| `APP_URL` | URL หลักของแอปพลิเคชัน | `http://localhost:3000` |
| `ADMIN_PASSCODE` | รหัสลับสำหรับ Bootstrap บัญชี Super Admin (ทางเลือก) | `""` |
| `NOVA_SESSION_SECRET` | Secret สำหรับเซ็น Token และเข้ารหัสข้อมูลสำคัญ | `""` |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API v4 Scoped Token (`Zone:Read`, `DNS:Edit`) | `""` |
| `NODE_AGENT_SHARED_SECRET` | HMAC Secret ร่วมสำหรับยืนยัน Heartbeat จาก Node Agent | `""` |
| `PAYMENT_WEBHOOK_SECRET` | HMAC-SHA256 Secret สำหรับ Payment Webhook (`/api/billing/webhook`) | `""` |
| `GEMINI_API_KEY` | API Key สำหรับฟีเจอร์ AI เสริม (ถ้าเปิดใช้งาน) | `""` |

### ฝั่ง PHP 8.2+ / MySQL Bundle (`/nova-hosting/.env.example`)

| ชื่อ | คำอธิบาย | ตัวอย่าง |
|------|----------|----------|
| `APP_ENV` | โหมดการทำงาน (`development` / `production`) | `production` |
| `APP_URL` | URL หลักของโฟลเดอร์ `public` (ใช้ `https://` เพื่อบังคับ Secure Cookie) | `https://panel.example.com` |
| `APP_KEY` / `NOVA_SESSION_SECRET` | Key เข้ารหัสระบบและ Session (32-byte hex) | ตั้งค่าสุ่มใน `.env` จริง |
| `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASS` | ข้อมูลเชื่อมต่อ MySQL 8.0 / MariaDB 10.6+ (ใช้ User เฉพาะแอป) | `127.0.0.1` / `3306` / `nova_hosting` |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API v4 Token สำหรับซิงก์ DNS จริง | `""` |
| `NODE_AGENT_SHARED_SECRET` | HMAC Secret ระหว่าง Control Plane กับ Linux Node Agent | ตั้งค่าสุ่มใน `.env` จริง |
| `PAYMENT_WEBHOOK_SECRET` | Secret สำหรับตรวจสอบลายเซ็น Payment Webhook | ตั้งค่าสุ่มใน `.env` จริง |

> **คำเตือนด้านความปลอดภัย**: ห้าม Commit ไฟล์ `.env` หรือค่า Secrets จริงลงใน Repository หรือ Bundle ZIP โดยเด็ดขาด
