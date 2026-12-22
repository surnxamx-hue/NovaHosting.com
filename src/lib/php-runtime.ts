export const SUPPORTED_PHP_VERSIONS = ['8.2', '8.3'] as const;
export type PhpVersion = (typeof SUPPORTED_PHP_VERSIONS)[number];
export type RuntimeStatus = 'queued' | 'provisioning' | 'running' | 'stopped' | 'suspended' | 'failed' | 'deleting' | 'deleted';
export type RuntimeAction = 'provision' | 'start' | 'stop' | 'restart' | 'suspend' | 'resume' | 'delete';

export interface PhpRuntimeResources {
  cpuMillicores: number;
  memoryMb: number;
  diskMb: number;
  maxProcesses: number;
}

export interface PhpRuntimeSpec {
  websiteId: number;
  accountId: number;
  accountCode: string;
  nodeId: number;
  domain: string;
  phpVersion: PhpVersion;
  documentRoot: string;
  resources: PhpRuntimeResources;
}

export interface RuntimeImage {
  phpVersion: PhpVersion;
  image: string;
  webServer: 'apache';
}

export const PHP_RUNTIME_IMAGES: Readonly<Record<PhpVersion, RuntimeImage>> = Object.freeze({
  '8.2': { phpVersion: '8.2', image: 'ghcr.io/novahost/php-apache:8.2', webServer: 'apache' },
  '8.3': { phpVersion: '8.3', image: 'ghcr.io/novahost/php-apache:8.3', webServer: 'apache' },
});

const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/i;

export function validateRuntimeSpec(spec: PhpRuntimeSpec): PhpRuntimeSpec {
  if (!Number.isSafeInteger(spec.websiteId) || spec.websiteId <= 0) throw new Error('Invalid website id.');
  if (!Number.isSafeInteger(spec.accountId) || spec.accountId <= 0) throw new Error('Invalid account id.');
  if (!Number.isSafeInteger(spec.nodeId) || spec.nodeId <= 0) throw new Error('Invalid node id.');
  if (!/^[a-z0-9][a-z0-9-]{2,31}$/i.test(spec.accountCode)) throw new Error('Invalid account code.');
  if (!DOMAIN_PATTERN.test(spec.domain)) throw new Error('Invalid website domain.');
  if (!SUPPORTED_PHP_VERSIONS.includes(spec.phpVersion)) throw new Error('Unsupported PHP version.');
  const rootParts = spec.documentRoot.split('/');
  if (rootParts[0] !== 'public_html' || rootParts.some((part) => part === '.' || part === '..' || part === '') ||
      rootParts.some((part) => !/^[a-zA-Z0-9._-]+$/.test(part))) {
    throw new Error('Document root must remain inside public_html.');
  }
  const { cpuMillicores, memoryMb, diskMb, maxProcesses } = spec.resources;
  if (!Number.isInteger(cpuMillicores) || cpuMillicores < 100 || cpuMillicores > 8000) throw new Error('CPU limit must be 100-8000 millicores.');
  if (!Number.isInteger(memoryMb) || memoryMb < 128 || memoryMb > 32768) throw new Error('Memory limit must be 128-32768 MB.');
  if (!Number.isInteger(diskMb) || diskMb < 128 || diskMb > 1048576) throw new Error('Disk limit must be 128-1048576 MB.');
  if (!Number.isInteger(maxProcesses) || maxProcesses < 16 || maxProcesses > 4096) throw new Error('Process limit must be 16-4096.');
  return spec;
}

export function runtimeStoragePrefix(accountCode: string, websiteId: number): string {
  if (!/^[a-z0-9][a-z0-9-]{2,31}$/i.test(accountCode)) throw new Error('Invalid account code.');
  if (!Number.isSafeInteger(websiteId) || websiteId <= 0) throw new Error('Invalid website id.');
  return `tenants/${accountCode}/websites/${websiteId}/public_html/`;
}

export function runtimeDatabaseName(accountCode: string, websiteId: number): string {
  if (!/^[a-z0-9][a-z0-9-]{2,31}$/i.test(accountCode)) throw new Error('Invalid account code.');
  if (!Number.isSafeInteger(websiteId) || websiteId <= 0) throw new Error('Invalid website id.');
  return `nv_${accountCode.toLowerCase().replaceAll('-', '_')}_${websiteId}`.slice(0, 64);
}

const transitions: Readonly<Record<RuntimeStatus, readonly RuntimeStatus[]>> = {
  queued: ['provisioning', 'failed', 'deleting'],
  provisioning: ['running', 'failed', 'deleting'],
  running: ['stopped', 'suspended', 'failed', 'deleting'],
  stopped: ['running', 'suspended', 'deleting'],
  suspended: ['running', 'stopped', 'deleting'],
  failed: ['queued', 'deleting'],
  deleting: ['deleted', 'failed'],
  deleted: [],
};

export function canTransitionRuntime(from: RuntimeStatus, to: RuntimeStatus): boolean {
  return transitions[from].includes(to);
}

export function assertRuntimeTransition(from: RuntimeStatus, to: RuntimeStatus): void {
  if (!canTransitionRuntime(from, to)) throw new Error(`Invalid runtime state transition: ${from} -> ${to}`);
}

export function assertSupabaseStorageConfigured(config: {
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}): void {
  for (const [name, value] of Object.entries(config)) {
    if (!value?.trim()) throw new Error(`Missing Supabase S3 setting: ${name}`);
  }
  if (!/^https:\/\//i.test(config.endpoint!.trim())) throw new Error('Supabase S3 endpoint must use HTTPS.');
  if (/r2\.cloudflarestorage\.com/i.test(config.endpoint!)) throw new Error('Cloudflare R2 is not an allowed runtime storage backend.');
}
