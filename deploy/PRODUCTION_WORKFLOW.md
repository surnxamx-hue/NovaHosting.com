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
2. Deploy ด้วย docker-compose บนเครื่อง staging (หรือ k8s namespace `staging`)
3. ตั้ง `APP_URL=https://staging-panel.example.com`
4. รัน smoke tests จาก `nova-hosting/tests/` และ `src/server/api.test.ts`
5. ใช้ `STAGING_RUNBOOK.md` และ `CUTOVER_DAY.md` เป็น checklist

คำสั่งทดสอบหลักหลัง deploy:

```bash
# Public
curl -s https://staging-panel.../api/public/storage-pool

# Register + Login + Provision (ตัวอย่าง)
curl -X POST .../api/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"stage@test.local","password":"StagePass1!","fullName":"Stage User"}'

TOKEN=...
curl -X POST .../api/portal/hosting -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"primaryDomain":"demo.stage.example.com"}'
```

## 4. Production Checklist (ย่อ)

- [ ] Secrets ทั้งหมดสุ่มใหม่และเก็บใน secret manager (ไม่ commit)
- [ ] `APP_URL` ใช้ `https://`
- [ ] TLS ถูกต้อง + HSTS
- [ ] Nginx / reverse proxy ตั้ง Origin / Host check แล้ว (มีใน server.ts อยู่แล้ว)
- [ ] Volume `/data` มี backup รายวัน (SQLite + tenants)
- [ ] Healthcheck + monitoring (Prometheus / uptime)
- [ ] Rate limit login / register ที่ Nginx หรือ Cloudflare
- [ ] Node Agents ติดตั้งบนเครื่องจริงพร้อม `NODE_AGENT_SHARED_SECRET` เดียวกัน
- [ ] Cloudflare API token จำกัด scope
- [ ] ปิด public registration ถ้าต้องการ (`registration_enabled` setting)
- [ ] ทดสอบ backup/restore และ owner-recovery script

ดูรายละเอียดเต็มใน `PRODUCTION_CHECKLIST.md`, `OPERATIONS.md`, `CUTOVER_DAY.md`

## 5. Recommended Production Commands

```bash
# Build & start
docker compose -f deploy/docker-compose.yml up -d --build

# Logs
docker compose -f deploy/docker-compose.yml logs -f nova-control-plane

# Backup SQLite (ตัวอย่าง)
docker exec nova-cp sqlite3 /data/storage/nova_control_plane.db ".backup /data/backups/cp-$(date +%F).db"

# Scale later: เปลี่ยน SQLite → managed Postgres แล้วปรับ db.ts
```

## 6. Next Steps / Hardening

1. เปลี่ยนจาก SQLite ไป MariaDB/Postgres เมื่อมี traffic สูง (schema มีอยู่แล้วใน `nova-hosting/database/schema.sql`)
2. แยก PHP Control Plane (`nova-hosting/`) ถ้าต้องการ pure-PHP stack บน shared hosting หลายเครื่อง
3. เพิ่ม Observability (OpenTelemetry / structured logs)
4. CI: `npm run lint` + `bun test` / PHPUnit + image scan ก่อน push image

## 7. สิ่งที่ทดสอบแล้วในเครื่องนี้ (Dev session)

- Server รันบน port 3001 สำเร็จ
- `GET /api/public/storage-pool` → 200 + cluster metrics
- `POST /api/auth/register` (fullName) → 201 + token
- `POST /api/auth/login` → token
- `GET /api/auth/me` (Bearer) → user profile
- `POST /api/portal/hosting` ด้วย `primaryDomain` → 201 + full provision steps (directory, vhost, DNS, SSL simulation)

UI (SPA) ตอบ 200 ที่ root
