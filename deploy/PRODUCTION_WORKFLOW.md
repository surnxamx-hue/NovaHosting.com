# NOVA Hosting — Production Deploy Workflow

เอกสารนี้สรุป workflow ตั้งแต่ Development → Staging → Production สำหรับ Control Plane (Node.js + React) และแนวทางเชื่อมกับ PHP multi-node / Node Agents

## 1. Architecture Overview (แนะนำ)

```
Internet
   │
   ▼
[ Nginx / Caddy / Cloudflare ]
   │  (TLS termination, rate-limit, WAF)
   ▼
[ Docker: nova-control-plane :3000 ]
   │
   ├── SQLite (or later migrate to Postgres/MariaDB)
   ├── /data/tenants   (sandboxed customer files)
   ├── /data/backups
   └── /data/certs
         │
         │  (signed HMAC heartbeats)
         ▼
[ Linux Node Agents ]  ← หลายเครื่อง (Web + PHP-FPM + MySQL per node)
```

- Control Plane จัดการบัญชี, DNS (Cloudflare), Billing, Scheduler, File Manager UI
- Node Agents รับคำสั่ง provision / deprovision / metrics ผ่าน signed API

## 2. Quick Local Production-like Run (Docker)

```bash
# จาก root ของ repo
cp deploy/.env.prod.example .env
# แก้ secrets ใน .env

docker compose -f deploy/docker-compose.yml up -d --build

# ตรวจ health
curl -s http://localhost:3000/api/public/storage-pool | jq .
```

เปิด `http://localhost` (ผ่าน Nginx) หรือ `http://localhost:3000` (direct)

## 3. Staging Workflow

1. สร้าง branch `staging` หรือใช้ environment แยก
2. Deploy ด้วย docker-compose บนเครื่อง staging
3. ตั้ง `APP_URL=https://staging-panel.example.com`
4. รัน smoke tests จาก `nova-hosting/tests/` และ `src/server/api.test.ts`
5. ใช้ `STAGING_RUNBOOK.md` และ `CUTOVER_DAY.md` เป็น checklist

## 4. Production Checklist (ย่อ)

- [ ] Secrets ทั้งหมดสุ่มใหม่และเก็บใน secret manager
- [ ] `APP_URL` ใช้ `https://`
- [ ] TLS ถูกต้อง + HSTS
- [ ] Volume `/data` มี backup รายวัน
- [ ] Healthcheck + monitoring
- [ ] Node Agents ติดตั้งพร้อม `NODE_AGENT_SHARED_SECRET`
- [ ] Cloudflare API token จำกัด scope

## 5. Recommended Production Commands

```bash
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml logs -f nova-control-plane
```

## 6. Next Steps / Hardening

1. เปลี่ยนจาก SQLite ไป MariaDB/Postgres เมื่อมี traffic สูง
2. แยก PHP Control Plane ถ้าต้องการ pure-PHP stack
3. เพิ่ม Observability
4. CI: lint + tests + image scan
