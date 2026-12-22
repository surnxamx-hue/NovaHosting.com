import test from 'node:test';
import assert from 'node:assert/strict';
import { signRequest, validateCommand, verifyRequestSignature } from './protocol';

const valid = {
  commandId: 1, runtimeId: 2, nodeId: 3, action: 'provision',
  idempotencyKey: 'protocol-test-0001',
  payload: {
    runtimeId: 2, runtimeKey: 'runtime_key_0001', websiteId: 4, accountId: 5, nodeId: 3,
    domain: 'example.test', documentRoot: '/home/nv_1/public_html/site',
    phpVersion: '8.3', image: 'ghcr.io/novahost/php-apache:8.3',
    storagePrefix: 'tenants/NV-123/websites/4/public_html/',
    resources: { cpuMillicores: 500, memoryMb: 512, diskMb: 2048, maxProcesses: 64 },
  },
};

test('validates an allowlisted command and rejects wrong node, image and traversal prefix', () => {
  assert.equal(validateCommand(valid, 3).action, 'provision');
  assert.throws(() => validateCommand(valid, 99), /another node/);
  assert.throws(() => validateCommand({ ...valid, payload: { ...valid.payload, image: 'evil/image:latest' } }, 3), /allowlist/);
  assert.throws(() => validateCommand({ ...valid, payload: { ...valid.payload, storagePrefix: 'tenants/../secret/' } }, 3), /storage prefix/);
});

test('signRequest matches the Control Plane HMAC format and rejects tampering', () => {
  const body = JSON.stringify({ nodeCode: 'NODE-1', limit: 5 });
  const headers = signRequest('test-token', body, 1_800_000_000_000, 'nonce-123');
  assert.equal(verifyRequestSignature('test-token', body, 1_800_000_000_000, 'nonce-123', headers['x-nova-signature'], 1_800_000_000_000), true);
  assert.equal(verifyRequestSignature('test-token', body + ' ', 1_800_000_000_000, 'nonce-123', headers['x-nova-signature'], 1_800_000_000_000), false);
});
