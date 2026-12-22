export const STAGING_WORKER_NAME = 'nstg';
export const STAGING_DATABASE_NAME = 'nova-hosting-stg';
export const STAGING_DATABASE_ID = 'c736292f-95c3-48c9-bcdd-afa891c416f8';
export const PLACEHOLDER_DATABASE_ID = '00000000-0000-0000-0000-000000000000';

const PLACEHOLDER_PATTERN = /[<>]|\{\{|\}\}/;

export interface StagingValidationResult {
  workerName: string;
  databaseName: string;
  databaseId: string;
  appUrl: string;
  appHost: string;
}

export interface StagingValidationOutcome {
  errors: string[];
  result?: StagingValidationResult;
}

interface D1BindingConfig {
  binding?: unknown;
  database_name?: unknown;
  database_id?: unknown;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}


function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildStagingHostPattern(workerName: string): RegExp {
  return new RegExp(
    `^${escapeRegExp(workerName)}\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.workers\\.dev$`,
  );
}

/** Production workers.dev hostname pattern (must never be used as Staging APP_URL). */
export function buildProductionWorkersDevPattern(): RegExp {
  return /^nova-hosting\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev$/;
}

/**
 * True when host is an allowed Staging APP_URL host:
 * - nova-hosting-stg.<account>.workers.dev, or
 * - a custom domain with a stg/staging DNS label (e.g. stg.example.com)
 */
export function isAllowedStagingAppHost(host: string, workerName = STAGING_WORKER_NAME): boolean {
  const h = host.toLowerCase();
  if (buildStagingHostPattern(workerName).test(h)) return true;
  // Preserve the currently published Staging workers.dev hostname during the worker-name transition.
  if (buildStagingHostPattern('nova-hosting-stg').test(h)) return true;
  if (buildProductionWorkersDevPattern().test(h)) return false;
  return /(^|\.)(stg|staging)(\.|$)/.test(h);
}

export function validateAppUrl(rawAppUrl: string | undefined | null, workerName = STAGING_WORKER_NAME): string[] {
  const errors: string[] = [];

  if (rawAppUrl === undefined || rawAppUrl === null || rawAppUrl.trim() === '') {
    errors.push('APP_URL is required: set the STAGING_APP_URL repository or environment variable before deploying.');
    return errors;
  }

  const value = rawAppUrl.trim();

  if (PLACEHOLDER_PATTERN.test(value)) {
    errors.push(`APP_URL must not contain template placeholders (e.g. "<account>"): ${value}`);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    errors.push(`APP_URL is not a valid absolute URL: ${value}`);
    return errors;
  }

  if (url.protocol !== 'https:') {
    errors.push(`APP_URL must use HTTPS: ${value}`);
  }
  if (url.username || url.password) {
    errors.push('APP_URL must not include embedded credentials.');
  }
  if (url.port) {
    errors.push('APP_URL must not include an explicit port.');
  }
  if (url.search || url.hash) {
    errors.push('APP_URL must not include a query string or fragment.');
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    errors.push('APP_URL must not include a path.');
  }

  const host = url.hostname.toLowerCase();
  if (!isAllowedStagingAppHost(host, workerName)) {
    errors.push(
      `APP_URL host "${host}" must be ${workerName}.<account>.workers.dev or a custom domain with a stg/staging label (e.g. stg.example.com).`,
    );
  }

  return errors;
}

function collectPlaceholderErrors(value: unknown, path: string, errors: string[]): void {
  if (typeof value === 'string') {
    if (PLACEHOLDER_PATTERN.test(value)) {
      errors.push(`${path} must not contain a template placeholder: ${value}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => collectPlaceholderErrors(entry, `${path}[${index}]`, errors));
    return;
  }
  const record = asObject(value);
  if (record) {
    for (const [key, entry] of Object.entries(record)) {
      collectPlaceholderErrors(entry, `${path}.${key}`, errors);
    }
  }
}

export function validateStagingConfig(
  config: Record<string, unknown>,
  appUrl: string | undefined | null,
): StagingValidationOutcome {
  const errors: string[] = [];

  const environments = asObject(config.env);
  const staging = environments ? asObject(environments.staging) : undefined;

  if (!staging) {
    errors.push('wrangler.jsonc is missing the env.staging environment.');
    return { errors };
  }

  const workerName = typeof staging.name === 'string' ? staging.name : '';
  if (workerName !== STAGING_WORKER_NAME) {
    errors.push(`env.staging.name must be "${STAGING_WORKER_NAME}" (got ${JSON.stringify(workerName)}).`);
  }

  const stagingVars = asObject(staging.vars);
  if (stagingVars) {
    collectPlaceholderErrors(stagingVars, 'env.staging.vars', errors);
  }

  const rawD1Bindings = Array.isArray(staging.d1_databases) ? staging.d1_databases : [];
  const onlyD1Binding = rawD1Bindings.length === 1 ? asObject(rawD1Bindings[0]) as D1BindingConfig | undefined : undefined;
  if (!onlyD1Binding || onlyD1Binding.binding !== 'DB') {
    errors.push('env.staging must define exactly one valid D1 binding, named "DB", and no other D1 bindings.');
  }
  const stagingBinding = onlyD1Binding?.binding === 'DB' ? onlyD1Binding : undefined;
  const databaseName = typeof stagingBinding?.database_name === 'string' ? stagingBinding.database_name : '';
  const databaseId = typeof stagingBinding?.database_id === 'string' ? stagingBinding.database_id : '';

  if (databaseName !== STAGING_DATABASE_NAME) {
    errors.push(`env.staging D1 binding "DB" database_name must be "${STAGING_DATABASE_NAME}" (got ${JSON.stringify(databaseName)}).`);
  }
  if (!databaseId) {
    errors.push('env.staging D1 binding "DB" database_id is missing.');
  } else if (databaseId === PLACEHOLDER_DATABASE_ID) {
    errors.push('env.staging D1 binding "DB" database_id is a placeholder; create the staging D1 database and set its real id before deploying.');
  } else if (databaseId !== STAGING_DATABASE_ID) {
    errors.push(`env.staging D1 binding "DB" database_id must equal the approved Staging D1 database id "${STAGING_DATABASE_ID}".`);
  }

  errors.push(...validateAppUrl(appUrl, STAGING_WORKER_NAME));

  if (errors.length > 0) {
    return { errors };
  }

  const normalizedAppUrl = (appUrl as string).trim();
  return {
    errors,
    result: {
      workerName,
      databaseName,
      databaseId,
      appUrl: normalizedAppUrl,
      appHost: new URL(normalizedAppUrl).hostname.toLowerCase(),
    },
  };
}
