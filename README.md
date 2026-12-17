# NOVA Public Web Hosting Platform

แพลตฟอร์มเว็บโฮสติ้งหลายโหนดพร้อม React control panel และชุด runtime หลายแบบ: Cloudflare Workers + D1 + Supabase Storage (S3-compatible), Express สำหรับ local/standalone และ PHP 8.2+ / MySQL เป็นชุดแยก

## Architecture และสถานะการตรวจสอบ

- **Deployment target ที่ตั้งค่าใน repository:** `src/worker.ts` ใช้ Express-compatible API บน Cloudflare Workers, D1 เป็น control-plane database และ Supabase Storage ผ่าน S3-compatible API เป็น object storage; asset binding ให้บริการ SPA
- **Local/standalone runtime:** `server.ts` เปิด Express API และเลือก SQLite โดยปริยายหรือ PostgreSQL เมื่อกำหนด `DATABASE_URL`; tenant files/backups ใช้ filesystem ใน runtime นี้
- **Frontend:** `src/` เป็น React + TypeScript SPA; API handlers อยู่ใน `src/server/routes.ts`, logic ที่ใช้ร่วมกันอยู่ใน `src/lib/`
- **PHP runtime แยก:** `nova-hosting/` เป็น PHP 8.2+ / MySQL application และมี schema, installer, services และ node agent ของตัวเอง ไม่ได้เป็น backend ที่ Worker เรียกใช้
- **การตรวจสอบใน working tree รอบนี้:** TypeScript check ผ่าน, test ผ่าน 33/33, production frontend build ผ่าน และ `wrangler deploy --dry-run` สร้าง Worker bundle ได้; PHP syntax/platform tests ไม่ได้รันในรอบนี้
- Build แจ้งเตือน bundle JavaScript ใหญ่กว่า 500 kB และ Vite config ใช้ `__dirname`; การตรวจนี้ไม่ได้เชื่อมต่อ D1/Supabase Storage จริง, Cloudflare DNS, payment gateway, production node หรือ MySQL server

## โครงสร้างโปรเจกต์

- `src/worker.ts` — Cloudflare Worker entry point; `src/server/routes.ts` — API routes
- `src/` — Frontend React + TypeScript + Tailwind CSS, shared logic และ tests
- `server.ts` — Express local/standalone runtime; SQLite schema อยู่ใน `src/server/db.ts`, PostgreSQL schema อยู่ใน `database/schema.postgres.sql`
- `database/migrations/` — D1 migrations; `src/server/object-storage.ts` — storage operations interface; `src/server/s3-object-storage.ts` — Supabase S3 adapter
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

## Deploy Control Plane บน Cloudflare Workers + D1 + Supabase Storage

Worker ใช้ D1 สำหรับ control-plane database และ Supabase Storage ผ่าน S3-compatible API สำหรับ tenant files, SQL dumps, SSL metadata และ backup archives:

1. ใน Supabase ให้เปิด S3 protocol, สร้าง bucket สำหรับ NOVA และสร้าง server-side S3 access key จากหน้า Storage S3 configuration ของ project จด endpoint และ region ที่หน้าเดียวกันแสดงไว้ จากนั้นตั้ง `SUPABASE_S3_ENDPOINT`, `SUPABASE_S3_REGION` และ `SUPABASE_S3_BUCKET` ใน `wrangler.jsonc` (`vars`).
2. เก็บเฉพาะ S3 credentials ต่อไปนี้เป็น Cloudflare Worker secrets (Wrangler จะถามค่าทีละรายการ; อย่า commit ค่าเหล่านี้ลง repository):

   ```bash
   npx wrangler secret put SUPABASE_S3_ACCESS_KEY_ID
   npx wrangler secret put SUPABASE_S3_SECRET_ACCESS_KEY
   ```

   S3 access key ของ Supabase มีสิทธิ์กว้างใน project และ bypasses Storage RLS; ใช้เฉพาะฝั่ง Worker และแยก Supabase project สำหรับ production
3. ตรวจว่า D1 database ID ใน `wrangler.jsonc` เป็นของ environment ที่ต้องการ จากนั้น apply migration เมื่อมี migration ใหม่ และ deploy:

   ```bash
   npx wrangler d1 migrations apply nova-hosting --remote
   npm run deploy:worker
   ```

4. ตั้ง secrets อื่นที่ระบบต้องใช้ก่อนเปิด production เช่น `NOVA_SESSION_SECRET`, `ADMIN_PASSCODE`, `NODE_AGENT_SHARED_SECRET`, `PAYMENT_WEBHOOK_SECRET` และ `CLOUDFLARE_API_TOKEN`; ตั้ง `APP_URL` ใน Worker variables
5. Supabase Free ปัจจุบันมี file storage 1 GB และ free projects อาจ pause หลังไม่มีการใช้งานหนึ่งสัปดาห์ โปรดตรวจ quota และ project activity ก่อนเลือกเป็น production storage

ควรตั้งค่า Supabase S3 ทั้งสามค่าใน `vars` และ credentials ทั้งสองค่าใน Worker secrets ก่อน production deploy. อนุญาตให้ bootstrap Worker โดยยังไม่มี credentials ได้ แต่ object-storage features จะยังใช้ไม่ได้และ Worker จะเขียน error log จนกว่าจะเพิ่ม keys ครบ. คู่มือ Supabase: [S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication), [S3 compatibility](https://supabase.com/docs/guides/storage/s3/compatibility), [pricing](https://supabase.com/pricing).

## ตัวแปรสภาพแวดล้อม (Environment Variables)

### ฝั่ง Node.js Control Plane (`/.env.example`)

| ชื่อ | คำอธิบาย | ตัวอย่าง |
|------|----------|----------|
| `APP_URL` | URL หลักของแอปพลิเคชัน ใช้สร้างลิงก์ยืนยันอีเมล/รีเซ็ตรหัสผ่าน; Production ต้องเป็น HTTPS | `http://localhost:3000` |
| `MAIL_PROVIDER` | ผู้ให้บริการอีเมล; ใช้ `log` เฉพาะ Local และ `resend` สำหรับ Staging/Production | `log` |
| `MAIL_API_KEY` | Resend API key; เก็บใน secret store ของ environment เท่านั้น | ไม่ใส่ค่าใน repo |
| `MAIL_FROM` | Sender address ที่ยืนยันโดเมนแล้วใน Resend | `no-reply@novahost.xyz` |
| `ADMIN_PASSCODE` | รหัสลับที่ต้องตั้งก่อน Bootstrap บัญชี Super Admin ครั้งแรก (ไม่มีค่าเริ่มต้น) | `""` |
| `NOVA_SESSION_SECRET` | Secret สำหรับเซ็น Token และเข้ารหัสข้อมูลสำคัญ | `""` |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API v4 Scoped Token (`Zone:Read`, `DNS:Edit`) | `""` |
| `NODE_AGENT_SHARED_SECRET` | HMAC Secret เสริม; Node Agent ยังต้องใช้ Credential แยกราย Node | `""` |
| `PAYMENT_WEBHOOK_SECRET` | HMAC-SHA256 Secret สำหรับ Payment Webhook (`/api/billing/webhook`) | `""` |
| `GEMINI_API_KEY` | API Key สำหรับฟีเจอร์ AI เสริม (ถ้าเปิดใช้งาน) | `""` |

### Resend transactional email (Control Plane)

- Control Plane ใช้ mail adapter กลาง `src/server/mail-sender.ts`; email verification และ password reset จะไม่เรียก provider แยกหรือ hard-code provider
- Local development ใช้ `MAIL_PROVIDER=log` ได้; Staging/Production ต้องใช้ `MAIL_PROVIDER=resend`, `MAIL_API_KEY`, `MAIL_FROM` และ `APP_URL` ที่ถูกต้อง
- GitHub Environment `staging` ต้องมี Secret ชื่อ `MAIL_API_KEY_STAGING` และ Variables ชื่อ `STAGING_MAIL_PROVIDER` (`resend`), `STAGING_MAIL_FROM` (เช่น `NOVA Hosting <no-reply@novahost.xyz>`) รวมถึง `STAGING_APP_URL`
- Production ต้องใช้ Secret/Variables แยกของ Production ห้ามใช้ Staging API key ร่วมกัน
- ก่อนใช้ email rate limit บน D1 ต้อง apply migration `database/migrations/0003_email_rate_limits.sql` กับฐานข้อมูล Staging ก่อน (migration นี้ยังไม่ถูกรันใน PR และต้องได้รับอนุมัติก่อน)
- ห้ามใส่ค่า API key ในไฟล์ตัวอย่าง, commit, workflow log หรือ issue; ใส่เฉพาะ GitHub Environment Secret
- `APP_URL` ต้องเป็น URL หลักของแอปจริง ไม่ใช่ URL ของโดเมนผู้ส่งอีเมลโดยอัตโนมัติ และต้องเป็น HTTPS ใน Production
- DNS SPF/DKIM/DMARC ให้ใช้ record values ที่ Resend แสดงในหน้า Domain ของ `novahost.xyz`; ห้ามใช้ค่าตัวอย่างแทน record จริง
- Local Cloudflare Worker development ใช้ `.dev.vars.example` เป็นรายการชื่อตัวแปร แล้วคัดลอกเป็น `.dev.vars`; ไฟล์ `.dev.vars` ถูก ignore โดย Git และไม่ควร commit ค่า API key
- Public contact form ปัจจุบันบันทึก inquiry ใน activity log เท่านั้น ยังไม่มีการส่งอีเมลแจ้ง Support เพราะยังไม่มีการกำหนดกล่องรับเรื่อง (`SUPPORT_EMAIL`)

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
