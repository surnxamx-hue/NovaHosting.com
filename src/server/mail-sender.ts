import { getRuntimeVariable } from './d1-runtime';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}
export interface MailSender { send(message: MailMessage): Promise<void>; }
type MailProvider = 'resend' | 'log';

const testOutbox: MailMessage[] = [];
export function getMailOutboxForTests(): MailMessage[] { return testOutbox.map((message) => ({ ...message })); }
export function clearMailOutboxForTests(): void { testOutbox.length = 0; }

function env(name: string): string | undefined {
  return getRuntimeVariable(name)?.trim() || undefined;
}
export function assertMailConfiguration(): MailProvider {
  const configured = env('MAIL_PROVIDER');
  const production = (env('NODE_ENV') || process.env.NODE_ENV) === 'production';
  const provider = (configured || (production ? '' : 'log')).toLowerCase();
  if (provider !== 'resend' && provider !== 'log') {
    throw new Error('Mail configuration error: MAIL_PROVIDER must be "resend" or "log"; production requires "resend".');
  }
  if (production && provider !== 'resend') {
    throw new Error('Mail configuration error: production requires MAIL_PROVIDER=resend; log delivery is disabled.');
  }
  if (provider === 'resend' && (!env('MAIL_API_KEY') || !env('MAIL_FROM'))) {
    throw new Error('Mail configuration error: MAIL_API_KEY and MAIL_FROM are required when MAIL_PROVIDER=resend.');
  }
  return provider;
}
function maskedRecipient(address: string): string {
  const at = address.lastIndexOf('@');
  return at > 0 ? address.slice(0, 1) + '***@' + address.slice(at + 1) : '[invalid-address]';
}
export function createMailSender(): MailSender {
  let provider: MailProvider;
  try {
    provider = assertMailConfiguration();
  } catch (error) {
    console.error('[mail] startup configuration error', error instanceof Error ? error.message : 'Invalid mail configuration.');
    throw error;
  }
  if (provider === 'log') {
    return { async send(message) {
      // Full message content is retained only in the test process, never printed.
      if ((env('NODE_ENV') || process.env.NODE_ENV) === 'test') testOutbox.push({ ...message });
      console.info('[mail:log] development message', {
        recipient: maskedRecipient(message.to),
        subject: message.subject,
      });
    }};
  }
  return { async send(message) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env('MAIL_API_KEY'), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env('MAIL_FROM'), to: [message.to], subject: message.subject,
          text: message.text, ...(message.html ? { html: message.html } : {}),
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Resend delivery failed with HTTP ' + response.status + '.');
    } finally { clearTimeout(timeout); }
  }};
}
export function logMailFailure(error: unknown, recipient: string): void {
  console.error('[mail] delivery failed', {
    provider: (env('MAIL_PROVIDER') || 'log').toLowerCase(),
    recipient: maskedRecipient(recipient),
    reason: error instanceof Error ? error.name : 'UnknownError',
  });
}
