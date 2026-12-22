import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type LedgerState = 'started' | 'completed' | 'failed';
export type LedgerEntry = { key: string; fingerprint: string; state: LedgerState; result?: string; updatedAt: string };
export type Reservation = { kind: 'new' } | { kind: 'duplicate'; entry: LedgerEntry } | { kind: 'conflict' };

/**
 * Durable fail-closed ledger. One worker process per node-agent data directory.
 * A 'started' entry is never replayed automatically after a crash: reconcile Docker
 * labels/state first, then an operator can safely resolve the stuck command.
 */
export class FileIdempotencyStore {
  private readonly root: string;
  private queue: Promise<void> = Promise.resolve();
  constructor(root: string) { this.root = path.resolve(root); }

  private file(key: string) {
    const id = createHash('sha256').update(key).digest('hex');
    return path.join(this.root, `${id}.json`);
  }
  private async locked<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try { return await fn(); } finally { release(); }
  }
  async reserve(key: string, fingerprint: string): Promise<Reservation> {
    return this.locked(async () => {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      const target = this.file(key);
      try {
        const raw = await readFile(target, 'utf8');
        const entry = JSON.parse(raw) as LedgerEntry;
        return entry.fingerprint === fingerprint ? { kind: 'duplicate', entry } : { kind: 'conflict' };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const entry: LedgerEntry = { key, fingerprint, state: 'started', updatedAt: new Date().toISOString() };
      const handle = await open(target, 'wx', 0o600).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
        return null;
      });
      if (!handle) {
        const existing = JSON.parse(await readFile(target, 'utf8')) as LedgerEntry;
        return existing.fingerprint === fingerprint ? { kind: 'duplicate', entry: existing } : { kind: 'conflict' };
      }
      try { await handle.writeFile(JSON.stringify(entry)); await handle.sync(); } finally { await handle.close(); }
      return { kind: 'new' };
    });
  }
  async finish(key: string, fingerprint: string, state: 'completed' | 'failed', result?: string): Promise<void> {
    await this.locked(async () => {
      const target = this.file(key);
      const current = JSON.parse(await readFile(target, 'utf8')) as LedgerEntry;
      if (current.fingerprint !== fingerprint) throw new Error('Idempotency fingerprint mismatch.');
      if (current.state !== 'started') {
        if (current.state === state) return;
        throw new Error('Idempotency entry is already final.');
      }
      const next: LedgerEntry = { ...current, state, result: result?.slice(0, 300), updatedAt: new Date().toISOString() };
      const temp = `${target}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
      await rename(temp, target);
    });
  }
  async removeForTest(key: string) { await rm(this.file(key), { force: true }); }
}
