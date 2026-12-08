import test from 'node:test';
import assert from 'node:assert/strict';
import { clearMailOutboxForTests, createMailSender, getMailOutboxForTests } from './mail-sender';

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
    assert.match(String(captured?.init?.body), /person@example\.test/);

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

test('production mail misconfiguration does not prevent router startup but blocks delivery', async () => {
  const oldNodeEnv = process.env.NODE_ENV;
  const oldProvider = process.env.MAIL_PROVIDER;
  const oldKey = process.env.MAIL_API_KEY;
  const oldFrom = process.env.MAIL_FROM;
  process.env.NODE_ENV = 'production';
  process.env.MAIL_PROVIDER = 'log';
  delete process.env.MAIL_API_KEY;
  delete process.env.MAIL_FROM;
  try {
    // Router construction must remain safe even when mail credentials are absent.
    const sender = createMailSender();
    await assert.rejects(
      () => sender.send({ to: 'person@example.test', subject: 'Test', text: 'No delivery' }),
      /production requires MAIL_PROVIDER=resend/
    );

    delete process.env.MAIL_PROVIDER;
    const missingProviderSender = createMailSender();
    await assert.rejects(
      () => missingProviderSender.send({ to: 'person@example.test', subject: 'Test', text: 'No delivery' }),
      /MAIL_PROVIDER must be/
    );

    process.env.MAIL_PROVIDER = 'resend';
    const missingCredentialsSender = createMailSender();
    await assert.rejects(
      () => missingCredentialsSender.send({ to: 'person@example.test', subject: 'Test', text: 'No delivery' }),
      /MAIL_API_KEY and MAIL_FROM are required/
    );
  } finally {
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    if (oldProvider === undefined) delete process.env.MAIL_PROVIDER; else process.env.MAIL_PROVIDER = oldProvider;
    if (oldKey === undefined) delete process.env.MAIL_API_KEY; else process.env.MAIL_API_KEY = oldKey;
    if (oldFrom === undefined) delete process.env.MAIL_FROM; else process.env.MAIL_FROM = oldFrom;
  }
});

test('log provider keeps full messages only in the test outbox and prints masked metadata', async () => {
  const oldNodeEnv = process.env.NODE_ENV;
  const oldProvider = process.env.MAIL_PROVIDER;
  const originalInfo = console.info;
  const consoleCalls: unknown[][] = [];
  process.env.NODE_ENV = 'test';
  process.env.MAIL_PROVIDER = 'log';
  console.info = (...args: unknown[]) => { consoleCalls.push(args); };
  clearMailOutboxForTests();
  const message = {
    to: 'private.person@example.test',
    subject: 'Reset your password',
    text: 'https://nova.example/reset-password?token=super-secret-token',
  };
  try {
    await createMailSender().send(message);
    assert.deepEqual(getMailOutboxForTests(), [message]);
    assert.equal(consoleCalls.length, 1);
    const loggedMetadata = consoleCalls[0][1] as Record<string, unknown>;
    assert.deepEqual(Object.keys(loggedMetadata).sort(), ['recipient', 'subject']);
    assert.equal(loggedMetadata.recipient, 'p***@example.test');
    assert.equal(loggedMetadata.subject, message.subject);
    assert.doesNotMatch(JSON.stringify(consoleCalls), /private\.person|super-secret-token|nova\.example/);
  } finally {
    clearMailOutboxForTests();
    console.info = originalInfo;
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    if (oldProvider === undefined) delete process.env.MAIL_PROVIDER; else process.env.MAIL_PROVIDER = oldProvider;
  }
});
