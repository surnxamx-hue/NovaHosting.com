# NOVA Public Web Hosting Platform

แพลตฟอร์มเว็บโฮสติ้งหลายโหนดพร้อม React control panel และชุด runtime หลายแบบ: Cloudflare Workers + D1/R2, Express สำหรับ local/standalone และ PHP 8.2+ / MySQL เป็นชุดแยก

## Architecture และสถานะการตรวจสอบ

- **Deployment target ที่ตั้งค่าใน repository:** `src/worker.ts` ใช้ Express-compatible API บน Cloudflare Workers, D1 เป็น control-plane database และ R2 เป็น object storage; asset binding ให้บริการ SPA
- **Local/standalone runtime:** `server.ts` เปิด Express API และเลือก SQLite โดยปริยายหรือ PostgreSQL เมื่อกำหนด `DATABASE_URL`; tenant files/backups ใช้ filesystem ใน runtime นี้
- **Frontend:** `src/` เป็น React + TypeScript SPA; API handlers อยู่ใน `src/server/routes.ts`, logic ที่ใช้ร่วมกันอยู่ใน `src/lib/`
- **PHP runtime แยก:** `nova-hosting/` เป็น PHP 8.2+ / MySQL application และมี schema, installer, services และ node agent ของตัวเอง ไม่ได้เป็น backend ที่ Worker เรียกใช้
- **การตรวจสอบใน working tree รอบนี้:** TypeScript check ผ่าน, test ผ่าน 22/22, PHP syntax ผ่าน 18/18 ไฟล์และ PHP platform tests ผ่าน, production frontend build ผ่าน และ `wrangler deploy --dry-run` สร้าง Worker bundle ได้
- Build แจ้งเตือน bundle JavaScript ใหญ่กว่า 500 kB และ Vite config ใช้ `__dirname`; การตรวจรอบนี้ไม่ได้เชื่อมต่อ D1/R2 จริง, Cloudflare DNS, payment gateway, production node หรือ MySQL server

## โครงสร้างโปรเจกต์

- `src/worker.ts` — Cloudflare Worker entry point; `src/server/routes.ts` — API routes
- `src/` — Frontend React + TypeScript + Tailwind CSS, shared logic และ tests
- `server.ts` — Express local/standalone runtime; SQLite schema อยู่ใน `src/server/db.ts`, PostgreSQL schema อยู่ใน `database/schema.postgres.sql`
- `database/migrations/` — D1 migrations; `src/server/object-storage.ts` — R2/object-storage operations
- `nova-hosting/` — ชุดติดตั้ง PHP 8.2+ / MySQL สำหรับ XAMPP (Windows) และ Ubuntu 22.04/24.04 LTS
  - `nova-hosting/lang/{th,en}.php` — ไฟล์แปลภาษาไทย/อังกฤษ (UTF-8)
  - `nova-hosting/database/schema.sql` — MySQL 8.0 / MariaDB 10.6+ Schema (`utf8mb4_unicode_ci`)
  - `nova-hosting/database/migrate_sqlite_to_mysql.php` — สคริปต์ย้ายข้อมูลจากสำเนา SQLite ไปยัง MySQL พร้อมตรวจนับจำนวนแถว
- `PRODUCTION_CHECKLIST.md` — เช็กลิสต์ก่อนขึ้น Production

## การติดตั้งและรัน (Control Plane Preview / Node.js)

```bash
npm install
npm test                                                # รัน unit + API integration tests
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

หากมี release bundle ของ PHP ให้แตกไฟล์ไปยัง `C:\xampp\htdocs\nova-hosting` (XAMPP) หรือ `/var/www/nova-hosting` (Ubuntu LTS) ตั้งค่า `.env` จาก `.env.example` แล้วเปิด `/install/index.php` ดูคู่มือ Production ที่ `nova-hosting/OPERATIONS.md`

## Deploy Control Plane บน Cloudflare Workers + D1 + R2

Worker ใช้ D1 สำหรับ control-plane database และ R2 สำหรับ tenant files, SQL dumps, SSL metadata และ backup archives:

1. `wrangler.jsonc` มี D1 database ID และ R2 bucket name ที่ตั้งค่าไว้แล้ว ให้ยืนยันก่อนว่าเป็น resource ของ Cloudflare account/environment ที่ตั้งใจใช้งาน ห้ามสร้าง resource ใหม่หรือรันคำสั่ง remote หากยังไม่ได้รับการยืนยันจากเจ้าของระบบ

   หากกำลังตั้ง environment ใหม่ที่แยกต่างหาก จึงค่อยสร้าง D1 และ R2:

   ```bash
   npx wrangler d1 create nova-hosting
   npx wrangler r2 bucket create nova-hosting-storage
   ```

2. สำหรับ environment ใหม่ ให้นำ `database_id` ที่ได้และชื่อ bucket มาใส่ใน `wrangler.jsonc` ของ environment นั้น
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
5. (ทางเลือก) หากมี PHP release bundle และต้องใช้ endpoint ดาวน์โหลด ให้อัปโหลด ZIP ที่ไม่มี `.env` หรือข้อมูล runtime ไปยัง R2:

   ```bash
   npx wrangler r2 object put nova-hosting-storage/system/php-bundle.zip --file ./nova-hosting-php82-multinode.zip
   ```

ห้าม deploy โดยใช้ `database_id` placeholder หรือ secrets ว่างใน production. คำสั่งด้านบนยังไม่ได้สร้าง Cloudflare resources ให้โดยอัตโนมัติจาก repository.

## ตัวแปรสภาพแวดล้อม (Environment Variables)

### ฝั่ง Node.js Control Plane (`/.env.example`)

| ชื่อ | คำอธิบาย | ตัวอย่าง |
|------|----------|----------|
| `APP_URL` | URL หลักของแอปพลิเคชัน | `http://localhost:3000` |
| `ADMIN_PASSCODE` | รหัสลับที่ต้องตั้งก่อน Bootstrap บัญชี Super Admin ครั้งแรก (ไม่มีค่าเริ่มต้น) | `""` |
| `NOVA_SESSION_SECRET` | Secret สำหรับเซ็น Token และเข้ารหัสข้อมูลสำคัญ | `""` |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API v4 Scoped Token (`Zone:Read`, `DNS:Edit`) | `""` |
| `NODE_AGENT_SHARED_SECRET` | HMAC Secret เสริม; Node Agent ยังต้องใช้ Credential แยกราย Node | `""` |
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

Heartbeat ของ Control Plane ต้องส่ง Credential เฉพาะ Node พร้อมลายเซ็น HMAC ที่ครอบคลุม timestamp, nonce และ body; Shared Secret เพียงอย่างเดียวไม่สามารถยืนยันตัวตนของ Node ได้ รูปแบบลายเซ็นเดิมยังรองรับเมื่อใช้ Credential เฉพาะ Node และระบบจะปฏิเสธการเล่นซ้ำด้วยลายนิ้วมือของลายเซ็นเดิม
