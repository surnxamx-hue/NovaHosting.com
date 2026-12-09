#!/usr/bin/env node
/** Read-only Cloudflare Worker Settings preflight. */
export const EXPECTED_STAGING_D1_ID = 'c736292f-95c3-48c9-bcdd-afa891c416f8';
export const EXPECTED_STAGING_WORKER = 'nova-hosting-stg';

export function assertStagingD1Binding(settings) {
  const bindings = settings && settings.result && settings.result.bindings;
  if (!Array.isArray(bindings)) throw new Error('Cloudflare Worker Settings response has no bindings array');
  const matches = bindings.filter((binding) => binding && binding.name === 'DB');
  if (matches.length !== 1) throw new Error('Expected exactly one DB binding; found ' + matches.length);
  const db = matches[0];
  if (db.type !== 'd1') throw new Error('DB binding has unexpected type: ' + String(db.type));
  if (db.id !== EXPECTED_STAGING_D1_ID) {
    throw new Error('DB binding does not match the approved Staging D1 database ID; refusing app tests');
  }
  return true;
}

export async function verifyStagingWorkerBinding(options = {}) {
  const token = options.token || process.env.CLOUDFLARE_API_TOKEN;
  const accountId = options.accountId || process.env.CLOUDFLARE_ACCOUNT_ID;
  const fetchImpl = options.fetchImpl || fetch;
  if (!token || !accountId) throw new Error('Missing CLOUDFLARE_API_TOKEN_STAGING or CLOUDFLARE_ACCOUNT_ID environment secret');
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(accountId) +
    '/workers/scripts/' + EXPECTED_STAGING_WORKER + '/settings';
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error('Cloudflare Worker Settings GET failed (HTTP ' + response.status + '); refusing app tests');
  const payload = await response.json();
  if (!payload || payload.success !== true) throw new Error('Cloudflare Worker Settings API did not report success; refusing app tests');
  assertStagingD1Binding(payload);
  return { worker: EXPECTED_STAGING_WORKER, binding: 'DB', databaseId: EXPECTED_STAGING_D1_ID };
}

if (process.argv[1] && process.argv[1].endsWith('verify-staging-worker-binding.mjs')) {
  verifyStagingWorkerBinding()
    .then(({ worker, binding, databaseId }) => {
      console.log('PASS: ' + worker + ' ' + binding + ' binding matches approved Staging D1 (' + databaseId + ')');
    })
    .catch((error) => {
      console.error('BLOCKED: ' + (error && error.message ? error.message : error));
      process.exit(1);
    });
}
