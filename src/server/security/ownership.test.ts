import test from 'node:test';
import assert from 'node:assert/strict';
import { decideAccountOwnership } from './ownership';

test('owner can access own hosting account', () => {
  assert.deepEqual(
    decideAccountOwnership({
      accountExists: true,
      accountUserId: 4,
      sessionUserId: 4,
      isAdmin: false,
    }),
    { allowed: true, reason: 'owner' }
  );
});

test('non-owner customer is denied (IDOR)', () => {
  assert.deepEqual(
    decideAccountOwnership({
      accountExists: true,
      accountUserId: 4,
      sessionUserId: 99,
      isAdmin: false,
    }),
    { allowed: false, reason: 'not_owner' }
  );
});

test('missing account is not_found', () => {
  assert.deepEqual(
    decideAccountOwnership({
      accountExists: false,
      accountUserId: null,
      sessionUserId: 4,
      isAdmin: false,
    }),
    { allowed: false, reason: 'not_found' }
  );
});

test('admin may access another user account', () => {
  assert.deepEqual(
    decideAccountOwnership({
      accountExists: true,
      accountUserId: 4,
      sessionUserId: 1,
      isAdmin: true,
    }),
    { allowed: true, reason: 'admin' }
  );
});
