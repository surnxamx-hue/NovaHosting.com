import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
// vite loaded dynamically when not in production

// Minimal .env loader
try {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const i = t.indexOf('=');
      if (i <= 0) continue;
      const key = t.slice(0, i).trim();
      let val = t.slice(i + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = val;
    }
  }
} catch { /* ignore */ }
import { initSchemaAndSeed, refreshLocalNodeMetrics, suspendLegacyDemoCustomer } from './src/server/db';
import { isPostgres, initPostgresSchemaAndSeed } from './src/server/db-adapter';
import { createApiRouter } from './src/server/routes';

async function startServer() {
  if (isPostgres) {
    console.log('[nova] Using PostgreSQL (DATABASE_URL detected)');
    await initPostgresSchemaAndSeed();
  } else {
    console.log('[nova] Using local SQLite');
    initSchemaAndSeed();
  }
  await suspendLegacyDemoCustomer();
  try {
    await refreshLocalNodeMetrics();
  } catch (e) {
    console.warn('[nova] refreshLocalNodeMetrics skipped:', (e as Error).message);
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });
  app.use('/api', (req, res, next) => {
    // Allow signed machine-to-machine endpoints regardless of Origin
    if (req.path === '/agent/heartbeat' || req.path === '/billing/webhook') {
      next();
      return;
    }
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin && host && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      try {
        const originHost = new URL(origin).host;
        const appUrlHost = process.env.APP_URL ? new URL(process.env.APP_URL).host : null;
        if (originHost !== host && originHost !== appUrlHost) {
          res.status(403).json({ error: 'Cross-origin state-changing request rejected.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
    }
    next();
  });
  app.use(express.json({ limit: '16mb' }));
  app.use(express.urlencoded({ extended: true, limit: '16mb' }));

  app.use('/api', createApiRouter());

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (e) {
      console.warn('[nova] Vite unavailable, serving API only:', (e as Error).message);
      app.get('/', (_req, res) => res.type('html').send('<h1>NOVA API</h1><p>Vite UI not bundled in this runtime. API is live under /api/*</p>'));
    }
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) res.sendFile(indexPath);
      else res.status(404).send('Build output not found.');
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`NOVA Hosting Control Plane listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NOVA Hosting server:', err);
  process.exit(1);
});
