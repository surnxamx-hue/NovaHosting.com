import { httpServerHandler } from 'cloudflare:node';
import express from 'express';
import { configureD1Database } from './server/d1-runtime';
import { configureObjectBucket } from './server/object-storage';
import { createOptionalSupabaseStorageBinding } from './server/s3-object-storage';

async function createHandler(env: Cloudflare.Env): Promise<ExportedHandler<Cloudflare.Env>> {
  configureD1Database(env.DB, {
    APP_URL: env.APP_URL,
    ADMIN_PASSCODE: env.ADMIN_PASSCODE,
    NOVA_SESSION_SECRET: env.NOVA_SESSION_SECRET,
    CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
    NODE_AGENT_SHARED_SECRET: env.NODE_AGENT_SHARED_SECRET,
    PAYMENT_WEBHOOK_SECRET: env.PAYMENT_WEBHOOK_SECRET,
  });
  const objectStorage = createOptionalSupabaseStorageBinding({
    endpoint: env.SUPABASE_S3_ENDPOINT,
    region: env.SUPABASE_S3_REGION,
    bucket: env.SUPABASE_S3_BUCKET,
    accessKeyId: env.SUPABASE_S3_ACCESS_KEY_ID,
    secretAccessKey: env.SUPABASE_S3_SECRET_ACCESS_KEY,
  });
  if (!objectStorage) {
    console.error('Supabase S3 credentials are missing; object-storage features are unavailable.');
  }
  configureObjectBucket(objectStorage);

  const { createApiRouter } = await import('./server/routes');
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
    if (req.path === '/agent/heartbeat' || req.path === '/billing/webhook') {
      next();
      return;
    }
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin && host && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      try {
        const originHost = new URL(origin).host;
        const configuredAppHost = env.APP_URL ? new URL(env.APP_URL).host : null;
        if (originHost !== host && originHost !== configuredAppHost) {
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

  app.listen(3000);
  return httpServerHandler({ port: 3000 });
}

let handlerPromise: Promise<ExportedHandler<Cloudflare.Env>> | undefined;

export default {
  async fetch(
    request: Request<unknown, IncomingRequestCfProperties>,
    env: Cloudflare.Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    handlerPromise ??= createHandler(env);
    const handler = await handlerPromise;
    if (!handler.fetch) throw new Error('Cloudflare Node HTTP server handler has no fetch handler.');
    return handler.fetch(request, env, ctx);
  },
};
