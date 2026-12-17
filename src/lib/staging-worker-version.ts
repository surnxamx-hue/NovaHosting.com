export const STAGING_VERSION_SECRET_NAMES = Object.freeze([
  'ADMIN_PASSCODE', 'NOVA_SESSION_SECRET', 'CLOUDFLARE_API_TOKEN',
  'NODE_AGENT_SHARED_SECRET', 'PAYMENT_WEBHOOK_SECRET',
  'SUPABASE_S3_ACCESS_KEY_ID', 'SUPABASE_S3_SECRET_ACCESS_KEY', 'MAIL_API_KEY',
]);
const EXPECTED_DATABASE_ID = 'c736292f-95c3-48c9-bcdd-afa891c416f8';
const EXPECTED_PLAIN_TEXT = Object.freeze({
  SUPABASE_S3_ENDPOINT: 'https://yplqkaoyrontgfqbkhud.storage.supabase.co/storage/v1/s3',
  SUPABASE_S3_REGION: 'ap-northeast-1',
  SUPABASE_S3_BUCKET: 'nova-hosting-files-stg',
  MAIL_PROVIDER: 'resend',
  MAIL_FROM: 'NOVA Hosting <no-reply@novahost.xyz>',
  PAYMENTS_ENABLED: 'false', HOSTING_PROVISIONING_ENABLED: 'false', DNS_PROVISIONING_ENABLED: 'false', NODE_AGENT_ENABLED: 'false',
});
const ALLOWED_BINDING_TYPES = new Map<string, string>([
  ['DB', 'd1'], ['ASSETS', 'assets'], ['APP_URL', 'plain_text'],
  ...Object.keys(EXPECTED_PLAIN_TEXT).map((name): [string, string] => [name, 'plain_text']),
  ...STAGING_VERSION_SECRET_NAMES.map((name): [string, string] => [name, 'secret_text']),
]);
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function validateAppUrl(value: unknown, expected: string): string[] {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) return ['Worker Version APP_URL is missing or contains surrounding whitespace.'];
  if (value !== expected) return ['Worker Version APP_URL does not match the approved STAGING_APP_URL.'];
  if (!/^https:\/\//i.test(value)) return ['Worker Version APP_URL must use HTTPS.'];
  const authority = value.slice(8).split(/[/?#]/, 1)[0];
  if (!authority || authority.includes('@') || authority.includes(':')) return ['Worker Version APP_URL must not contain credentials or an explicit port.'];
  let url: URL;
  try { url = new URL(value); } catch { return ['Worker Version APP_URL is not a valid absolute URL.']; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash ||
      !/^nova-hosting-stg\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev$/.test(url.hostname.toLowerCase())) {
    return ['Worker Version APP_URL does not match the approved HTTPS Staging hostname format.'];
  }
  return [];
}
/** Validate only fields returned by the uploaded Worker Version API. */
export function validateStagingWorkerVersionBindings(bindings: unknown, expectedAppUrl: string): string[] {
  const errors: string[] = [];
  if (!Array.isArray(bindings)) return ['Cloudflare Version API result.bindings must be an array.'];
  if (typeof expectedAppUrl !== 'string' || expectedAppUrl.trim() === '') return ['STAGING_APP_URL is required for uploaded Version verification.'];
  const seen = new Set<string>();
  const byName = new Map<string, Record<string, unknown>>();
  for (const item of bindings) {
    const binding = asRecord(item);
    if (!binding || typeof binding.name !== 'string' || typeof binding.type !== 'string') { errors.push('Cloudflare Version API returned a malformed binding entry.'); continue; }
    const name = binding.name;
    if (seen.has(name)) { errors.push(`Worker Version contains duplicate binding name "${name}".`); continue; }
    seen.add(name);
    const expectedType = ALLOWED_BINDING_TYPES.get(name);
    if (!expectedType) { errors.push(`Worker Version binding "${name}" is not allowlisted.`); continue; }
    if (binding.type !== expectedType) { errors.push(`Worker Version binding "${name}" has an unexpected type.`); continue; }
    byName.set(name, binding);
    if (binding.type === 'secret_text' && Object.prototype.hasOwnProperty.call(binding, 'text')) errors.push(`Secret binding "${name}" unexpectedly exposed a text value; refusing schema drift.`);
  }
  const database = byName.get('DB');
  if (!database || database.database_id !== EXPECTED_DATABASE_ID) errors.push('Worker Version DB binding does not match the approved Staging D1 database.');
  if (!byName.has('ASSETS')) errors.push('Worker Version is missing the approved ASSETS binding.');
  errors.push(...validateAppUrl(byName.get('APP_URL')?.text, expectedAppUrl));
  for (const [name, expectedValue] of Object.entries(EXPECTED_PLAIN_TEXT)) {
    const binding = byName.get(name);
    if (!binding || typeof binding.text !== 'string') errors.push(`Worker Version is missing exactly one valid plain-text binding named ${name}.`);
    else if (binding.text !== expectedValue) errors.push(`Worker Version plain-text binding ${name} does not match the approved Staging value.`);
  }
  return errors;
}
/** Fail closed on success:true envelopes whose Version result schema is missing or changed. */
export function validateStagingWorkerVersionPayload(payload: unknown, expectedAppUrl: string): string[] {
  const envelope = asRecord(payload);
  if (!envelope || envelope.success !== true) return ['Cloudflare did not return a successful Worker Version API envelope.'];
  const result = asRecord(envelope.result);
  if (!result || !Array.isArray(result.bindings)) return ['Cloudflare Version API schema mismatch: result.bindings is missing or is not an array.'];
  return validateStagingWorkerVersionBindings(result.bindings, expectedAppUrl);
}
