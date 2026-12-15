import { httpServerHandler } from 'cloudflare:node';
import express from 'express';
import { configureD1Database } from './server/d1-runtime';
import { configureObjectBucket } from './server/object-storage';
import { createOptionalSupabaseStorageBinding } from './server/s3-object-storage';
import { evaluateOrigin } from './lib/origin';

async function createHandler(env: Cloudflare.Env): Promise<ExportedHandler<Cloudflare.Env>> {
  configureD1Database(env.DB, {
    APP_URL: env.APP_URL,
    ADMIN_PASSCODE: env.ADMIN_PASSCODE,
    NOVA_SESSION_SECRET: env.NOVA_SESSION_SECRET,
    NOVA_ALLOW_EPHEMERAL_SECRET: env.NOVA_ALLOW_EPHEMERAL_SECRET,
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
    const result = evaluateOrigin({
      method: req.method,
      origin: req.headers.origin,
      host: req.headers.host,
      appUrl: env.APP_URL,
    });
    if (!result.allowed) {
      res.status(403).json({
        error: result.reason === 'invalid-origin'
          ? 'Invalid request origin.'
          : 'Cross-origin state-changing request rejected.',
      });
      return;
    }
    next();
  });
  app.use(express.json({ limit: '16mb' }));
  app.use(express.urlencoded({ extended: true, limit: '16mb' }));
  app.use('/api', createApiRouter());
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    // Log only a validated error class name; never log error messages, stacks, or objects.
    const rawName = error instanceof Error ? error.name : 'UnknownError';
    const name = /^[A-Za-z0-9_]{1,64}$/.test(rawName) ? rawName : 'UnknownError';
    console.error(`[api] unhandled error: ${name}`);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error.' });
  });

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
