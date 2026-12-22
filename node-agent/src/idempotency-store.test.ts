import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FileIdempotencyStore } from './idempotency-store';

test('persists command reservation and never silently replays an interrupted started command', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nova-ledger-'));
  try {
    const first = new FileIdempotencyStore(dir);
    assert.deepEqual(await first.reserve('ledger-key-0001', 'fingerprint-a'), { kind: 'new' });
    const restarted = new FileIdempotencyStore(dir);
    const duplicate = await restarted.reserve('ledger-key-0001', 'fingerprint-a');
    assert.equal(duplicate.kind, 'duplicate');
    if (duplicate.kind === 'duplicate') assert.equal(duplicate.entry.state, 'started');
    assert.deepEqual(await restarted.reserve('ledger-key-0001', 'fingerprint-b'), { kind: 'conflict' });
    await restarted.finish('ledger-key-0001', 'fingerprint-a', 'completed');
    const final = await first.reserve('ledger-key-0001', 'fingerprint-a');
    assert.equal(final.kind, 'duplicate');
    if (final.kind === 'duplicate') assert.equal(final.entry.state, 'completed');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
