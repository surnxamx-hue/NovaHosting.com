import type { D1DatabaseBinding } from './server/d1-runtime';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1DatabaseBinding;
      APP_URL?: string;
      MAIL_PROVIDER?: string;
      MAIL_API_KEY?: string;
      MAIL_FROM?: string;
      ADMIN_PASSCODE?: string;
      NOVA_SESSION_SECRET?: string;
      CLOUDFLARE_API_TOKEN?: string;
      NODE_AGENT_SHARED_SECRET?: string;
      PAYMENT_WEBHOOK_SECRET?: string;
      PAYMENTS_ENABLED?: string;
      DNS_PROVISIONING_ENABLED?: string;
      HOSTING_PROVISIONING_ENABLED?: string;
      NODE_AGENT_ENABLED?: string;
      SUPABASE_S3_ENDPOINT?: string;
      SUPABASE_S3_REGION?: string;
      SUPABASE_S3_BUCKET?: string;
      SUPABASE_S3_ACCESS_KEY_ID?: string;
      SUPABASE_S3_SECRET_ACCESS_KEY?: string;
    }
  }
}

export {};
