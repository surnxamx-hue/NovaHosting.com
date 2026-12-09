import assert from 'node:assert/strict';
import test from 'node:test';
import { EXPECTED_STAGING_D1_ID, assertStagingD1Binding, verifyStagingWorkerBinding } from './verify-staging-worker-binding.mjs';

test('accepts exact Staging D1 binding', () => {
  assert.equal(assertStagingD1Binding({result:{bindings:[{type:'d1',name:'DB',id:EXPECTED_STAGING_D1_ID}]}}), true);
});
test('rejects Production D1 binding', () => {
  assert.throws(() => assertStagingD1Binding({result:{bindings:[{type:'d1',name:'DB',id:'93135e98-d2c6-4986-9aa1-610ee06243da'}]}}), /does not match the approved Staging D1/);
});
test('fails closed for missing, duplicate, wrong-type, or malformed bindings', () => {
  assert.throws(() => assertStagingD1Binding({result:{bindings:[]}}), /exactly one DB/);
  assert.throws(() => assertStagingD1Binding({result:{bindings:[{type:'d1',name:'DB',id:EXPECTED_STAGING_D1_ID},{type:'d1',name:'DB',id:EXPECTED_STAGING_D1_ID}]}}), /exactly one DB/);
  assert.throws(() => assertStagingD1Binding({result:{bindings:[{type:'r2_bucket',name:'DB',id:EXPECTED_STAGING_D1_ID}]}}), /unexpected type/);
  assert.throws(() => assertStagingD1Binding({result:{}}), /no bindings array/);
});
test('preflight performs GET only', async () => {
  let called;
  const result = await verifyStagingWorkerBinding({
    token:'test-token', accountId:'test-account',
    fetchImpl: async (url, options) => {
      called={url,method:options.method};
      return {ok:true,json:async()=>({success:true,result:{bindings:[{type:'d1',name:'DB',id:EXPECTED_STAGING_D1_ID}]}})};
    },
  });
  assert.equal(called.method,'GET');
  assert.match(called.url,/nova-hosting-stg\/settings$/);
  assert.equal(result.databaseId,EXPECTED_STAGING_D1_ID);
});
