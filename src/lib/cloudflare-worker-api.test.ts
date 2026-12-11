import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScriptSettingsUrl,
  buildWorkerVersionUrl,
  cloudflareRequestSucceeded,
  getScriptSettingsBindings,
  getWorkerVersionBindings,
} from './cloudflare-worker-api';

const ACCOUNT = '1234567890abcdef1234567890abcdef';
const WORKER = 'nova-hosting-stg';
const VERSION = '18f97339-c287-4872-9bdd-e2135c07ec12';
const STAGING_ID = 'c736292f-95c3-48c9-bcdd-afa891c416f8';

test('uploaded-version verification calls the GA Workers Version API URL', () => {
  assert.equal(
    buildWorkerVersionUrl(ACCOUNT, WORKER, VERSION),
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/workers/${WORKER}/versions/${VERSION}`,
  );
});

test('active Worker verification calls the Script Settings API URL', () => {
  assert.equal(
    buildScriptSettingsUrl(ACCOUNT, WORKER),
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${WORKER}/settings`,
  );
});

test('reads D1 binding from the documented Workers Version API result.bindings response', () => {
  const response = {
    success: true,
    errors: [],
    messages: [],
    result: {
      id: VERSION,
      number: 4,
      bindings: [{ name: 'DB', type: 'd1', database_id: STAGING_ID }],
    },
  };
  assert.equal(cloudflareRequestSucceeded(response), true);
  assert.deepEqual(getWorkerVersionBindings(response), [
    { name: 'DB', type: 'd1', database_id: STAGING_ID },
  ]);
});

test('reads D1 binding from the documented Script Settings API result.bindings response', () => {
  const response = {
    success: true,
    errors: [],
    messages: [],
    result: {
      bindings: [{ name: 'DB', type: 'd1', database_id: STAGING_ID }],
      usage_model: 'standard',
    },
  };
  assert.equal(cloudflareRequestSucceeded(response), true);
  assert.deepEqual(getScriptSettingsBindings(response), [
    { name: 'DB', type: 'd1', database_id: STAGING_ID },
  ]);
});

test('fails closed when the expected API response does not contain result.bindings', () => {
  assert.equal(getWorkerVersionBindings({ success: true, result: { resources: { bindings: [] } } }), undefined);
  assert.equal(getScriptSettingsBindings({ success: true, result: null }), undefined);
  assert.equal(cloudflareRequestSucceeded({ success: false, result: null }), false);
});
