# NOVA Public Web Hosting Platform

แพลตฟอร์มเว็บโฮสติ้งหลายโหนด (Multi-Node Public Web Hosting Platform)

## Stack

- **Node.js Control Plane** (Express + React/Vite) — SQLite หรือ **PostgreSQL** เมื่อตั้ง `DATABASE_URL`
- **PHP 8.2+ bundle** (`nova-hosting/`) สำหรับ production multi-node
- Billing, Support Tickets, File Manager, Cloudflare DNS, Node Agent

## Quick start

```bash
npm install --legacy-peer-deps
cp .env.example .env
# optional: DATABASE_URL=postgres://...
npm run dev
```

## PostgreSQL

```bash
npm run migrate:pg
```

## Deploy

See `deploy/docker-compose.yml`, `deploy/Dockerfile`, `deploy/PRODUCTION_WORKFLOW.md`.

## CI / Pages

- Actions: `.github/workflows/ci.yml`
- Pages: `.github/workflows/pages.yml` → enable **Settings → Pages → GitHub Actions**

Repo: https://github.com/surnxamx-hue/nova-hosting-platform
