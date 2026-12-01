# Sync full source without a PC

Repo: https://github.com/surnxamx-hue/nova-hosting-platform

## Already on GitHub

Core layout, CI/Pages workflows, deploy configs, App shell, billing/scheduler helpers, Postgres `pg.ts`, and parts of the PHP bundle.

## Still needed (large files)

These exist in the agent workspace and still need upload:

- `src/server/routes.ts` (~178 KB)
- `src/server/db.ts`, `src/server/db-adapter.ts`
- `src/components/AdminPortal.tsx`, `CustomerPortal.tsx`, `PublicSite.tsx`, `AuthView.tsx`
- remaining PHP services / schema / scripts

## Options without your own PC

1. **Ask the assistant to keep uploading** file-by-file via GitHub API (works; large files take several steps).
2. **GitHub website on phone**: open the repo → **Add file** → **Upload files** (if you obtain a zip of the project).
3. **Borrow any browser once** (friend/library/internet cafe):
   ```bash
   git clone https://github.com/surnxamx-hue/nova-hosting-platform.git
   # copy full project tree over the clone, then:
   git add -A && git commit -m "full source" && git push
   ```
4. **GitHub Codespaces** (free tier) from the repo page on mobile browser, then upload/paste files there.

## After full sync

Enable **Settings → Pages → GitHub Actions** for the docs site.
