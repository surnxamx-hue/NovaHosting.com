# Sync full source without a PC

Repo: https://github.com/surnxamx-hue/nova-hosting-platform

## Already on GitHub

- Core layout, CI/Pages workflows, deploy (Docker/Nginx)
- Postgres: `pg.ts`, **`db-adapter.ts`**, `cloudflare.ts`
- Security / billing / scheduler + tests
- PHP: Router, NodeScheduler, NodeAgent, Billing, **FileManager**
- Scripts: path-bypass, harden-release, verify-staging, rollback, agent.php
- Docs: OPERATIONS, CUTOVER_DAY, PRODUCTION_CHECKLIST

## Still needed (large files)

| File | ~Size |
|------|-------|
| `database/schema.postgres.sql` | 16 KB |
| `src/server/db.ts` | 41 KB |
| `src/server/routes.ts` | 178 KB |
| `AdminPortal` / `CustomerPortal` / `PublicSite` / `AuthView` | 35–140 KB |
| PHP SecurityService, public/index.php, schema.sql, install/tests | medium–large |

## Options without your own PC

1. **Ask the assistant to keep uploading** via GitHub API (say **ต่อ**).
2. **GitHub Codespaces** or **github.dev** from the repo page, then paste/upload remaining files.
3. Borrow any browser once and `git push` the full tree.

## Runtime already verified in sandbox

- Postgres via `DATABASE_URL`
- Auth register/login, portal hosting provision
- Public `/api/public/storage-pool`
