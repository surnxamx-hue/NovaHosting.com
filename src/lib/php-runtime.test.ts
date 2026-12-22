import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertRuntimeTransition,
  assertSupabaseStorageConfigured,
  canTransitionRuntime,
  runtimeDatabaseName,
  runtimeStoragePrefix,
  validateRuntimeSpec,
  type PhpRuntimeSpec,
} from './php-runtime';

const validSpec: PhpRuntimeSpec = {
  websiteId: 17,
  accountId: 4,
  accountCode: 'nova-user-4',
  nodeId: 2,
  domain: 'example.test',
  phpVersion: '8.3',
  documentRoot: 'public_html',
  resources: { cpuMillicores: 500, memoryMb: 512, diskMb: 2048, maxProcesses: 64 },
};

test('validates a per-website PHP runtime spec', () => {
  assert.equal(validateRuntimeSpec(validSpec), validSpec);
});

test('rejects unsupported PHP versions and unsafe document roots', () => {
  assert.throws(() => validateRuntimeSpec({ ...validSpec, phpVersion: '8.4' as '8.3' }), /Unsupported PHP/);
  assert.throws(() => validateRuntimeSpec({ ...validSpec, documentRoot: '../private' }), /inside public_html/);
  assert.throws(() => validateRuntimeSpec({ ...validSpec, documentRoot: 'public_html/../../etc' }), /inside public_html/);
  assert.throws(() => validateRuntimeSpec({ ...validSpec, documentRoot: 'public_html//assets' }), /inside public_html/);
});

test('rejects invalid domains and out-of-range resources', () => {
  assert.throws(() => validateRuntimeSpec({ ...validSpec, domain: 'bad domain' }), /domain/);
  assert.throws(() => validateRuntimeSpec({ ...validSpec, resources: { ...validSpec.resources, memoryMb: 64 } }), /Memory limit/);
});

test('generates tenant and website-scoped storage and database names', () => {
  assert.equal(runtimeStoragePrefix('nova-user-4', 17), 'tenants/nova-user-4/websites/17/public_html/');
  assert.equal(runtimeDatabaseName('nova-user-4', 17), 'nv_nova_user_4_17');
  assert.throws(() => runtimeStoragePrefix('../escape', 17), /account code/);
});

test('enforces explicit runtime lifecycle transitions', () => {
  assert.equal(canTransitionRuntime('queued', 'provisioning'), true);
  assert.equal(canTransitionRuntime('running', 'deleted'), false);
  assert.throws(() => assertRuntimeTransition('running', 'deleted'), /Invalid runtime state transition/);
});

test('requires valid Supabase S3 configuration and rejects all other providers', () => {
  assert.throws(() => assertSupabaseStorageConfigured({}), /Missing Supabase S3 setting/);
  const credentials = {
    region: 'ap-northeast-1',
    bucket: 'nova-hosting-files',
    accessKeyId: 'key',
    secretAccessKey: 'secret',
  };
  assert.throws(() => assertSupabaseStorageConfigured({
    ...credentials,
    endpoint: 'https://account.r2.cloudflarestorage.com/storage/v1/s3',
  }), /Only Supabase Storage/);
  assert.throws(() => assertSupabaseStorageConfigured({
    ...credentials,
    endpoint: 'https://s3.amazonaws.com/storage/v1/s3',
  }), /Only Supabase Storage/);
  assert.doesNotThrow(() => assertSupabaseStorageConfigured({
    ...credentials,
    endpoint: 'https://project-ref.storage.supabase.co/storage/v1/s3',
  }));
  assert.doesNotThrow(() => assertSupabaseStorageConfigured({
    ...credentials,
    endpoint: 'https://project-ref.supabase.co/storage/v1/s3',
  }));
});
