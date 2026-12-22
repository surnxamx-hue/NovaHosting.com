import assert from 'node:assert/strict';
import test from 'node:test';
import {
  runtimeStatusForCompletedAction,
  safeRuntimeCommandError,
  validateRuntimeCommandEnvelope,
  validateRuntimeCommandResult,
} from './runtime-command-protocol';

const valid = {
  commandId: 9,
  runtimeId: 4,
  nodeId: 2,
  action: 'provision',
  idempotencyKey: 'runtime-4-provision-0001',
  payload: { phpVersion: '8.3', image: 'ghcr.io/novahost/php-apache:8.3' },
};

test('validates and normalizes a runtime command envelope', () => {
  assert.deepEqual(validateRuntimeCommandEnvelope(valid), valid);
});

test('rejects unsafe command envelopes and oversized payloads', () => {
  assert.throws(() => validateRuntimeCommandEnvelope({ ...valid, action: 'exec' }), /Unsupported/);
  assert.throws(() => validateRuntimeCommandEnvelope({ ...valid, commandId: 0 }), /identifiers/);
  assert.throws(() => validateRuntimeCommandEnvelope({ ...valid, idempotencyKey: 'short' }), /idempotency/);
  assert.throws(() => validateRuntimeCommandEnvelope({ ...valid, payload: 'rm -rf /' }), /payload must be an object/);
  assert.throws(() => validateRuntimeCommandEnvelope({ ...valid, payload: { data: 'x'.repeat(33_000) } }), /32 KB/);
});

test('validates node command result status and detail length', () => {
  assert.deepEqual(validateRuntimeCommandResult({ commandId: 9, status: 'completed' }), {
    commandId: 9,
    status: 'completed',
  });
  assert.throws(() => validateRuntimeCommandResult({ commandId: 9, status: 'success' }), /status/);
  assert.throws(() => validateRuntimeCommandResult({ commandId: 9, status: 'failed', detail: 'x'.repeat(1001) }), /1000/);
});

test('maps completed actions to lifecycle states', () => {
  assert.equal(runtimeStatusForCompletedAction('provision'), 'running');
  assert.equal(runtimeStatusForCompletedAction('stop'), 'stopped');
  assert.equal(runtimeStatusForCompletedAction('suspend'), 'suspended');
  assert.equal(runtimeStatusForCompletedAction('delete'), 'deleted');
});

test('sanitizes command error detail before persistence', () => {
  assert.equal(safeRuntimeCommandError(' container\nfailed  safely '), 'container failed safely');
  assert.equal(safeRuntimeCommandError(undefined), null);
});
