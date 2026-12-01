import type { D1DatabaseBinding } from './server/d1-runtime';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1DatabaseBinding;
      APP_URL?: string;
      ADMIN_PASSCODE?: string;
      NOVA_SESSION_SECRET?: string;
      CLOUDFLARE_API_TOKEN?: string;
      NODE_AGENT_SHARED_SECRET?: string;
      PAYMENT_WEBHOOK_SECRET?: string;
    }
  }
}

export {};
