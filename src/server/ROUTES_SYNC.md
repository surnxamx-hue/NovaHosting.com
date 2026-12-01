# routes.ts & portals — sync note

## Done on GitHub
- `src/server/db.ts` — dual-mode SQLite/Postgres facade + seed + metrics
- `src/server/db-adapter.ts`, `pg.ts`, `cloudflare.ts`
- `database/schema.postgres.sql`

## Still local / needs upload (large blobs)

| Path | ~Size |
|------|-------|
| `src/server/routes.ts` | 178 KB / ~4278 lines |
| `src/components/CustomerPortal.tsx` | 148 KB |
| `src/components/AdminPortal.tsx` | 112 KB |
| `src/components/PublicSite.tsx` | 62 KB |
| `src/components/AuthView.tsx` | 39 KB |
| `src/components/FileManagerPanel.tsx` | 34 KB |
| `src/components/NodeHealthVisualizer.tsx` | 26 KB |

These exist in the original zip and the agent sandbox. GitHub Contents API uploads work best under ~40–50 KB per call; the assistant is pushing them in batches.

## Fastest finish (Codespace)

From https://github.com/surnxamx-hue/nova-hosting-platform → Code → Codespaces:

1. Upload the missing files from the zip into `src/server/` and `src/components/`
2. `git add -A && git commit -m "feat: full routes + portals" && git push`

Or keep saying **ต่อ** for API batch upload.
