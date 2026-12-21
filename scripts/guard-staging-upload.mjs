import fs from 'node:fs';

export const STAGING_EXPECTED = Object.freeze({
  workerName: 'nova-hosting-stg',
  databaseName: 'nova-hosting-stg',
  databaseId: 'c736292f-95c3-48c9-bcdd-afa891c416f8',
  productionDatabaseId: '93135e98-d2c6-4986-9aa1-610ee06243da',
  endpoint: 'https://yplqkaoyrontgfqbkhud.storage.supabase.co/storage/v1/s3',
  productionProjectRef: 'ekybszkrnywlzljkwzdi',
  stagingProjectRef: 'yplqkaoyrontgfqbkhud',
  region: 'ap-northeast-1',
  bucket: 'nova-hosting-files-stg',
  disabledFlags: ['PAYMENTS_ENABLED', 'HOSTING_PROVISIONING_ENABLED', 'DNS_PROVISIONING_ENABLED', 'NODE_AGENT_ENABLED'],
});

function stripJsonComments(source) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; output += char; continue; }
    if (char === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      output += '\n';
      continue;
    }
    if (char === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    output += char;
  }
  return output;
}

function removeTrailingCommas(source) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; output += char; continue; }
    if (char === ',') {
      let next = i + 1;
      while (/\s/.test(source[next] ?? '')) next += 1;
      if (source[next] === '}' || source[next] === ']') continue;
    }
    output += char;
  }
  return output;
}

export function parseJsonc(source) {
  return JSON.parse(removeTrailingCommas(stripJsonComments(source)));
}

function parseOverrides(overrides = []) {
  const result = {};
  for (const item of overrides) {
    const separator = item.indexOf(':');
    if (separator < 1) throw new Error(`Invalid --var override: ${item}`);
    // Trim keys/values so GitHub Environment vars with accidental CR/LF still match.
    const key = item.slice(0, separator).trim();
    const value = item.slice(separator + 1).trim();
    if (!key) throw new Error(`Invalid --var override: ${item}`);
    result[key] = value;
  }
  return result;
}

/**
 * Static approximation of Wrangler's environment resolution for the fields this
 * guard relies on. Wrangler env vars and d1_databases are non-inheritable: staging
 * must define them itself. CLI --var overrides are then applied last.
 */
export function resolveStagingConfig(config, overrides = []) {
  const staging = config?.env?.staging;
  if (!staging || typeof staging !== 'object') throw new Error('wrangler.jsonc must define env.staging.');
  return {
    ...config,
    ...staging,
    name: staging.name,
    vars: { ...(staging.vars ?? {}), ...parseOverrides(overrides) },
    d1_databases: Array.isArray(staging.d1_databases) ? staging.d1_databases : [],
  };
}


export function validateStagingAppUrl(rawAppUrl) {
  if (typeof rawAppUrl !== 'string' || rawAppUrl.trim() === '') return ['Resolved APP_URL is required.'];
  const value = rawAppUrl.trim();
  if (rawAppUrl !== value) return ['Resolved APP_URL must not contain surrounding whitespace.'];
  if (!/^https:\/\//i.test(value)) return ['Resolved APP_URL must use HTTPS.'];
  const afterScheme = value.slice(8);
  if (afterScheme.includes('/')) return ['Resolved APP_URL must not contain a path.'];
  const authority = afterScheme.split(/[?#]/, 1)[0];
  if (!authority || authority.includes('@') || authority.includes(':')) return ['Resolved APP_URL must not contain credentials or an explicit port.'];
  let url;
  try { url = new URL(value); } catch { return ['Resolved APP_URL must be an absolute HTTPS URL.']; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return ['Resolved APP_URL must use HTTPS without credentials or an explicit port.'];
  if (url.pathname !== '/' || url.search || url.hash) return ['Resolved APP_URL must not contain a path, query, or fragment.'];
  const host = url.hostname.toLowerCase();
  const workersDev = /^nova-hosting-stg\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev$/.test(host);
  const productionWorkersDev = /^nova-hosting\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev$/.test(host);
  const customStaging = /(^|\.)(stg|staging)(\.|$)/.test(host);
  if (productionWorkersDev || (!workersDev && !customStaging)) {
    return ['Resolved APP_URL hostname must be nova-hosting-stg.<account>.workers.dev or a custom domain with a stg/staging label.'];
  }
  return [];
}


const ALLOWED_RESOLVED_CONFIG_KEYS = new Set([
  '$schema', 'name', 'account_id', 'main', 'compatibility_date', 'compatibility_flags',
  'vars', 'assets', 'd1_databases', 'preview_urls', 'previews', 'env', 'workers_dev',
  'route', 'routes', 'triggers', 'build', 'rules', 'placement', 'limits', 'observability',
  'logpush', 'keep_vars', 'usage_model', 'minify', 'node_compat', 'send_metrics',
  'upload_source_maps', 'find_additional_modules', 'jsx_factory', 'jsx_fragment', 'tsconfig',
  'no_bundle', 'base_dir', 'legacy_env', 'define', 'alias', 'top_level_name', 'migrations',
  'migration', 'dev', 'site', 'tail_consumers', 'logfwdr',
]);
const ALLOWED_PLAIN_TEXT_VARS = new Set([
  'APP_URL', 'SUPABASE_S3_ENDPOINT', 'SUPABASE_S3_REGION', 'SUPABASE_S3_BUCKET', 'MAIL_PROVIDER', 'MAIL_FROM',
  'PAYMENTS_ENABLED', 'HOSTING_PROVISIONING_ENABLED', 'DNS_PROVISIONING_ENABLED', 'NODE_AGENT_ENABLED',
]);
const DISALLOWED_BINDING_CONFIG_KEYS = [
  'r2_buckets', 'kv_namespaces', 'services', 'durable_objects', 'queues', 'ai',
  'ai_search', 'ai_search_namespace', 'browser', 'hyperdrive', 'vectorize',
  'analytics_engine_datasets', 'ratelimits', 'dispatch_namespaces', 'workflows',
  'mtls_certificates', 'secrets_store_secrets', 'send_email', 'pipelines', 'unsafe',
  'images', 'stream', 'assets_directory',
];

function validateResolvedAllowlist(resolved) {
  const errors = [];
  for (const key of Object.keys(resolved)) {
    if (!ALLOWED_RESOLVED_CONFIG_KEYS.has(key)) errors.push(`Unsupported resolved Wrangler config key "${key}"; refusing unknown configuration.`);
  }
  for (const key of DISALLOWED_BINDING_CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(resolved, key)) errors.push(`Resolved binding type/config "${key}" is not allowlisted for Staging.`);
  }
  if (resolved.workers_dev !== false) errors.push('Resolved Staging workers_dev must be false.');
  if (Object.prototype.hasOwnProperty.call(resolved, 'route')) errors.push('Staging must not define a Worker route.');
  if (Object.prototype.hasOwnProperty.call(resolved, 'routes')) errors.push('Staging must not define Worker routes.');
  if (Object.prototype.hasOwnProperty.call(resolved, 'triggers')) {
    const triggers = resolved.triggers;
    if (!triggers || typeof triggers !== 'object' || Array.isArray(triggers) || Object.keys(triggers).length > 0) {
      errors.push('Staging must not define cron triggers or any unrecognized trigger configuration.');
    }
  }
  const assets = resolved.assets;
  if (!assets || typeof assets !== 'object' || Array.isArray(assets) || assets.binding !== 'ASSETS') {
    errors.push('Staging must define exactly the approved ASSETS binding.');
  }
  const vars = resolved.vars;
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) {
    errors.push('Resolved Staging vars must be an object of allowlisted plain-text bindings.');
  } else {
    for (const name of Object.keys(vars)) {
      if (!ALLOWED_PLAIN_TEXT_VARS.has(name)) errors.push(`Resolved plain-text binding "${name}" is not allowlisted for Staging.`);
    }
  }
  return errors;
}

export function validateStagingUpload({ config, environment, overrides = [] }) {
  const errors = [];
  if (environment !== 'staging') errors.push('Upload must explicitly use --env staging.');
  let resolved;
  try { resolved = resolveStagingConfig(config, overrides); }
  catch (error) { return [...errors, error instanceof Error ? error.message : 'Unable to resolve env.staging.']; }

  if (resolved.name !== STAGING_EXPECTED.workerName) errors.push('Resolved Worker name must be nova-hosting-stg.');
  errors.push(...validateResolvedAllowlist(resolved));
  if (config?.env?.staging?.workers_dev !== false) errors.push('env.staging.workers_dev must be explicitly false; missing or true is blocked.');

  const databases = resolved.d1_databases;
  if (databases.length !== 1 || databases[0]?.binding !== 'DB') {
    errors.push('env.staging must explicitly define exactly one D1 binding named DB; D1 bindings do not inherit.');
  } else {
    if (databases[0].database_id === STAGING_EXPECTED.productionDatabaseId) errors.push('Production D1 database ID is forbidden for Staging.');
    if (databases[0].database_id !== STAGING_EXPECTED.databaseId || databases[0].database_name !== STAGING_EXPECTED.databaseName) {
      errors.push('Resolved D1 binding must target nova-hosting-stg and the approved Staging database ID.');
    }
  }

  const vars = resolved.vars ?? {};
  const endpoint = vars.SUPABASE_S3_ENDPOINT;
  if (typeof endpoint !== 'string' || endpoint.includes(STAGING_EXPECTED.productionProjectRef) || endpoint !== STAGING_EXPECTED.endpoint || !endpoint.includes(STAGING_EXPECTED.stagingProjectRef)) {
    errors.push('Resolved SUPABASE_S3_ENDPOINT must point to the approved Staging Supabase project.');
  }
  if (vars.SUPABASE_S3_BUCKET !== STAGING_EXPECTED.bucket) errors.push('Resolved SUPABASE_S3_BUCKET must be nova-hosting-files-stg.');
  if (vars.SUPABASE_S3_REGION !== STAGING_EXPECTED.region) errors.push('Resolved SUPABASE_S3_REGION must be ap-northeast-1.');
  for (const flag of STAGING_EXPECTED.disabledFlags) {
    if (vars[flag] !== 'false') errors.push(`Resolved ${flag} must be the string "false".`);
  }
  errors.push(...validateStagingAppUrl(vars.APP_URL));
  return errors;
}

function readArgs(argv) {
  let environment;
  let configPath = 'wrangler.jsonc';
  const overrides = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--env') environment = argv[++i];
    else if (argv[i] === '--config') configPath = argv[++i];
    else if (argv[i] === '--var') overrides.push(argv[++i]);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return { environment, configPath, overrides };
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  try {
    const args = readArgs(process.argv.slice(2));
    const config = parseJsonc(fs.readFileSync(args.configPath, 'utf8'));
    const errors = validateStagingUpload({ config, environment: args.environment, overrides: args.overrides });
    if (errors.length) {
      for (const error of errors) console.error(`SLOCKED: ${error}`);
      process.exitCode = 1;
    } else {
      console.log('PASS: static Staging config guard. This is a pre-upload check only; Cloudflare Version API verification is the authoritative post-upload gate.');
    }
  } catch (error) {
    console.error(`BLOCKED: ${error instanceof Error ? error.message : 'Staging static guard failed.'}`);
    process.exitCode = 1;
  }
}
