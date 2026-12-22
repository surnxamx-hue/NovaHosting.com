import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blockPublicPhpBundleRequest,
  isPublicPhpBundlePath,
  withTrustedClientIp,
  withWorkerSecurityHeaders,
} from './worker-security';

test('returns 404 for the public PHP bundle path for every HTTP method', () => {
  for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const request = new Request('https://example.test/api/public/php-bundle', { method });
    assert.equal(blockPublicPhpBundleRequest(request)?.status, 404);
  }
  assert.equal(isPublicPhpBundlePath('/api/public/php-bundle/'), true);
  assert.equal(isPublicPhpBundlePath('/API/PUBLIC/PHP-BUNDLE'), true);
});

test('does not block the protected admin PHP export path', () => {
  const request = new Request('https://example.test/api/admin/export-php-bundle');
  assert.equal(blockPublicPhpBundleRequest(request), null);
});

test('overwrites spoofable X-Forwarded-For with CF-Connecting-IP', () => {
  const request = new Request('https://example.test/api/auth/login', {
    headers: {
      'CF-Connecting-IP': '203.0.113.17',
      'X-Forwarded-For': '198.51.100.99, 192.0.2.44',
    },
  });

  const forwarded = withTrustedClientIp(request);
  assert.equal(forwarded.headers.get('x-forwarded-for'), '203.0.113.17');
  assert.equal(forwarded.headers.get('cf-connecting-ip'), '203.0.113.17');
});

test('preserves the original request when CF-Connecting-IP is absent', () => {
  const request = new Request('https://example.test/api/auth/login', {
    headers: { 'X-Forwarded-For': '198.51.100.99' },
  });

  assert.equal(withTrustedClientIp(request), request);
  assert.equal(request.headers.get('x-forwarded-for'), '198.51.100.99');
});

test('adds frame protection headers to every returned response', async () => {
  const response = withWorkerSecurityHeaders(new Response('ok', { status: 200 }));
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");
  assert.equal(await response.text(), 'ok');
});
