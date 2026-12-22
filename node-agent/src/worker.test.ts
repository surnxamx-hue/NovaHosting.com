import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NodeAgentWorker } from './worker';
import type { DockerAdapter } from './docker-engine';
import type { RuntimeCommand } from './protocol';

const command: RuntimeCommand = {
  commandId: 9, runtimeId: 4, nodeId: 2, action: 'start', idempotencyKey: 'test-key-00000001',
  payload: {
    runtimeId: 4, runtimeKey: 'runtime_key_0001', websiteId: 8, accountId: 3, nodeId: 2,
    domain: 'example.test', documentRoot: '/home/NV-123/public_html/site',
    phpVersion: '8.2', image: 'ghcr.io/novahost/php-apache:8.2',
    storagePrefix: 'tenants/NV-123/websites/8/public_html/',
    resources: { cpuMillicores: 500, memoryMb: 512, diskMb: 2048, maxProcesses: 64 },
  },
};

test('executes a command once and acknowledges duplicate delivery without repeating Docker side effects', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nova-agent-'));
  let effects = 0; const reports: string[] = [];
  const docker: DockerAdapter = { execute: async () => { effects++; } };
  const worker = new NodeAgentWorker({
    controlPlaneUrl: 'https://control.example.test', nodeCode: 'NODE-1', nodeId: 2,
    nodeToken: 'test-token', dataDir: dir, runtimeRoot: path.join(dir, 'websites'), runtimeRoot: path.join(dir, 'websites'),
  }, {
    docker,
    fetchImpl: (async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (String(_url).endsWith('/poll')) return new Response(JSON.stringify({ commands: [command] }), { status: 200 });
      reports.push(body.status); return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch,
  });
  try {
    await worker.pollOnce(); await worker.pollOnce();
    assert.equal(effects, 1);
    assert.deepEqual(reports, ['running', 'completed', 'completed']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('fails closed when a provision command has no Supabase storage preparer', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nova-agent-'));
  const provision = { ...command, action: 'provision' as const, idempotencyKey: 'provision-key-0001' };
  const reports: string[] = [];
  const worker = new NodeAgentWorker({
    controlPlaneUrl: 'https://control.example.test', nodeCode: 'NODE-1', nodeId: 2,
    nodeToken: 'test-token', dataDir: dir, runtimeRoot: path.join(dir, 'websites'),
  }, {
    docker: { execute: async () => { throw new Error('must not execute'); } },
    fetchImpl: (async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (String(_url).endsWith('/poll')) return new Response(JSON.stringify({ commands: [provision] }), { status: 200 });
      reports.push(body.status); return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch,
  });
  try {
    await worker.pollOnce();
    assert.deepEqual(reports, ['running', 'failed']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('rejects non-HTTPS Control Plane URLs', () => {
  assert.throws(() => new NodeAgentWorker({
    controlPlaneUrl: 'http://control.example.test', nodeCode: 'NODE-1', nodeId: 2,
    nodeToken: 'test-token', dataDir: '/tmp/nova-agent', runtimeRoot: '/tmp/nova-agent/websites',
  }, { docker: { execute: async () => undefined } }));
});
