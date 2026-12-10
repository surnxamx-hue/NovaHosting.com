import test from 'node:test';
import assert from 'node:assert/strict';
import { getD1BindingDatabaseId, validateWorkerD1Binding } from './worker-binding';

const STAGING_ID = 'c736292f-95c3-48c9-bcdd-afa891c416f8';
const PRODUCTION_ID = '93135e98-d2c6-4986-9aa1-610ee06243da';

test('reads only the named D1 binding', () => {
  assert.equal(getD1BindingDatabaseId([
    { name: 'DB', type: 'd1', database_id: STAGING_ID },
  ]), STAGING_ID);
});

test('rejects Production D1 attached to the Staging Worker', () => {
  const errors = validateWorkerD1Binding([
    { name: 'DB', type: 'd1', database_id: PRODUCTION_ID },
  ], STAGING_ID);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /does not match/);
});

test('fails closed when DB binding is missing or has the wrong type', () => {
  assert.equal(validateWorkerD1Binding([], STAGING_ID).length, 1);
  assert.equal(validateWorkerD1Binding([
    { name: 'DB', type: 'kv_namespace', namespace_id: 'abc' },
  ], STAGING_ID).length, 1);
});

test('rejects any additional D1 binding, including one pointing to Production', () => {
  assert.equal(validateWorkerD1Binding([
    { name: 'OTHER_DB', type: 'd1', database_id: PRODUCTION_ID },
    { name: 'DB', type: 'd1', database_id: STAGING_ID },
  ], STAGING_ID).length, 1);
});

test('fails closed when duplicate DB bindings are returned', () => {
  assert.equal(validateWorkerD1Binding([
    { name: 'DB', type: 'd1', database_id: STAGING_ID },
    { name: 'DB', type: 'd1', database_id: PRODUCTION_ID },
  ], STAGING_ID).length, 1);
});

test('fails closed when a malformed duplicate DB entry has no type', () => {
  assert.equal(validateWorkerD1Binding([
    { name: 'DB', type: 'd1', database_id: STAGING_ID },
    { name: 'DB', database_id: PRODUCTION_ID },
  ], STAGING_ID).length, 1);
});

test('fails closed when a malformed duplicate DB entry has the wrong type', () => {
  assert.equal(validateWorkerD1Binding([
    { name: 'DB', type: 'd1', database_id: STAGING_ID },
    { name: 'DB', type: 'kv_namespace', namespace_id: 'production-resource' },
  ], STAGING_ID).length, 1);
});
