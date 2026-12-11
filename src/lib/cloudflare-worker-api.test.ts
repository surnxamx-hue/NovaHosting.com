import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkerVersionUrl,
  cloudflareRequestSucceeded,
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

test('fails closed when API success is false or the expected bindings field is absent', () => {
  assert.equal(cloudflareRequestSucceeded({ success: false, result: null }), false);
  assert.equal(getWorkerVersionBindings({ success: true, result: { resources: { bindings: [] } } }), undefined);
  assert.equal(getWorkerVersionBindings({ success: true, result: null }), undefined);
});
