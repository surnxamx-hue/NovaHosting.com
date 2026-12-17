import test from 'node:test';
import assert from 'node:assert/strict';
import { clearMailOutboxForTests, createMailSender, getMailAppUrl, getMailOutboxForTests, logMailFailure } from './mail-sender';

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
    assert.deepEqual(Object.keys(loggedMetadata).sort(), ['recipient']);
    assert.equal(loggedMetadata.recipient, 'p***@example.test');
    assert.doesNotMatch(JSON.stringify(consoleCalls), /private\.person|super-secret-token|nova\.example/);
  } finally {
    clearMailOutboxForTests();
    console.info = originalInfo;
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    if (oldProvider === undefined) delete process.env.MAIL_PROVIDER; else process.env.MAIL_PROVIDER = oldProvider;
  }
});
test('Resend adapter classifies rate limits, unverified domains, and invalid recipients without exposing provider bodies', async () => {
  const oldProvider = process.env.MAIL_PROVIDER;
  const oldKey = process.env.MAIL_API_KEY;
  const oldFrom = process.env.MAIL_FROM;
  const oldFetch = globalThis.fetch;
  process.env.MAIL_PROVIDER = 'resend';
  process.env.MAIL_API_KEY = 'test-only-key';
  process.env.MAIL_FROM = 'NOVA Test <test@example.test>';
  try {
    for (const [status, body, expected] of [
      [429, { name: 'rate_limit_exceeded', message: 'Too many requests' }, /rate limit/],
      [403, { name: 'validation_error', message: 'The domain is not verified' }, /not verified/],
      [422, { name: 'validation_error', message: 'Invalid recipient email' }, /recipient/],
    ] as const) {
      globalThis.fetch = (async () => new Response(JSON.stringify(body), {
        status, headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
      await assert.rejects(
        () => createMailSender().send({ to: 'person@example.test', subject: 'Test', text: 'No real delivery' }),
        expected
      );
    }
  } finally {
    globalThis.fetch = oldFetch;
    if (oldProvider === undefined) delete process.env.MAIL_PROVIDER; else process.env.MAIL_PROVIDER = oldProvider;
    if (oldKey === undefined) delete process.env.MAIL_API_KEY; else process.env.MAIL_API_KEY = oldKey;
    if (oldFrom === undefined) delete process.env.MAIL_FROM; else process.env.MAIL_FROM = oldFrom;
  }
});

test('production email links require APP_URL and HTTPS', () => {
  const oldNodeEnv = process.env.NODE_ENV;
  const oldAppUrl = process.env.APP_URL;
  process.env.NODE_ENV = 'production';
  delete process.env.APP_URL;
  try {
    assert.throws(() => getMailAppUrl(), /APP_URL is required/);
    process.env.APP_URL = 'http://panel.novahost.xyz';
    assert.throws(() => getMailAppUrl(), /safe HTTPS/);
    process.env.APP_URL = 'https://panel.novahost.xyz';
    assert.equal(getMailAppUrl(), 'https://panel.novahost.xyz');
  } finally {
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    if (oldAppUrl === undefined) delete process.env.APP_URL; else process.env.APP_URL = oldAppUrl;
  }
});

test('mail failure logs only a masked recipient and stable error code', () => {
  const originalError = console.error;
  const calls: unknown[][] = [];
  console.error = (...args: unknown[]) => { calls.push(args); };
  try {
    logMailFailure(new Error('provider response contains private details'), 'private.person@example.test');
    const output = JSON.stringify(calls);
    assert.match(output, /p\*\*\*@example\.test/);
    assert.match(output, /Unexpected mail delivery failure/);
    assert.doesNotMatch(output, /private\.person|private details|test-only-key/);
  } finally {
    console.error = originalError;
  }
});

test('log mail is allowed only on the approved Staging Worker host, never on a production domain', async () => {
  const saved = { n: process.env.NODE_ENV, p: process.env.MAIL_PROVIDER, a: process.env.APP_URL };
  process.env.NODE_ENV = 'production';
  process.env.MAIL_PROVIDER = 'log';
  try {
    process.env.APP_URL = 'https://nova-hosting-stg.somwang4874.workers.dev';
    await createMailSender().send({ to: 'person@example.test', subject: 'Test', text: 'Not delivered' });
    for (const url of [
      'https://novahosting.example.com', 'https://novahosting.com', 'https://evil.workers.dev',
      'http://nova-hosting-stg.somwang4874.workers.dev', '',
      'https://nova-hosting-stg.evil.workers.dev',
      'https://nova-hosting-stg.somwang4874.workers.dev.evil.com',
      'https://nova-hosting-stg.somwang4874.workers.dev:8443',
      'https://user@nova-hosting-stg.somwang4874.workers.dev',
      'not a url',
    ]) {
      process.env.APP_URL = url;
      await assert.rejects(
        () => createMailSender().send({ to: 'person@example.test', subject: 'Test', text: 'No delivery' }),
        /production requires MAIL_PROVIDER=resend/
      );
    }
  } finally {
    for (const [k, v] of [['NODE_ENV', saved.n], ['MAIL_PROVIDER', saved.p], ['APP_URL', saved.a]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});
