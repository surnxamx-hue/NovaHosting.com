import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SECRET_LENGTH,
  MissingSessionSecretError,
  resolveSessionSecret,
} from './session-secret';

test('uses configured secret unchanged after trimming and does not generate', () => {
  const secret = 'x'.repeat(40);
  let generated = false;
  const result = resolveSessionSecret(
    (name) => name === 'NOVA_SESSION_SECRET' ? `  ${secret}  ` : undefined,
    () => { generated = true; return 'generated'; },
  );
  assert.equal(result, secret);
  assert.equal(generated, false);
});

test('throws for undefined or empty configured value by default', () => {
  for (const value of [undefined, '', '   ']) {
    assert.throws(
      () => resolveSessionSecret((name) => name === 'NOVA_SESSION_SECRET' ? value : undefined, () => 'generated'),
      MissingSessionSecretError,
    );
  }
});

test('warns but accepts configured secrets shorter than the minimum without logging the value', () => {
  const secret = 'short-value';
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  try {
    assert.equal(resolveSessionSecret((name) => name === 'NOVA_SESSION_SECRET' ? secret : undefined, () => 'unused'), secret);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(MIN_SECRET_LENGTH, 32);
  assert.equal(warnings.length, 1);
  assert.equal(warnings.flat().join(' ').includes(secret), false);
});

test('allows ephemeral generation only with explicit NOVA_ALLOW_EPHEMERAL_SECRET=1 and warns safely', () => {
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  try {
    let calls = 0;
    const result = resolveSessionSecret(
      (name) => name === 'NOVA_ALLOW_EPHEMERAL_SECRET' ? '1' : undefined,
      () => { calls += 1; return 'ephemeral-generated-value'; },
    );
    assert.equal(result, 'ephemeral-generated-value');
    assert.equal(calls, 1);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 1);
  assert.equal(warnings.flat().join(' ').includes('ephemeral-generated-value'), false);
});

test('does not cache failed resolution and never includes configured secret in errors', () => {
  const secret = 's'.repeat(40);
  let configured: string | undefined;
  assert.throws(
    () => resolveSessionSecret((name) => name === 'NOVA_SESSION_SECRET' ? configured : undefined, () => 'unused'),
    (error: unknown) => {
      assert.ok(error instanceof MissingSessionSecretError);
      assert.equal(error.message.includes(secret), false);
      return true;
    },
  );
  configured = secret;
  assert.equal(resolveSessionSecret((name) => name === 'NOVA_SESSION_SECRET' ? configured : undefined, () => 'unused'), secret);
});
