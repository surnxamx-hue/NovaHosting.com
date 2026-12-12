import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWorkerSafetyFlags } from './worker-storage-binding';

const names = ['PAYMENTS_ENABLED', 'DNS_PROVISIONING_ENABLED', 'HOSTING_PROVISIONING_ENABLED', 'NODE_AGENT_ENABLED'];
const safe = () => names.map(name => ({ name, type: 'plain_text', text: 'false' }));

test('accepts all three safety flags set to false on the uploaded Worker Version', () => {
  assert.deepEqual(validateWorkerSafetyFlags(safe()), []);
});

test('rejects each safety flag when true', () => {
  for (const name of names) {
    const bindings = safe();
    bindings.find(binding => binding.name === name)!.text = 'true';
    assert.ok(validateWorkerSafetyFlags(bindings).some(error => error.includes(name)));
  }
});

test('rejects missing, duplicate, non-plain-text, and unexpected-value safety flags', () => {
  assert.ok(validateWorkerSafetyFlags(safe().slice(1)).some(error => error.includes('PAYMENTS_ENABLED')));
  assert.ok(validateWorkerSafetyFlags([...safe(), safe()[0]]).some(error => error.includes('PAYMENTS_ENABLED')));
  const unexpectedValue = safe();
  unexpectedValue[1]!.text = 'off';
  assert.ok(validateWorkerSafetyFlags(unexpectedValue).some(error => error.includes('DNS_PROVISIONING_ENABLED')));
  const wrongType = safe();
  (wrongType[0] as any).type = 'secret_text';
  assert.ok(validateWorkerSafetyFlags(wrongType).some(error => error.includes('PAYMENTS_ENABLED')));
});
