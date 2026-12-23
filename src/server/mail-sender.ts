import { STAGING_WORKERS_DEV_HOST } from '../lib/staging-config';
import { getRuntimeVariable } from './d1-runtime';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}
export interface MailSender { send(message: MailMessage): Promise<void>; }
type MailProvider = 'resend' | 'log';
export type MailFailureCode = 'configuration' | 'rate_limited' | 'domain_not_verified' | 'invalid_recipient' | 'timeout' | 'network' | 'provider_error';

export class MailDeliveryError extends Error {
  constructor(readonly code: MailFailureCode, message: string) {
    super(message);
    this.name = 'MailDeliveryError';
  }
}

const testOutbox: MailMessage[] = [];
export function getMailOutboxForTests(): MailMessage[] { return testOutbox.map((message) => ({ ...message })); }
export function clearMailOutboxForTests(): void { testOutbox.length = 0; }

function env(name: string): string | undefined {
  return getRuntimeVariable(name)?.trim() || undefined;
}
function isProduction(): boolean {
  return (env('NODE_ENV') || process.env.NODE_ENV) === 'production';
}
// The Worker always runs with NODE_ENV=production, so "log" delivery is allowed only when
// APP_URL is exactly the approved Staging workers.dev host (pinned to our account).
// A real production domain can never match.
// Single source of truth: STAGING_WORKERS_DEV_HOST in src/lib/staging-config.ts
const APPROVED_STAGING_HOST = STAGING_WORKERS_DEV_HOST;
function isApprovedStagingApp(): boolean {
  const appUrl = env('APP_URL');
  if (!appUrl) return false;
  try {
    const url = new URL(appUrl);
    return url.protocol === 'https:'
      && url.hostname === APPROVED_STAGING_HOST
      && url.port === '' && url.username === '' && url.password === '';
  } catch { return false; }
}

export function assertMailConfiguration(): MailProvider {
  const configured = env('MAIL_PROVIDER');
  const provider = (configured || (isProduction() ? '' : 'log')).toLowerCase();
  if (provider !== 'resend' && provider !== 'log') {
    throw new MailDeliveryError('configuration', 'Mail configuration error: MAIL_PROVIDER must be "resend" or "log"; production requires "resend".');
  }
  if (isProduction() && provider !== 'resend' && !(provider === 'log' && isApprovedStagingApp())) {
    throw new MailDeliveryError('configuration', 'Mail configuration error: production requires MAIL_PROVIDER=resend; log delivery is disabled.');
  }
  if (provider === 'resend' && (!env('MAIL_API_KEY') || !env('MAIL_FROM'))) {
    throw new MailDeliveryError('configuration', 'Mail configuration error: MAIL_API_KEY and MAIL_FROM are required when MAIL_PROVIDER=resend.');
  }
  return provider;
}

export function getMailAppUrl(): string {
  const configured = env('APP_URL');
  if (!configured) {
    if (isProduction()) throw new MailDeliveryError('configuration', 'Mail configuration error: APP_URL is required for production email links.');
    return 'http://localhost:3000';
  }
  let url: URL;
  try { url = new URL(configured); }
  catch { throw new MailDeliveryError('configuration', 'Mail configuration error: APP_URL must be an absolute URL.'); }
  if (url.username || url.password || url.search || url.hash || (isProduction() && url.protocol !== 'https:')) {
    throw new MailDeliveryError('configuration', 'Mail configuration error: APP_URL must be a safe HTTPS application URL in production.');
  }
  return configured.replace(/\/$/, '');
}

function maskedRecipient(address: string): string {
  const at = address.lastIndexOf('@');
  return at > 0 ? address.slice(0, 1) + '***@' + address.slice(at + 1) : '[invalid-address]';
}

function classifyResendFailure(status: number, providerCode: string, providerMessage: string): MailFailureCode {
  const detail = (providerCode + ' ' + providerMessage).toLowerCase();
  if (status === 429) return 'rate_limited';
  if (/domain.*(not verified|unverified)|not.*verified.*domain/.test(detail)) return 'domain_not_verified';
  if (/invalid.*(email|recipient)|recipient.*invalid|validation_error/.test(detail) || status === 422) return 'invalid_recipient';
  return 'provider_error';
}

export function createMailSender(): MailSender {
  // Validate at send time so missing mail configuration does not prevent Worker startup.
  return { async send(message) {
    const provider = assertMailConfiguration();
    if (provider === 'log') {
      if ((env('NODE_ENV') || process.env.NODE_ENV) === 'test') testOutbox.push({ ...message });
      console.info('[mail:log] development message', { recipient: maskedRecipient(message.to) });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      let response: Response;
      try {
        response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + env('MAIL_API_KEY'), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: env('MAIL_FROM'), to: [message.to], subject: message.subject,
            text: message.text, ...(message.html ? { html: message.html } : {}),
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw new MailDeliveryError('timeout', 'Resend delivery timed out.');
        }
        throw new MailDeliveryError('network', 'Resend delivery could not reach the provider.');
      }
      if (!response.ok) {
        let providerCode = '';
        let providerMessage = '';
        try {
          const payload = await response.json() as { name?: unknown; message?: unknown; statusCode?: unknown };
          providerCode = typeof payload.name === 'string' ? payload.name : '';
          providerMessage = typeof payload.message === 'string' ? payload.message : '';
        } catch { /* provider response bodies are never logged or returned */ }
        const code = classifyResendFailure(response.status, providerCode, providerMessage);
        const messageByCode: Record<MailFailureCode, string> = {
          configuration: 'Mail configuration is invalid.',
          rate_limited: 'Resend rate limit reached.',
          domain_not_verified: 'Resend sender domain is not verified.',
          invalid_recipient: 'Resend rejected the recipient address.',
          timeout: 'Resend delivery timed out.',
          network: 'Resend delivery could not reach the provider.',
          provider_error: 'Resend delivery failed with HTTP ' + response.status + '.',
        };
        throw new MailDeliveryError(code, messageByCode[code]);
      }
    } finally { clearTimeout(timeout); }
  }};
}

export function logMailFailure(error: unknown, recipient: string): void {
  const code = error instanceof MailDeliveryError ? error.code : 'provider_error';
  const reason = error instanceof MailDeliveryError ? error.message : 'Unexpected mail delivery failure.';
  console.error('[mail] delivery failed', {
    provider: (env('MAIL_PROVIDER') || 'unconfigured').toLowerCase(),
    recipient: maskedRecipient(recipient),
    code,
    reason,
  });
}
