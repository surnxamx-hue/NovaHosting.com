import { httpServerHandler } from 'cloudflare:node';
import express from 'express';
import { configureD1Database } from './server/d1-runtime';
import { configureObjectBucket } from './server/object-storage';
import { createOptionalSupabaseStorageBinding } from './server/s3-object-storage';
import { evaluateOrigin } from './lib/origin';
import { waitForBackgroundTasks } from './server/request-background';
import {
  isPublicPhpBundlePath,
  withTrustedClientIp,
  withWorkerSecurityHeaders,
} from './lib/worker-security';

async function createHandler(env: Cloudflare.Env): Promise<ExportedHandler<Cloudflare.Env>> {
  const mailEnv = env as Cloudflare.Env & { MAIL_PROVIDER?: string; MAIL_API_KEY?: string; MAIL_FROM?: string };
  configureD1Database(env.DB, {
    APP_URL: env.APP_URL,
    ADMIN_PASSCODE: env.ADMIN_PASSCODE,
    NOVA_SESSION_SECRET: env.NOVA_SESSION_SECRET,
    CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
    NODE_AGENT_SHARED_SECRET: env.NODE_AGENT_SHARED_SECRET,
    PAYMENT_WEBHOOK_SECRET: env.PAYMENT_WEBHOOK_SECRET,
    MAIL_PROVIDER: mailEnv.MAIL_PROVIDER,
    MAIL_API_KEY: mailEnv.MAIL_API_KEY,
    MAIL_FROM: mailEnv.MAIL_FROM,
    NODE_ENV: 'production',
    PAYMENTS_ENABLED: env.PAYMENTS_ENABLED,
    DNS_PROVISIONING_ENABLED: env.DNS_PROVISIONING_ENABLED,
    HOSTING_PROVISIONING_ENABLED: env.HOSTING_PROVISIONING_ENABLED,
    NODE_AGENT_ENABLED: env.NODE_AGENT_ENABLED,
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
    res.setHeader('Referrer-Policy', 'no-referrer');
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
    const requestUrl = new URL(request.url);
    if (isPublicPhpBundlePath(requestUrl.pathname)) {
      return withWorkerSecurityHeaders(new Response(null, { status: 404 }));
    }
    if ((request.method === 'GET' || request.method === 'HEAD') &&
        (requestUrl.pathname === '/verify-email' || requestUrl.pathname === '/reset-password')) {
      const assetResponse = await env.ASSETS.fetch(request);
      const headers = new Headers(assetResponse.headers);
      headers.set('Referrer-Policy', 'no-referrer');
      return withWorkerSecurityHeaders(new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      }));
    }
    handlerPromise ??= createHandler(env);
    const handler = await handlerPromise;
    if (!handler.fetch) throw new Error('Cloudflare Node HTTP server handler has no fetch handler.');
    const forwardedRequest = withTrustedClientIp(request);
    const response = await handler.fetch(forwardedRequest, env, ctx);
    ctx.waitUntil(waitForBackgroundTasks());
    return withWorkerSecurityHeaders(response);
  },
};
