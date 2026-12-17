import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STAGING_ALLOWED_HOSTS,
  assertStagingAppUrl,
  buildTestFilename,
  isJsonContentType,
  parsePositiveInt,
  requiredEnv,
  sha256Hex,
} from './staging-storage-e2e.mjs';

test('allowlist contains only exact staging host', () => {
  assert.deepEqual(STAGING_ALLOWED_HOSTS, ['nova-hosting-stg.somwang4874.workers.dev']);
});

test('accepts exact staging origin', () => {
  assert.equal(
    assertStagingAppUrl('https://nova-hosting-stg.somwang4874.workers.dev'),
    'https://nova-hosting-stg.somwang4874.workers.dev',
  );
});

test('rejects production hostname', () => {
  assert.throws(
    () => assertStagingAppUrl('https://nova-hosting.somwang4874.workers.dev'),
    /production host/,
  );
});

test('rejects host that only contains stg as substring elsewhere', () => {
  assert.throws(
    () => assertStagingAppUrl('https://evil-stg.example.com'),
    /not in staging allowlist/,
  );
});

test('rejects http and embedded credentials', () => {
  assert.throws(() => assertStagingAppUrl('http://nova-hosting-stg.somwang4874.workers.dev'), /https/);
  assert.throws(
    () => assertStagingAppUrl('https://user:pass@nova-hosting-stg.somwang4874.workers.dev'),
    /embed credentials/,
  );
});

test('rejects path on APP_URL', () => {
  assert.throws(
    () => assertStagingAppUrl('https://nova-hosting-stg.somwang4874.workers.dev/api'),
    /origin only/,
  );
});

test('requiredEnv and parsePositiveInt failure paths', () => {
  assert.throws(() => requiredEnv('MISSING', {}), /Missing required/);
  assert.throws(() => parsePositiveInt('ID', '0'), /positive integer/);
  assert.throws(() => parsePositiveInt('ID', 'x'), /positive integer/);
  assert.equal(parsePositiveInt('ID', '12'), 12);
});

test('buildTestFilename is unique-ish and has no path separators', () => {
  const a = buildTestFilename('abc-123');
  const b = buildTestFilename('abc-123');
  assert.match(a, /^nova-e2e-[a-zA-Z0-9_-]+\.txt$/);
  assert.equal(a.includes('/'), false);
  assert.equal(a.includes('\\'), false);
  // same runId -> same name; different runIds differ
  assert.equal(a, b);
  assert.notEqual(buildTestFilename('aaa'), buildTestFilename('bbb'));
});

test('sha256 and json content-type helpers', () => {
  assert.equal(sha256Hex(Buffer.from('abc')), sha256Hex(Buffer.from('abc')));
  assert.notEqual(sha256Hex(Buffer.from('abc')), sha256Hex(Buffer.from('abd')));
  assert.equal(isJsonContentType('application/json; charset=utf-8'), true);
  assert.equal(isJsonContentType('text/plain'), false);
});
