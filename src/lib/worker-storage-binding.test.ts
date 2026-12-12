import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWorkerStorageBindings } from './worker-storage-binding';

const expected = {
  endpoint: 'https://yplqkaoyrontgfqbkhud.storage.supabase.co/storage/v1/s3',
  region: 'ap-northeast-1',
  bucket: 'nova-hosting-files-stg',
};

function validBindings() {
  return [
    { name: 'SUPABASE_S3_ENDPOINT', type: 'plain_text', text: expected.endpoint },
    { name: 'SUPABASE_S3_REGION', type: 'plain_text', text: expected.region },
    { name: 'SUPABASE_S3_BUCKET', type: 'plain_text', text: expected.bucket },
  ];
}

test('accepts the exact Staging Supabase endpoint, region, and bucket on a Worker Version', () => {
  assert.deepEqual(validateWorkerStorageBindings(validBindings(), expected), []);
});

test('rejects an old Supabase project endpoint', () => {
  const bindings = validBindings();
  bindings[0] = { name: 'SUPABASE_S3_ENDPOINT', type: 'plain_text', text: 'https://ekybszkrnywlzljkwzdi.storage.supabase.co/storage/v1/s3' };
  assert.ok(validateWorkerStorageBindings(bindings, expected).some((error) => /ENDPOINT/.test(error)));
});

test('rejects Production bucket and wrong region', () => {
  const bindings = validBindings();
  bindings[1] = { name: 'SUPABASE_S3_REGION', type: 'plain_text', text: 'us-east-1' };
  bindings[2] = { name: 'SUPABASE_S3_BUCKET', type: 'plain_text', text: 'nova-hosting-files' };
  const errors = validateWorkerStorageBindings(bindings, expected);
  assert.ok(errors.some((error) => /REGION/.test(error)));
  assert.ok(errors.some((error) => /BUCKET/.test(error)));
});

test('fails closed when a required binding is missing, duplicated, or not plain text', () => {
  const missing = validBindings().slice(1);
  assert.ok(validateWorkerStorageBindings(missing, expected).some((error) => /ENDPOINT/.test(error)));

  const duplicate = [...validBindings(), validBindings()[0]];
  assert.ok(validateWorkerStorageBindings(duplicate, expected).some((error) => /ENDPOINT/.test(error)));

  const wrongType = validBindings();
  wrongType[0] = { name: 'SUPABASE_S3_ENDPOINT', type: 'secret_text', text: expected.endpoint };
  assert.ok(validateWorkerStorageBindings(wrongType, expected).some((error) => /ENDPOINT/.test(error)));
});
