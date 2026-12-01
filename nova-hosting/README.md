# NOVA Public Web Hosting Platform (PHP 8.2+ / MySQL / Multi-Node)

แพลตฟอร์ม Public Web Hosting แบบ Multi-Node Architecture รองรับทั้ง **XAMPP (Windows Development)** และ **Ubuntu 22.04/24.04 LTS VPS / Dedicated Server (Production)**

---

## 1. โครงสร้างระบบ (Project Layout)

```text
nova-hosting/
├── app/
│   ├── Http/Router.php                  # Front controller router + JSON/HTML helpers
│   ├── Services/
│   │   ├── BillingService.php           # VAT 7%, promo codes, proration, HMAC webhook processor
│   │   ├── CloudflareService.php        # Cloudflare DNS API v4 client (retry + Bearer auth)
│   │   ├── FileManagerService.php       # Tenant sandbox listing, 1MB/binary preview guard, Zip-Slip safe extract
│   │   ├── NodeSchedulerService.php     # Multi-node weighted scoring + CPU >= 95% overload guard
│   │   └── SecurityService.php          # Symlink-safe confinement, IPv4 octet check, HMAC, CSRF, SSRF
│   └── Support/Env.php                  # Pure PHP .env configuration loader
├── config/database.php                  # PDO MySQL connection singleton (prepared statements)
├── database/schema.sql                  # Normalized MySQL 8.0 / MariaDB 10.6+ schema
├── infrastructure/
│   ├── apache/                          # Apache VirtualHost configs
│   ├── nginx/                           # Nginx + PHP-FPM reverse proxy configs
│   ├── node-agent/agent.php             # Signed Linux Node Agent (HMAC + nonce replay protection)
│   └── scripts/deploy-ubuntu.sh         # Ubuntu LTS provisioner (Control Plane / Hosting Node)
├── install/index.php                    # Web Installer (PHP 8.2+ checks, DB migration, Super Admin setup)
├── public/index.php                     # Bootstrap 5 SSR portal + JSON REST API front controller
├── tests/NovaPlatformTest.php           # PHP CLI automated assertions
├── .env.example
├── .htaccess
└── OPERATIONS.md                        # Production deployment, backup/restore & security runbook
```

---

## 2. การติดตั้งบน XAMPP (Windows Development)

1. คัดลอกโฟลเดอร์ `nova-hosting/` ไปไว้ที่ `C:\xampp\htdocs\nova-hosting`
2. เปิด **XAMPP Control Panel** และกด Start **Apache** และ **MySQL**
3. คัดลอก `.env.example` เป็น `.env` และกำหนดค่า Database + Secrets:
   - `DB_HOST=127.0.0.1`, `DB_NAME=nova_hosting`, `DB_USER=root`, `DB_PASS=`
   - กำหนดค่า `NOVA_SESSION_SECRET`, `NODE_AGENT_SHARED_SECRET`, และ `PAYMENT_WEBHOOK_SECRET`
4. สร้างฐานข้อมูลว่าง `nova_hosting` ใน phpMyAdmin และกำหนดให้ user มีสิทธิ์สร้างตาราง
5. เปิดเบราว์เซอร์ไปที่ `http://localhost/nova-hosting/install/index.php`
6. Web Installer จะตรวจสอบ PHP 8.2+, Extensions (`pdo_mysql`, `openssl`, `curl`, `zip`, `mbstring`), ติดตั้ง `database/schema.sql` ลงฐานข้อมูลที่สร้างไว้, สร้างบัญชี Super Admin (Argon2id) และเขียน `storage/installation.lock`
7. เข้าใช้งาน Front Controller ได้ที่ `http://localhost/nova-hosting/public/`

---

## 3. Shared Hosting (Apache / cPanel)

ตัว PHP app ใช้ได้บน shared hosting ที่รองรับ PHP 8.2+, Apache `mod_rewrite`/`.htaccess` และ extensions ที่ระบุ; ฟีเจอร์ที่ต้องใช้ Node.js หรือ background worker อาจต้องใช้โฮสต์ที่รองรับ Node.js เพิ่มเติม

1. ที่ registrar ตั้ง Nameserver เป็น `ns3.sogoodhost.com` และ `ns4.sogoodhost.com` (ใช้ชื่อ NS; IP `122.154.34.166` ใช้เป็นปลายทาง A record ไม่ใช่ค่า nameserver)
2. ใน hosting panel เพิ่ม `uploading.com` เป็นโดเมนหลักและชี้ document root ไปยัง `public_html`; ตรวจ DNS zone ให้โดเมนหลักชี้ A record ไป `122.154.34.166`
3. เลือก PHP 8.2+ และเปิด extensions `pdo_mysql`, `openssl`, `curl`, `zip`, `mbstring`; สร้าง MySQL database และ user ผ่าน hosting panel แล้วให้สิทธิ์ user กับ database นั้น
4. อัปโหลด **เนื้อหาภายใน** โฟลเดอร์ `nova-hosting/` ไปยัง document root, คัดลอก `.env.example` เป็น `.env` และตั้ง `APP_ENV=production`, `APP_URL=https://uploading.com`, ค่า DB จาก hosting panel และ secrets ใหม่ที่ไม่ซ้ำกัน
5. รอให้ DNS ชี้มาที่โฮสต์และเปิด HTTPS/SSL ก่อนติดตั้งหรือเข้าสู่ระบบ เพื่อให้ secure session cookies ทำงาน
6. เปิด `https://uploading.com/install/index.php` หนึ่งครั้ง แล้วกรอก DB ชุดเดิมกับข้อมูล Super Admin; installer จะสร้างตารางใน database ที่มีอยู่แล้ว (ไม่สร้าง database ใหม่) และล็อกตัวเองด้วย `storage/installation.lock`
7. เปิด `https://uploading.com/` เพื่อทดสอบ; `.htaccess` จะส่ง request ที่ root ไปยัง `public/index.php`

Temporary URL สำหรับตรวจว่าไฟล์ถูกเสิร์ฟได้ก่อน DNS คือ `http://122.154.34.166/~freehost2611014` แต่ไม่ควรใช้ URL HTTP นี้ติดตั้งหรือเข้าสู่ระบบ

### GitHub Actions deploy (เลือก FTPS หรือ SFTP)

ทั้งสอง workflow ทำงานเมื่อสั่งด้วยตนเองจาก branch `main`; ระบุ `remote_dir` ให้ตรงกับ document root ของโดเมนใน hosting panel:

- **FTPS**: `Deploy PHP to Sogoodhost (FTPS)` ต้องตั้ง Actions secrets `SOGOODHOST_FTPS_HOST`, `SOGOODHOST_FTPS_USERNAME`, `SOGOODHOST_FTPS_PASSWORD` และ Actions variable `SOGOODHOST_FTPS_PORT` (ปกติ `21`)
- **SFTP**: `Deploy PHP to Sogoodhost (SFTP)` ต้องตั้ง Actions secrets `SOGOODHOST_SFTP_HOST`, `SOGOODHOST_SFTP_USERNAME`, `SOGOODHOST_SFTP_PRIVATE_KEY`, `SOGOODHOST_SFTP_KNOWN_HOSTS` และ Actions variable `SOGOODHOST_SFTP_PORT` (ปกติ `22`). ใช้ host key ที่ตรวจ fingerprint กับผู้ให้บริการแล้ว

Deploy จะอัปโหลด source โดยไม่ลบไฟล์เดิม และเว้น `.env`, `storage/`, `tests/` ไว้ เพื่อรักษาค่าติดตั้งและข้อมูลบนโฮสต์; สร้าง `.env` และฐานข้อมูลบนโฮสต์ก่อนใช้งานจริง

---

## 4. การติดตั้งบน Ubuntu LTS (Production)

ดูรายละเอียดขั้นตอน Production เต็มรูปแบบใน `OPERATIONS.md` รวมถึง:
- Nginx + PHP-FPM 8.2 + MySQL 8.0 + Certbot Let's Encrypt
- การตั้งค่า Cloudflare API v4 Scoped Token
- การรัน Node Agent ภายใต้ Restricted Service User + HMAC + Anti-Replay Nonce
- การสำรองและกู้คืนข้อมูลพร้อม SHA-256 Checksum Verification
- Production Security Checklist
