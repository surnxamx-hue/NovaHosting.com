import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSupabaseS3Endpoint } from './supabase-s3-endpoint';

test('accepts Supabase standard and direct Storage S3 endpoints', () => {
  assert.equal(
    validateSupabaseS3Endpoint('https://project-ref.supabase.co/storage/v1/s3').hostname,
    'project-ref.supabase.co',
  );
  assert.equal(
    validateSupabaseS3Endpoint('https://project-ref.storage.supabase.co/storage/v1/s3').hostname,
    'project-ref.storage.supabase.co',
  );
});

test('rejects non-Supabase providers and R2 even when HTTPS is used', () => {
  assert.throws(() => validateSupabaseS3Endpoint('https://account.r2.cloudflarestorage.com/storage/v1/s3'), /Only Supabase Storage/);
  assert.throws(() => validateSupabaseS3Endpoint('https://s3.amazonaws.com/storage/v1/s3'), /Only Supabase Storage/);
  assert.throws(() => validateSupabaseS3Endpoint('https://storage.example.com/storage/v1/s3'), /Only Supabase Storage/);
});

test('rejects endpoint path and URL authority overrides', () => {
  assert.throws(() => validateSupabaseS3Endpoint('https://project-ref.supabase.co/'), /path must be/);
  assert.throws(() => validateSupabaseS3Endpoint('https://project-ref.supabase.co/storage/v1/s3?x=1'), /query, or fragment/);
  assert.throws(() => validateSupabaseS3Endpoint('https://user:pass@project-ref.supabase.co/storage/v1/s3'), /credentials/);
  assert.throws(() => validateSupabaseS3Endpoint('https://project-ref.supabase.co:8443/storage/v1/s3'), /custom port/);
  assert.throws(() => validateSupabaseS3Endpoint('http://project-ref.supabase.co/storage/v1/s3'), /HTTPS/);
});
