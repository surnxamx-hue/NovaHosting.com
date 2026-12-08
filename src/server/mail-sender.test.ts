import test from 'node:test';
import assert from 'node:assert/strict';
import { createMailSender } from './mail-sender';

test('Resend adapter sends through mocked fetch and rejects non-2xx responses', async () => {
  const oldProvider = process.env.MAIL_PROVIDER;
  const oldKey = process.env.MAIL_API_KEY;
  const oldFrom = process.env.MAIL_FROM;
  const oldFetch = globalThis.fetch;
  process.env.MAIL_PROVIDER = 'resend';
  process.env.MAIL_API_KEY = 'test-only-key';
  process.env.MAIL_FROM = 'NOVA Test <test@example.test>';
  let captured: { url: string; init?: RequestInit } | undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    captured = { url: String(input), init };
    return new Response('', { status: 202 });
  }) as typeof fetch;
  try {
    const sender = createMailSender();
    await sender.send({ to: 'person@example.test', subject: 'Test', text: 'No real delivery' });
    assert.equal(captured?.url, 'https://api.resend.com/emails');
    assert.equal((captured?.init?.headers as Record<string, string>).Authorization, 'Bearer test-only-key');
    assert.match(String(captured?.init?.body), /person@example\\.test/);

    globalThis.fetch = (async () => new Response('', { status: 503 })) as typeof fetch;
    await assert.rejects(
      () => sender.send({ to: 'person@example.test', subject: 'Failure', text: 'Mocked failure' }),
      /HTTP 503/
    );
  } finally {
    globalThis.fetch = oldFetch;
    if (oldProvider === undefined) delete process.env.MAIL_PROVIDER; else process.env.MAIL_PROVIDER = oldProvider;
    if (oldKey === undefined) delete process.env.MAIL_API_KEY; else process.env.MAIL_API_KEY = oldKey;
    if (oldFrom === undefined) delete process.env.MAIL_FROM; else process.env.MAIL_FROM = oldFrom;
  }
});

test('production rejects log-only and missing mail configuration', () => {
  const oldNodeEnv = process.env.NODE_ENV;
  const oldProvider = process.env.MAIL_PROVIDER;
  process.env.NODE_ENV = 'production';
  process.env.MAIL_PROVIDER = 'log';
  try {
    assert.throws(() => createMailSender(), /production requires MAIL_PROVIDER=resend/);
    delete process.env.MAIL_PROVIDER;
    assert.throws(() => createMailSender(), /MAIL_PROVIDER must be/);
  } finally {
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    if (oldProvider === undefined) delete process.env.MAIL_PROVIDER; else process.env.MAIL_PROVIDER = oldProvider;
  }
});
