import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createOptionalSupabaseStorageBinding,
  createS3ObjectBucketBinding,
  createSupabaseStorageBinding,
} from './s3-object-storage';

test('S3 object binding maps metadata and supports missing objects', async () => {
  const calls: Array<{ operation: string; input: unknown }> = [];
  const binding = createS3ObjectBucketBinding('tenant-files', {
    async putObject(input) {
      calls.push({ operation: 'put', input });
    },
    async getObject(input) {
      calls.push({ operation: 'get', input });
      return input.Key === 'missing'
        ? null
        : {
          body: new TextEncoder().encode('hello'),
          contentLength: 5,
          lastModified: new Date('2026-01-01T00:00:00.000Z'),
          metadata: { permissions: '640' },
          contentType: 'text/plain',
        };
    },
    async headObject(input) {
      calls.push({ operation: 'head', input });
      return {
        contentLength: 5,
        lastModified: new Date('2026-01-01T00:00:00.000Z'),
        metadata: { permissions: '640' },
      };
    },
    async listObjects(input) {
      calls.push({ operation: 'list', input });
      return {
        objects: [{ key: 'tenants/a/index.html', size: 5, lastModified: new Date('2026-01-01T00:00:00.000Z') }],
        prefixes: ['tenants/a/assets/'],
        truncated: false,
      };
    },
    async deleteObjects(input) {
      calls.push({ operation: 'delete', input });
    },
  });

  await binding.put('tenants/a/index.html', 'hello', {
    httpMetadata: { contentType: 'text/plain' },
    customMetadata: { permissions: '640' },
  });
  const object = await binding.get('tenants/a/index.html');
  assert.equal(await object?.text(), 'hello');
  assert.deepEqual(object?.customMetadata, { permissions: '640' });
  assert.equal(object?.httpMetadata?.contentType, 'text/plain');
  assert.equal(await binding.get('missing'), null);
  const listing = await binding.list({
    prefix: 'tenants/a/',
    delimiter: '/',
    include: ['customMetadata'],
  });
  assert.deepEqual(listing.delimitedPrefixes, ['tenants/a/assets/']);
  assert.deepEqual(listing.objects[0].customMetadata, { permissions: '640' });
  await binding.delete(['tenants/a/index.html']);
  assert.equal(calls.length, 6);
  assert.deepEqual(calls.map(({ operation }) => operation), ['put', 'get', 'get', 'list', 'head', 'delete']);
});

test('Supabase S3 configuration requires credentials and an HTTPS endpoint', () => {
  assert.throws(() => createSupabaseStorageBinding({}), /SUPABASE_S3_ENDPOINT/);
  assert.throws(() => createSupabaseStorageBinding({
    endpoint: 'http://localhost:9000',
    region: 'us-east-1',
    bucket: 'tenant-files',
    accessKeyId: 'key',
    secretAccessKey: 'secret',
  }), /must use HTTPS/);
});

test('optional Supabase storage is disabled only when both S3 credentials are absent', () => {
  assert.equal(createOptionalSupabaseStorageBinding({
    endpoint: 'https://project.storage.supabase.co/storage/v1/s3',
    region: 'ap-northeast-1',
    bucket: 'tenant-files',
  }), null);
  assert.throws(() => createOptionalSupabaseStorageBinding({
    accessKeyId: 'key',
  }), /Both Supabase S3 access key and secret key must be configured/);
});
