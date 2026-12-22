import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const ACTIONS = ['provision', 'start', 'stop', 'restart', 'suspend', 'resume', 'delete'] as const;
export type RuntimeAction = typeof ACTIONS[number];
export type RuntimeCommand = {
  commandId: number; runtimeId: number; nodeId: number; action: RuntimeAction;
  idempotencyKey: string; payload: RuntimePayload;
};
export type RuntimePayload = {
  runtimeId: number; runtimeKey: string; websiteId: number; accountId: number; nodeId: number;
  domain: string; documentRoot: string; phpVersion: '8.2' | '8.3'; image: string;
  storagePrefix: string;
  resources: { cpuMillicores: number; memoryMb: number; diskMb: number; maxProcesses: number };
};
const IMAGES = {
  '8.2': 'ghcr.io/novahost/php-apache:8.2',
  '8.3': 'ghcr.io/novahost/php-apache:8.3',
} as const;

export function validateCommand(input: unknown, expectedNodeId: number): RuntimeCommand {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid command envelope.');
  const c = input as Record<string, unknown>;
  for (const key of ['commandId', 'runtimeId', 'nodeId']) {
    if (!Number.isSafeInteger(c[key]) || Number(c[key]) <= 0) throw new Error(`Invalid ${key}.`);
  }
  if (c.nodeId !== expectedNodeId) throw new Error('Command is assigned to another node.');
  if (typeof c.action !== 'string' || !ACTIONS.includes(c.action as RuntimeAction)) throw new Error('Unsupported action.');
  if (typeof c.idempotencyKey !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,189}$/.test(c.idempotencyKey)) throw new Error('Invalid idempotency key.');
  if (!c.payload || typeof c.payload !== 'object' || Array.isArray(c.payload)) throw new Error('Invalid runtime payload.');
  const p = c.payload as Record<string, unknown>;
  if (p.runtimeId !== c.runtimeId || p.nodeId !== c.nodeId) throw new Error('Runtime/node identity mismatch.');
  if (!Number.isSafeInteger(p.websiteId) || Number(p.websiteId) <= 0 ||
      !Number.isSafeInteger(p.accountId) || Number(p.accountId) <= 0) throw new Error('Invalid tenant identifiers.');
  if (typeof p.runtimeKey !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(p.runtimeKey)) throw new Error('Invalid runtime key.');
  if (typeof p.domain !== 'string' || p.domain.length > 253 ||
      !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/i.test(p.domain)) throw new Error('Invalid domain.');
  if (p.phpVersion !== '8.2' && p.phpVersion !== '8.3') throw new Error('Unsupported PHP version.');
  if (p.image !== IMAGES[p.phpVersion]) throw new Error('Image is not in the runtime allowlist.');
  if (typeof p.documentRoot !== 'string' || p.documentRoot.length > 512 || !p.documentRoot.startsWith('/home/')) throw new Error('Invalid document root.');
  if (typeof p.storagePrefix !== 'string' || !/^tenants\/[a-z0-9][a-z0-9-]{2,31}\/websites\/[1-9][0-9]*\/public_html\/$/i.test(p.storagePrefix)) throw new Error('Invalid storage prefix.');
  if (!p.resources || typeof p.resources !== 'object' || Array.isArray(p.resources)) throw new Error('Invalid resource limits.');
  const r = p.resources as Record<string, unknown>;
  const bounds: Record<string, [number, number]> = {
    cpuMillicores: [100, 8000], memoryMb: [128, 32768], diskMb: [128, 1048576], maxProcesses: [16, 4096],
  };
  for (const [key, [min, max]] of Object.entries(bounds)) {
    if (!Number.isInteger(r[key]) || Number(r[key]) < min || Number(r[key]) > max) throw new Error(`Invalid resource limit: ${key}.`);
  }
  return c as unknown as RuntimeCommand;
}

export function signRequest(token: string, bodyJson: string, timestamp = Date.now(), nonce = randomUUID()) {
  const signature = createHmac('sha256', token)
    .update(JSON.stringify([timestamp, nonce, bodyJson])).digest('hex');
  return {
    'content-type': 'application/json',
    'x-nova-node-token': token,
    'x-nova-timestamp': String(timestamp),
    'x-nova-nonce': nonce,
    'x-nova-signature': signature,
  };
}

export function verifyRequestSignature(token: string, bodyJson: string, timestamp: number, nonce: string, signature: string, now = Date.now()) {
  if (!nonce || nonce.length > 200 || !Number.isFinite(timestamp) || Math.abs(now - timestamp) > 300_000) return false;
  const expected = createHmac('sha256', token).update(JSON.stringify([timestamp, nonce, bodyJson])).digest();
  const provided = Buffer.from(signature || '', 'hex');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
