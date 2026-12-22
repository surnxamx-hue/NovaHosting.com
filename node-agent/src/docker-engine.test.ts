import test from 'node:test';
import assert from 'node:assert/strict';
import { DockerEngineAdapter, type DockerEngineClient } from './docker-engine';
import type { RuntimeCommand } from './protocol';

const command: RuntimeCommand = {
  commandId: 11, runtimeId: 4, nodeId: 2, action: 'provision', idempotencyKey: 'mock-command-0001',
  payload: {
    runtimeId: 4, runtimeKey: 'runtime_key_0001', websiteId: 8, accountId: 3, nodeId: 2,
    domain: 'example.test', documentRoot: '/home/nv_1/public_html/site',
    phpVersion: '8.2', image: 'ghcr.io/novahost/php-apache:8.2',
    storagePrefix: 'tenants/NV-123/websites/8/public_html/',
    resources: { cpuMillicores: 500, memoryMb: 512, diskMb: 2048, maxProcesses: 64 },
  },
};

test('Docker adapter uses fixed Engine API requests and hardened container limits', async () => {
  const calls: Array<{ method: string; path: string; body?: any }> = [];
  const fake = {
    request: async (req: { method: string; path: string; body?: unknown }) => {
      calls.push(req);
      if (req.method === 'GET') throw Object.assign(new Error('NOT_FOUND'), { statusCode: 404 });
      if (req.path.startsWith('/containers/create')) return { Id: 'container-id' };
      return {};
    },
  } as unknown as DockerEngineClient;
  const adapter = new DockerEngineAdapter(fake, '/srv/nova-runtime');
  await adapter.execute(command, '/srv/nova-runtime/4');
  const create = calls.find((call) => call.path.startsWith('/containers/create'));
  assert.ok(create);
  assert.equal(create.method, 'POST');
  const body = create.body as any;
  assert.equal(body.HostConfig.NetworkMode, 'none');
  assert.equal(body.HostConfig.PidsLimit, 64);
  assert.equal(body.HostConfig.Memory, 512 * 1024 * 1024);
  assert.equal(body.HostConfig.NanoCpus, 500_000_000);
  assert.deepEqual(body.HostConfig.CapDrop, ['ALL']);
  assert.deepEqual(body.HostConfig.SecurityOpt, ['no-new-privileges:true']);
  assert.equal(body.HostConfig.Binds[0], '/srv/nova-runtime/4:/var/www/html:rw');
  assert.equal(calls.at(-1)?.path, '/containers/container-id/start');
});

test('Docker adapter rejects a host path outside the configured runtime root', async () => {
  const fake = { request: async () => { throw new Error('Docker must not be called'); } } as unknown as DockerEngineClient;
  const adapter = new DockerEngineAdapter(fake, '/srv/nova-runtime');
  await assert.rejects(adapter.execute(command, '/etc'));
});

test('Docker adapter maps suspend to a fixed stop endpoint and delete is idempotent', async () => {
  const calls: string[] = [];
  const fake = {
    request: async (req: { method: string; path: string }) => {
      calls.push(req.path);
      if (req.method === 'GET') return { Id: 'container-id', Config: { Image: 'ghcr.io/novahost/php-apache:8.2', Labels: { 'com.nova.runtime-id': '4', 'com.nova.website-id': '8' } } };
      return {};
    },
  } as unknown as DockerEngineClient;
  const adapter = new DockerEngineAdapter(fake, '/srv/nova-runtime');
  await adapter.execute({ ...command, action: 'suspend' });
  await adapter.execute({ ...command, action: 'delete' });
  assert.ok(calls.some((p) => p.includes('/stop?t=10')));
  assert.ok(calls.some((p) => p.includes('?force=true&v=true')));
});
