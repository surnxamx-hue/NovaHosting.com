import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveServerSecret } from './server-secret';

test('uses a configured D1 secret after trimming whitespace', () => {
  const secret = 'a'.repeat(32);
  assert.equal(resolveServerSecret(`  ${secret}  `, true, () => 'fallback'), secret);
});

test('fails closed when the D1 secret is missing', () => {
  assert.throws(
    () => resolveServerSecret(undefined, true, () => 'fallback'),
    /NOVA_SESSION_SECRET is required for the D1 runtime/,
  );
});

test('rejects a short D1 secret', () => {
  assert.throws(
    () => resolveServerSecret('too-short', true, () => 'fallback'),
    /at least 32 bytes/,
  );
});

test('retains a generated fallback for local non-D1 development', () => {
  assert.equal(resolveServerSecret(undefined, false, () => 'local-fallback'), 'local-fallback');
});
