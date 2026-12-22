import { createHash } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { FileIdempotencyStore } from './idempotency-store';
import { signRequest, validateCommand, type RuntimeCommand } from './protocol';
import type { DockerAdapter } from './docker-engine';

export interface StoragePreparer {
  prepare(payload: RuntimeCommand['payload']): Promise<string>;
}
export type AgentConfig = {
  controlPlaneUrl: string; nodeCode: string; nodeId: number; nodeToken: string;
  dataDir: string; pollIntervalMs?: number; pollLimit?: number;
};
export type AgentDependencies = {
  docker: DockerAdapter;
  storage?: StoragePreparer;
  fetchImpl?: typeof fetch;
  onError?: (message: string) => void;
};

export class NodeAgentWorker {
  private stopped = false;
  private readonly store: FileIdempotencyStore;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly config: AgentConfig, private readonly deps: AgentDependencies) {
    this.store = new FileIdempotencyStore(path.join(config.dataDir, 'idempotency'));
    this.fetchImpl = deps.fetchImpl ?? fetch;
    if (!/^https:\/\//i.test(config.controlPlaneUrl)) throw new Error('Control Plane URL must use HTTPS.');
    if (!config.nodeCode || !config.nodeToken || !Number.isSafeInteger(config.nodeId) || config.nodeId <= 0) {
      throw new Error('Node Agent identity configuration is incomplete.');
    }
  }

  stop() { this.stopped = true; }

  private async post(route: string, body: Record<string, unknown>) {
    const bodyJson = JSON.stringify(body);
    const headers = signRequest(this.config.nodeToken, bodyJson);
    const response = await this.fetchImpl(new URL(route, this.config.controlPlaneUrl), {
      method: 'POST', headers, body: bodyJson, signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Control Plane request failed (${response.status}).`);
    return response.json() as Promise<Record<string, unknown>>;
  }

  async pollOnce(): Promise<number> {
    const result = await this.post('/api/agent/runtime-commands/poll', {
      nodeCode: this.config.nodeCode, limit: this.config.pollLimit ?? 5,
    });
    if (!Array.isArray(result.commands)) throw new Error('Control Plane poll response is malformed.');
    for (const raw of result.commands) {
      let command: RuntimeCommand;
      try { command = validateCommand(raw, this.config.nodeId); }
      catch { this.deps.onError?.('Rejected malformed runtime command.'); continue; }
      await this.execute(command);
    }
    return result.commands.length;
  }

  private async execute(command: RuntimeCommand): Promise<void> {
    const fingerprint = createHash('sha256').update(JSON.stringify({
      commandId: command.commandId, runtimeId: command.runtimeId, nodeId: command.nodeId,
      action: command.action, payload: command.payload,
    })).digest('hex');
    const reservation = await this.store.reserve(command.idempotencyKey, fingerprint);
    if (reservation.kind === 'conflict') {
      await this.report(command.commandId, 'failed');
      this.deps.onError?.('Idempotency key conflict; command rejected.');
      return;
    }
    if (reservation.kind === 'duplicate') {
      if (reservation.entry.state === 'completed') { await this.report(command.commandId, 'completed'); return; }
      if (reservation.entry.state === 'failed') { await this.report(command.commandId, 'failed'); return; }
      // 'started' means a previous process may have died after a side effect. Never replay blindly.
      this.deps.onError?.('Command is in uncertain started state; manual reconciliation required.');
      return;
    }

    try {
      await this.report(command.commandId, 'running');
      let preparedPath: string | undefined;
      if (command.action === 'provision') {
        if (!this.deps.storage) throw new Error('Supabase S3 sync adapter is not configured.');
        preparedPath = await this.deps.storage.prepare(command.payload);
        const root = await realpath(path.resolve(this.config.dataDir, 'websites')).catch(async () => {
          const dir = path.resolve(this.config.dataDir, 'websites'); await mkdir(dir, { recursive: true, mode: 0o700 }); return realpath(dir);
        });
        const resolved = await realpath(preparedPath);
        if (!resolved.startsWith(root + path.sep)) throw new Error('Prepared website directory is outside the configured data root.');
      }
      await this.deps.docker.execute(command, preparedPath);
      await this.store.finish(command.idempotencyKey, fingerprint, 'completed');
      await this.report(command.commandId, 'completed');
    } catch (error) {
      await this.store.finish(command.idempotencyKey, fingerprint, 'failed', 'Command execution failed.');
      await this.report(command.commandId, 'failed');
      this.deps.onError?.(error instanceof Error ? error.message : 'Runtime command failed.');
    }
  }

  private async report(commandId: number, status: 'running' | 'completed' | 'failed') {
    await this.post('/api/agent/runtime-commands/result', {
      nodeCode: this.config.nodeCode, commandId, status,
    });
  }

  async run() {
    while (!this.stopped) {
      try { await this.pollOnce(); }
      catch (error) { this.deps.onError?.(error instanceof Error ? error.message : 'Agent poll failed.'); }
      if (!this.stopped) await new Promise((resolve) => setTimeout(resolve, this.config.pollIntervalMs ?? 10_000));
    }
  }
}
