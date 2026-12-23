import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeTenantAccountCode,
  normalizeRelativeStoragePath,
  systemObjectKey,
  tenantFolderPrefix,
  tenantObjectKey,
} from './object-storage';

test('tenantObjectKey confines keys under tenants/{code}/public_html/', () => {
  assert.equal(tenantObjectKey('acct01', 'index.html'), 'tenants/acct01/public_html/index.html');
  assert.equal(tenantObjectKey('acct01', 'css/app.css'), 'tenants/acct01/public_html/css/app.css');
  assert.equal(tenantObjectKey('acct01', ''), 'tenants/acct01/public_html/');
  assert.equal(tenantObjectKey('acct01', '/leading/slash.txt'), 'tenants/acct01/public_html/leading/slash.txt');
});

test('tenantObjectKey rejects traversal, null bytes, and absolute forms', () => {
  assert.throws(() => tenantObjectKey('acct01', '../other/secret.txt'));
  assert.throws(() => tenantObjectKey('acct01', 'a/../../b.txt'));
  assert.throws(() => tenantObjectKey('acct01', 'x\0y.txt'));
  assert.throws(() => tenantObjectKey('acct01', 'C:\\Windows\\system32\\a.txt'));
  assert.throws(() => tenantObjectKey('acct01', '..\\..\\outside.txt'));
});

test('tenantObjectKey rejects unsafe account codes (prefix injection)', () => {
  assert.throws(() => tenantObjectKey('../evil', 'index.html'));
  assert.throws(() => tenantObjectKey('a/b', 'index.html'));
  assert.throws(() => tenantObjectKey('', 'index.html'));
  assert.throws(() => tenantObjectKey('has space', 'index.html'));
  assert.equal(assertSafeTenantAccountCode('Node_01'), 'Node_01');
});

test('systemObjectKey stays under system/ and rejects traversal', () => {
  assert.equal(systemObjectKey('php-bundle.zip'), 'system/php-bundle.zip');
  assert.throws(() => systemObjectKey('../etc/passwd'));
});

test('tenantFolderPrefix always ends with slash', () => {
  assert.equal(tenantFolderPrefix('acct01', 'blog'), 'tenants/acct01/public_html/blog/');
  assert.equal(tenantFolderPrefix('acct01', 'blog/'), 'tenants/acct01/public_html/blog/');
});

test('normalizeRelativeStoragePath strips dots and rejects parent segments', () => {
  assert.equal(normalizeRelativeStoragePath('./a/./b'), 'a/b');
  assert.throws(() => normalizeRelativeStoragePath('a/../b'));
});
