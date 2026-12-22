import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAppUrl, validateStagingConfig } from './staging-config';

const VALID_APP_URL = 'https://nstg.acct.workers.dev';

function stagingConfig(databaseId: string, name = 'nstg') {
  return {
    d1_databases: [
      { binding: 'DB', database_name: 'nova-hosting', database_id: 'prod-database-id' },
    ],
    env: {
      staging: {
        name,
        vars: { PAYMENTS_ENABLED: 'false' },
        d1_databases: [
          { binding: 'DB', database_name: 'nova-hosting-stg', database_id: databaseId },
        ],
      },
    },
  };
}

test('validateAppUrl accepts a valid HTTPS staging Worker URL', () => {
  assert.deepEqual(validateAppUrl(VALID_APP_URL, 'nstg'), []);
  assert.deepEqual(validateAppUrl('https://nova-hosting-stg.my-account.workers.dev/', 'nstg'), []);
});

test('validateAppUrl accepts custom domains with a stg or staging label', () => {
  assert.deepEqual(validateAppUrl('https://stg.novahost.xyz', 'nstg'), []);
  assert.deepEqual(validateAppUrl('https://staging.example.com', 'nstg'), []);
  assert.deepEqual(validateAppUrl('https://app.stg.example.com', 'nstg'), []);
});
test('validateAppUrl rejects production workers.dev and unmarked custom hosts', () => {
  assert.ok(validateAppUrl('https://nova-hosting.acct.workers.dev', 'nstg').length > 0);
  assert.ok(validateAppUrl('https://novahost.xyz', 'nstg').length > 0);
});
test('validateAppUrl rejects placeholder hostnames', () => {
  const errors = validateAppUrl('https://nstg.<account>.workers.dev', 'nstg');
  assert.ok(errors.some((error) => /placeholder/i.test(error)), errors.join('; '));
});

test('validateAppUrl rejects a missing APP_URL', () => {
  assert.ok(validateAppUrl(undefined, 'nstg').some((error) => /required/i.test(error)));
  assert.ok(validateAppUrl('   ', 'nstg').some((error) => /required/i.test(error)));
  assert.ok(validateAppUrl(null, 'nstg').some((error) => /required/i.test(error)));
});

test('validateAppUrl rejects invalid URLs', () => {
  const errors = validateAppUrl('not a url', 'nstg');
  assert.ok(errors.some((error) => /not a valid absolute URL/i.test(error)), errors.join('; '));
});

test('validateAppUrl rejects HTTP instead of HTTPS', () => {
  const errors = validateAppUrl('http://nstg.acct.workers.dev', 'nstg');
  assert.ok(errors.some((error) => /HTTPS/i.test(error)), errors.join('; '));
});

test('validateAppUrl rejects hosts that do not match the staging Worker hostname', () => {
  for (const value of [
    'https://nova-hosting.acct.workers.dev',
    'https://evil.example.com',
    'https://nstg.acct.workers.dev:8443',
    'https://nstg.acct.workers.dev/path',
    'https://user:pass@nstg.acct.workers.dev',
    'https://nstg.acct.workers.dev?x=1',
  ]) {
    assert.ok(validateAppUrl(value, 'nstg').length > 0, `expected rejection: ${value}`);
  }
});

test('validateStagingConfig accepts the staging environment with a valid APP_URL', () => {
  const outcome = validateStagingConfig(stagingConfig('c736292f-95c3-48c9-bcdd-afa891c416f8'), VALID_APP_URL);
  assert.deepEqual(outcome.errors, []);
  assert.equal(outcome.result?.workerName, 'nstg');
  assert.equal(outcome.result?.appHost, 'nstg.acct.workers.dev');
  assert.equal(outcome.result?.databaseId, 'c736292f-95c3-48c9-bcdd-afa891c416f8');
});

test('validateStagingConfig rejects a placeholder staging D1 database id', () => {
  const outcome = validateStagingConfig(
    stagingConfig('00000000-0000-0000-0000-000000000000'),
    VALID_APP_URL,
  );
  assert.ok(outcome.errors.some((error) => /placeholder/i.test(error)), outcome.errors.join('; '));
});

test('validateStagingConfig rejects any D1 database id other than the pinned Staging database', () => {
  const outcome = validateStagingConfig(stagingConfig('different-non-production-database-id'), VALID_APP_URL);
  assert.ok(outcome.errors.some((error) => /approved Staging D1 database id/i.test(error)), outcome.errors.join('; '));
});

test('validateStagingConfig rejects staging environments with placeholders in vars', () => {
  const config = stagingConfig('c736292f-95c3-48c9-bcdd-afa891c416f8') as any;
  config.env.staging.vars.SOME_URL = 'https://nstg.<account>.workers.dev';
  const outcome = validateStagingConfig(config, VALID_APP_URL);
  assert.ok(outcome.errors.some((error) => /placeholder/i.test(error)), outcome.errors.join('; '));
});

test('validateStagingConfig rejects a wrong staging Worker name', () => {
  const outcome = validateStagingConfig(stagingConfig('c736292f-95c3-48c9-bcdd-afa891c416f8', 'nova-hosting'), VALID_APP_URL);
  assert.ok(outcome.errors.some((error) => /env\.staging\.name/.test(error)), outcome.errors.join('; '));
});

test('validateStagingConfig rejects a missing APP_URL', () => {
  const outcome = validateStagingConfig(stagingConfig('c736292f-95c3-48c9-bcdd-afa891c416f8'), undefined);
  assert.ok(outcome.errors.some((error) => /APP_URL is required/i.test(error)), outcome.errors.join('; '));
});

test('validateStagingConfig requires exactly one D1 binding named DB and rejects extras', () => {
  const missing = stagingConfig('c736292f-95c3-48c9-bcdd-afa891c416f8');
  missing.env.staging.d1_databases[0].binding = 'OTHER_DB';
  const missingOutcome = validateStagingConfig(missing, VALID_APP_URL);
  assert.ok(missingOutcome.errors.some((error) => /exactly one .*D1 binding, named "DB"/i.test(error)));

  const duplicate = stagingConfig('c736292f-95c3-48c9-bcdd-afa891c416f8');
  duplicate.env.staging.d1_databases.push({
    binding: 'OTHER_DB',
    database_name: 'nova-hosting',
    database_id: '93135e98-d2c6-4986-9aa1-610ee06243da',
  });
  const duplicateOutcome = validateStagingConfig(duplicate, VALID_APP_URL);
  assert.ok(duplicateOutcome.errors.some((error) => /exactly one .*D1 binding, named "DB"/i.test(error)));
});