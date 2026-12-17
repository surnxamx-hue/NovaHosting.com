import assert from 'node:assert/strict';
import test from 'node:test';
import { canManageHostingPlans, hasAdminPortalAccess, normalizeSessionUser } from './auth-session';

test('restores roles returned beside the /auth/me user object', () => {
  const user = normalizeSessionUser({ user: { id: 7, email: 'admin@example.test', full_name: 'Admin' }, roles: ['admin'] });
  assert.deepEqual(user?.roles, ['admin']);
});

test('falls back to nested roles and fails closed when roles are missing', () => {
  assert.deepEqual(normalizeSessionUser({ user: { id: 8, email: 'user@example.test', full_name: 'User', roles: ['customer'] } })?.roles, ['customer']);
  assert.deepEqual(normalizeSessionUser({ user: { id: 9, email: 'user2@example.test', full_name: 'User 2' } })?.roles, []);
  assert.equal(normalizeSessionUser({ user: { email: 'broken@example.test' } }), null);
});

test('allows support in Admin Portal but restricts plan management to administrators', () => {
  const support = { roles: ['support'] };
  assert.equal(hasAdminPortalAccess(support), true);
  assert.equal(canManageHostingPlans(support), false);
  assert.equal(canManageHostingPlans({ roles: ['admin'] }), true);
  assert.equal(canManageHostingPlans({ roles: ['super_admin'] }), true);
  assert.equal(hasAdminPortalAccess({ roles: ['customer'] }), false);
});
