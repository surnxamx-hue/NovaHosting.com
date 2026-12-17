import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveNovaRoute } from '../routing.ts';

test('resolves public and authentication document routes', () => {
  assert.deepEqual(resolveNovaRoute('/'), { area: 'public' });
  assert.deepEqual(resolveNovaRoute('/login'), { area: 'auth', mode: 'login' });
  assert.deepEqual(resolveNovaRoute('/register'), { area: 'auth', mode: 'register' });
  assert.deepEqual(resolveNovaRoute('/admin-login'), { area: 'auth', mode: 'admin' });
  assert.deepEqual(resolveNovaRoute('/forgot-password'), { area: 'auth', mode: 'forgot' });
});

test('resolves known customer and admin module routes', () => {
  assert.deepEqual(resolveNovaRoute('/portal/hosting'), { area: 'customer', tab: 'hosting' });
  assert.deepEqual(resolveNovaRoute('/portal/files'), { area: 'customer', tab: 'files' });
  assert.deepEqual(resolveNovaRoute('/admin/users'), { area: 'admin', tab: 'users' });
  assert.deepEqual(resolveNovaRoute('/admin/monitoring'), { area: 'admin', tab: 'monitoring' });
});

test('normalizes trailing slashes', () => {
  assert.deepEqual(resolveNovaRoute('/portal/hosting/'), { area: 'customer', tab: 'hosting' });
  assert.deepEqual(resolveNovaRoute('/admin/users///'), { area: 'admin', tab: 'users' });
  assert.deepEqual(resolveNovaRoute('////'), { area: 'public' });
});

test('returns not-found for unknown routes and modules', () => {
  assert.deepEqual(resolveNovaRoute('/unknown'), { area: 'not-found' });
  assert.deepEqual(resolveNovaRoute('/portal/not-a-module'), { area: 'not-found' });
  assert.deepEqual(resolveNovaRoute('/admin/not-a-module'), { area: 'not-found' });
});

test('resolves one-time authentication token pages and admin plans', () => {
  assert.deepEqual(resolveNovaRoute('/reset-password'), { area: 'token', mode: 'reset' });
  assert.deepEqual(resolveNovaRoute('/verify-email'), { area: 'token', mode: 'verify' });
  assert.deepEqual(resolveNovaRoute('/admin/plans'), { area: 'admin', tab: 'plans' });
});
