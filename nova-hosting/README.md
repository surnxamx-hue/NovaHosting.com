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
4. เปิดเบราว์เซอร์ไปที่ `http://localhost/nova-hosting/install/index.php`
5. Web Installer จะตรวจสอบ PHP 8.2+, Extensions (`pdo_mysql`, `openssl`, `curl`, `zip`, `mbstring`), Import `database/schema.sql`, สร้างบัญชี Super Admin (Argon2id) และเขียน `storage/installation.lock`
6. เข้าใช้งาน Front Controller ได้ที่ `http://localhost/nova-hosting/public/`

---

## 3. การติดตั้งบน Ubuntu LTS (Production)

ดูรายละเอียดขั้นตอน Production เต็มรูปแบบใน `OPERATIONS.md` รวมถึง:
- Nginx + PHP-FPM 8.2 + MySQL 8.0 + Certbot Let's Encrypt
- การตั้งค่า Cloudflare API v4 Scoped Token
- การรัน Node Agent ภายใต้ Restricted Service User + HMAC + Anti-Replay Nonce
- การสำรองและกู้คืนข้อมูลพร้อม SHA-256 Checksum Verification
- Production Security Checklist
