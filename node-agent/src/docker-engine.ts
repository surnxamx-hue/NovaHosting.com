import http from 'node:http';
import path from 'node:path';
import type { RuntimeCommand, RuntimePayload } from './protocol';

export interface DockerAdapter {
  execute(command: RuntimeCommand, preparedHostPath?: string): Promise<void>;
}
type DockerRequest = { method: string; path: string; body?: unknown };

export class DockerEngineClient {
  constructor(private readonly socketPath = '/var/run/docker.sock', private readonly apiVersion = 'v1.45') {}
  request<T = unknown>({ method, path: route, body }: DockerRequest): Promise<T> {
    const bodyText = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = http.request({
        socketPath: this.socketPath, path: `/${this.apiVersion}${route}`, method,
        headers: bodyText ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(bodyText) } : {},
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode ?? 500) < 200 || (res.statusCode ?? 500) >= 300) {
            if (method === 'GET' && res.statusCode === 404) return reject(Object.assign(new Error('NOT_FOUND'), { statusCode: 404 }));
            return reject(new Error(`Docker Engine request failed (${res.statusCode}).`));
          }
          if (!raw) return resolve(undefined as T);
          try { resolve(JSON.parse(raw) as T); } catch { reject(new Error('Docker Engine returned invalid JSON.')); }
        });
      });
      req.setTimeout(30_000, () => req.destroy(new Error('Docker Engine request timed out.')));
      req.on('error', reject);
      if (bodyText) req.write(bodyText);
      req.end();
    });
  }
}

const IMAGE_BY_VERSION = {
  '8.2': 'ghcr.io/novahost/php-apache:8.2',
  '8.3': 'ghcr.io/novahost/php-apache:8.3',
} as const;
const containerName = (id: number) => `nova-runtime-${id}`;

export class DockerEngineAdapter implements DockerAdapter {
  constructor(private readonly docker: DockerEngineClient, private readonly runtimeRoot: string) {}

  async execute(command: RuntimeCommand, preparedHostPath?: string): Promise<void> {
    const p = command.payload;
    switch (command.action) {
      case 'provision':
        if (!preparedHostPath) throw new Error('Storage sync adapter is not configured; provision is fail-closed.');
        await this.provision(command, p, preparedHostPath);
        return;
      case 'start':
      case 'resume':
        await this.start(p); return;
      case 'stop':
      case 'suspend':
        await this.stop(p); return;
      case 'restart':
        await this.restart(p); return;
      case 'delete':
        await this.remove(p); return;
    }
  }

  private async getOwnedContainer(payload: RuntimePayload): Promise<{ Id: string } | null> {
    try {
      const found = await this.docker.request<{ Id: string; Config?: { Image?: string; Labels?: Record<string, string> } }>({
        method: 'GET', path: `/containers/${encodeURIComponent(containerName(payload.runtimeId))}/json`,
      });
      const labels = found.Config?.Labels;
      if (labels?.['com.nova.runtime-id'] !== String(payload.runtimeId) ||
          labels?.['com.nova.website-id'] !== String(payload.websiteId) ||
          found.Config?.Image !== IMAGE_BY_VERSION[payload.phpVersion]) {
        throw new Error('Docker container ownership or image identity mismatch.');
      }
      return found;
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 404) return null;
      throw error;
    }
  }
  private async provision(command: RuntimeCommand, p: RuntimePayload, hostPath: string) {
    if (p.image !== IMAGE_BY_VERSION[p.phpVersion]) throw new Error('Image allowlist mismatch.');
    const base = path.resolve(this.runtimeRoot);
    const volume = path.resolve(hostPath);
    if (!volume.startsWith(base + path.sep)) throw new Error('Prepared website path escapes runtime root.');
    const existing = await this.getOwnedContainer(p);
    if (existing) { await this.start(p); return; }
    const created = await this.docker.request<{ Id: string }>({
      method: 'POST', path: '/containers/create?name=' + encodeURIComponent(containerName(p.runtimeId)),
      body: {
        Image: p.image,
        Labels: {
          'com.nova.managed-by': 'nova-node-agent',
          'com.nova.runtime-id': String(p.runtimeId),
          'com.nova.website-id': String(p.websiteId),
          'com.nova.command-key': command.idempotencyKey,
        },
        ExposedPorts: { '80/tcp': {} },
        HostConfig: {
          Binds: [`${volume}:/var/www/html:rw`],
          Memory: p.resources.memoryMb * 1024 * 1024,
          NanoCpus: p.resources.cpuMillicores * 1_000_000,
          PidsLimit: p.resources.maxProcesses,
          NetworkMode: 'none',
          ReadonlyRootfs: false,
          CapDrop: ['ALL'],
          SecurityOpt: ['no-new-privileges:true'],
          RestartPolicy: { Name: 'unless-stopped' },
        },
      },
    });
    await this.docker.request({ method: 'POST', path: `/containers/${created.Id}/start` });
  }
  private async start(p: RuntimePayload) {
    const c = await this.getOwnedContainer(p); if (!c) throw new Error('Runtime container does not exist.');
    try { await this.docker.request({ method: 'POST', path: `/containers/${c.Id}/start` }); }
    catch (e) { if (!String(e).includes('304')) throw e; }
  }
  private async stop(p: RuntimePayload) {
    const c = await this.getOwnedContainer(p); if (!c) return;
    try { await this.docker.request({ method: 'POST', path: `/containers/${c.Id}/stop?t=10` }); }
    catch (e) { if (!String(e).includes('304')) throw e; }
  }
  private async restart(p: RuntimePayload) {
    const c = await this.getOwnedContainer(p); if (!c) throw new Error('Runtime container does not exist.');
    await this.docker.request({ method: 'POST', path: `/containers/${c.Id}/restart?t=10` });
  }
  private async remove(p: RuntimePayload) {
    const c = await this.getOwnedContainer(p); if (!c) return;
    await this.docker.request({ method: 'DELETE', path: `/containers/${c.Id}?force=true&v=true` });
  }
}
