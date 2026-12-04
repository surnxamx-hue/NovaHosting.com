import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOrigin } from './origin';

const APP_URL = 'https://nova-hosting-stg.acct.workers.dev';
const STAGING_HOST = 'nova-hosting-stg.acct.workers.dev';
const PLACEHOLDER_APP_URL = 'https://nova-hosting-stg.<account>.workers.dev';

for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
  test(`${method} allows same-origin and configured APP_URL origins`, () => {
    assert.deepEqual(
      evaluateOrigin({ method, origin: APP_URL, host: STAGING_HOST, appUrl: APP_URL }),
      { allowed: true },
    );
    assert.deepEqual(
      evaluateOrigin({ method, origin: 'https://custom.example.com', host: 'custom.example.com', appUrl: APP_URL }),
      { allowed: true },
    );
    assert.deepEqual(
      evaluateOrigin({ method, origin: 'https://custom.example.com', host: 'internal-worker:3000', appUrl: 'https://custom.example.com' }),
      { allowed: true },
    );
  });

  test(`${method} rejects cross-origin and malformed origins`, () => {
    assert.deepEqual(
      evaluateOrigin({ method, origin: 'https://evil.example.com', host: STAGING_HOST, appUrl: APP_URL }),
      { allowed: false, reason: 'cross-origin' },
    );
    assert.deepEqual(
      evaluateOrigin({ method, origin: 'not-a-url', host: STAGING_HOST, appUrl: APP_URL }),
      { allowed: false, reason: 'invalid-origin' },
    );
  });
}

test('safe methods and non-browser requests are allowed', () => {
  assert.deepEqual(
    evaluateOrigin({ method: 'GET', origin: 'https://evil.example.com', host: STAGING_HOST, appUrl: APP_URL }),
    { allowed: true },
  );
  assert.deepEqual(
    evaluateOrigin({ method: 'HEAD', origin: 'https://evil.example.com', host: STAGING_HOST, appUrl: APP_URL }),
    { allowed: true },
  );
  assert.deepEqual(
    evaluateOrigin({ method: 'OPTIONS', origin: 'https://evil.example.com', host: STAGING_HOST, appUrl: APP_URL }),
    { allowed: true },
  );
  assert.deepEqual(
    evaluateOrigin({ method: 'POST', origin: undefined, host: STAGING_HOST, appUrl: APP_URL }),
    { allowed: true },
  );
  assert.deepEqual(
    evaluateOrigin({ method: 'POST', origin: 'https://evil.example.com', host: undefined, appUrl: APP_URL }),
    { allowed: true },
  );
});

test('P0 regression: a placeholder APP_URL rejects state-changing requests with an origin', () => {
  assert.deepEqual(
    evaluateOrigin({ method: 'POST', origin: APP_URL, host: STAGING_HOST, appUrl: PLACEHOLDER_APP_URL }),
    { allowed: false, reason: 'invalid-origin' },
  );
  assert.deepEqual(
    evaluateOrigin({ method: 'DELETE', origin: 'https://evil.example.com', host: STAGING_HOST, appUrl: PLACEHOLDER_APP_URL }),
    { allowed: false, reason: 'invalid-origin' },
  );
});
