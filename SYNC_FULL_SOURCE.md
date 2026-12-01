# Sync full source from local machine

This repository was bootstrapped via API with core layout, CI, Pages, deploy configs, and partial source.

Large files still need a normal `git push` from the project directory that contains the complete tree (~83 source files including `src/server/routes.ts` and portal components).

## One-time full sync

```bash
cd /path/to/nova-hosting-platform

git remote set-url origin https://github.com/surnxamx-hue/nova-hosting-platform.git

# Local commit already has the full tree
git push -u origin main --force
```

Or with GitHub CLI:

```bash
gh auth login
git push -u origin main --force
```

After push, confirm these paths exist on GitHub:

- `src/server/routes.ts`
- `src/server/db.ts`
- `src/server/db-adapter.ts`
- `src/components/AdminPortal.tsx`
- `src/components/CustomerPortal.tsx`
- `src/components/PublicSite.tsx`
- `nova-hosting/public/index.php`

## Enable GitHub Pages

**Settings → Pages → Source: GitHub Actions**

Site URL: https://surnxamx-hue.github.io/nova-hosting-platform/
