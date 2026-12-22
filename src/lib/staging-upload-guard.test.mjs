import test from 'node:test';
import assert from 'node:assert/strict';
import { validateStagingUpload } from '../../scripts/guard-staging-upload.mjs';

const good = () => ({
  name: 'nova-hosting',
  vars: {
    SUPABASE_S3_ENDPOINT: 'https://ekybszkrnywlzljkwzdi.storage.supabase.co/storage/v1/s3',
    SUPABASE_S3_REGION: 'ap-northeast-1',
    SUPABASE_S3_BUCKET: 'nova-hosting-files',
    PAYMENTS_ENABLED: 'true',
    DNS_PROVISIONING_ENABLED: 'true',
    NODE_AGENT_ENABLED: 'true',
  },
  d1_databases: [{ binding: 'DB', database_name: 'nova-hosting', database_id: '93135e98-d2c6-4986-9aa1-610ee06243da' }],
  env: { staging: {
    name: 'nstg',
    workers_dev: true,
    assets: { directory: './dist', binding: 'ASSETS', not_found_handling: 'single-page-application', run_worker_first: ['/api/*'] },
    vars: {
      APP_URL: 'https://nstg.novahost-6b5.workers.dev',
      SUPABASE_S3_ENDPOINT: 'https://yplqkaoyrontgfqbkhud.storage.supabase.co/storage/v1/s3',
      SUPABASE_S3_REGION: 'ap-northeast-1',
      SUPABASE_S3_BUCKET: 'nova-hosting-files-stg',
      PAYMENTS_ENABLED: 'false',
      HOSTING_PROVISIONING_ENABLED: 'false',
      DNS_PROVISIONING_ENABLED: 'false',
      NODE_AGENT_ENABLED: 'false',
    },
    d1_databases: [{ binding: 'DB', database_name: 'nova-hosting-stg', database_id: 'c736292f-95c3-48c9-bcdd-afa891c416f8' }],
  } },
});
const check = (config = good(), environment = 'staging', overrides = []) => validateStagingUpload({ config, environment, overrides });

test('passes with complete explicit Staging overrides and safe flags', () => assert.deepEqual(check(), []));
test('fails when --env staging is missing or different', () => assert.ok(check(good(), '').some(x => /--env staging/.test(x))));
test('fails when env.staging is missing', () => { const c = good(); delete (c).env.staging; assert.ok(check(c).some(x => /env.staging/.test(x))); });
test('fails when env.staging forgets its D1 override instead of inheriting Production D1', () => { const c = good(); delete (c).env.staging.d1_databases; assert.ok(check(c).some(x => /D1 binding/.test(x))); });
test('fails when D1 is Production ID', () => { const c = good(); (c).env.staging.d1_databases[0].database_id = '93135e98-d2c6-4986-9aa1-610ee06243da'; assert.ok(check(c).some(x => /Production D1/.test(x))); });
test('fails when D1 name or ID is not the approved Staging target', () => { const c = good(); (c).env.staging.d1_databases[0].database_name = 'nova-hosting'; assert.ok(check(c).some(x => /nova-hosting-stg/.test(x))); });
test('fails when bucket is Production or missing', () => { for (const value of ['nova-hosting-files', undefined]) { const c = good(); if (value === undefined) delete (c).env.staging.vars.SUPABASE_S3_BUCKET; else (c).env.staging.vars.SUPABASE_S3_BUCKET = value; assert.ok(check(c).some(x => /BUCKET/.test(x))); } });
test('fails when endpoint is Production or any non-approved endpoint', () => { for (const value of ['https://ekybszkrnywlzljkwzdi.storage.supabase.co/storage/v1/s3', 'https://wrong.storage.supabase.co/storage/v1/s3']) { const c = good(); (c).env.staging.vars.SUPABASE_S3_ENDPOINT = value; assert.ok(check(c).some(x => /ENDPOINT/.test(x))); } });
test('fails when region is wrong', () => { const c = good(); (c).env.staging.vars.SUPABASE_S3_REGION = 'us-east-1'; assert.ok(check(c).some(x => /REGION/.test(x))); });
test('fails each unsafe feature flag', () => { for (const flag of ['PAYMENTS_ENABLED', 'HOSTING_PROVISIONING_ENABLED', 'DNS_PROVISIONING_ENABLED', 'NODE_AGENT_ENABLED']) { const c = good(); (c).env.staging.vars[flag] = 'true'; assert.ok(check(c).some(x => x.includes(flag))); } });
test('fails if each feature flag is missing or boolean instead of string false', () => { for (const flag of ['PAYMENTS_ENABLED', 'HOSTING_PROVISIONING_ENABLED', 'DNS_PROVISIONING_ENABLED', 'NODE_AGENT_ENABLED']) { for (const value of [undefined, false]) { const c = good(); if (value === undefined) delete c.env.staging.vars[flag]; else c.env.staging.vars[flag] = value; assert.ok(check(c).some(x => x.includes(flag))); } } });
test('CLI --var overrides are applied last and cannot silently redirect to Production', () => assert.ok(check(good(), 'staging', ['SUPABASE_S3_ENDPOINT:https://ekybszkrnywlzljkwzdi.storage.supabase.co/storage/v1/s3']).some(x => /ENDPOINT/.test(x))));
test('rejects a non-staging env selector', () => assert.ok(check(good(), 'production').some(x => /--env staging/.test(x))));


test('parses JSONC comments and trailing commas before applying Staging resolution', async () => {
  const { parseJsonc } = await import('../../scripts/guard-staging-upload.mjs');
  const parsed = parseJsonc('{\n // top-level comment\n "env": {"staging": {"vars": {"flag": "false",},},},\n}');
  assert.equal(parsed.env.staging.vars.flag, 'false');
});

test('APP_URL accepts staging workers.dev and custom domains with stg/staging labels', () => {
  for (const value of [
    'https://nstg.somwang4874.workers.dev',
    'https://stg.novahost.xyz',
    'https://staging.example.com',
    'https://app.stg.example.com',
  ]) {
    const c = good();
    c.env.staging.vars.APP_URL = value;
    assert.deepEqual(check(c), [], value);
  }
});
test('APP_URL rejects HTTP, credentials, ports, path, query, fragment, and wrong hostname', () => {
  for (const value of [
    'http://nstg.somwang4874.workers.dev',
    'https://user:pass@nstg.somwang4874.workers.dev',
    'https://nstg.somwang4874.workers.dev:8443',
    'https://nstg.somwang4874.workers.dev/path',
    'https://nstg.somwang4874.workers.dev/',
    'https://nstg.somwang4874.workers.dev/?x=1',
    'https://nstg.somwang4874.workers.dev/#fragment',
    'https://example.com',
  ]) {
    const c = good();
    c.env.staging.vars.APP_URL = value;
    assert.ok(check(c).some(x => /APP_URL/.test(x)), value);
  }
});
test('APP_URL rejects missing value and explicit default HTTPS port', () => {
  const missing = good();
  delete missing.env.staging.vars.APP_URL;
  assert.ok(check(missing).some(x => /APP_URL/.test(x)));
  const explicitPort = good();
  explicitPort.env.staging.vars.APP_URL = 'https://nstg.somwang4874.workers.dev:443';
  assert.ok(check(explicitPort).some(x => /APP_URL/.test(x)));
});

test('requires explicit workers_dev boolean', () => {
  const missing = good();
  delete missing.env.staging.workers_dev;
  assert.ok(check(missing).some(x => /workers_dev/.test(x)));
  const badType = good();
  badType.env.staging.workers_dev = 'false';
  assert.ok(check(badType).some(x => /workers_dev/.test(x)));
  const enabled = good();
  enabled.env.staging.workers_dev = true;
  assert.deepEqual(check(enabled), []);
  const disabled = good();
  disabled.env.staging.workers_dev = false;
  assert.deepEqual(check(disabled), []);
});
test('blocks route, routes, cron schedules, and unknown triggers', () => {
  for (const mutate of [
    c => { c.env.staging.route = 'example.com/*'; },
    c => { c.env.staging.routes = []; },
    c => { c.env.staging.triggers = { crons: [] }; },
    c => { c.env.staging.triggers = { unknown: true }; },
  ]) {
    const c = good(); mutate(c);
    assert.ok(check(c).some(x => /route|trigger|cron/i.test(x)));
  }
});
test('blocks every non-allowlisted binding config family even when empty', () => {
  for (const key of ['r2_buckets','kv_namespaces','services','durable_objects','queues','ai','ai_search','browser','hyperdrive','vectorize','analytics_engine_datasets','ratelimits','dispatch_namespaces','workflows','mtls_certificates','secrets_store_secrets','send_email','pipelines','unsafe']) {
    const c = good(); c.env.staging[key] = [];
    assert.ok(check(c).some(x => x.includes(key)), key);
  }
});
test('blocks unknown future Wrangler config keys and unexpected plain-text vars', () => {
  const unknown = good(); unknown.env.staging.future_binding_type = [{binding:'X'}];
  assert.ok(check(unknown).some(x => /Unsupported resolved Wrangler config key/.test(x)));
  const varConfig = good(); varConfig.env.staging.vars.UNAPPROVED_TOKEN = 'not-a-secret';
  assert.ok(check(varConfig).some(x => /UNAPPROVED_TOKEN/.test(x)));
});
test('requires the approved ASSETS binding and blocks unexpected assets binding names', () => {
  const c = good(); c.env.staging.assets.binding = 'OTHER';
  assert.ok(check(c).some(x => /ASSETS/.test(x)));
});

test('does not inherit workers_dev from top-level config when env.staging omits it', () => {
  const c = good();
  c.workers_dev = false;
  delete c.env.staging.workers_dev;
  assert.ok(check(c).some(x => /workers_dev/.test(x)));
});
