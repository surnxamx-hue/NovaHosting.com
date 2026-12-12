import { buildWorkerVersionUrl } from '../src/lib/cloudflare-worker-api';
import { validateStagingWorkerVersionPayload } from '../src/lib/staging-worker-version';
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const expectedAppUrl = process.env.STAGING_APP_URL;
const workerName = 'nova-hosting-stg';
const versionId = process.argv[2];
if (!accountId || !apiToken) throw new Error('Cloudflare Staging verification credentials are missing.');
if (!expectedAppUrl) throw new Error('STAGING_APP_URL is required for uploaded Version verification.');
if (!versionId?.trim()) throw new Error('An uploaded Staging Worker Version ID is required; active settings are never queried by this verifier.');
const endpoint = buildWorkerVersionUrl(accountId, workerName, versionId);
const response = await fetch(endpoint, { method: 'GET', headers: { Authorization: `Bearer ${apiToken}` } });
if (!response.ok) throw new Error(`Unable to verify uploaded Staging Worker version (HTTP ${response.status}).`);
const payload: unknown = await response.json();
const errors = validateStagingWorkerVersionPayload(payload, expectedAppUrl);
if (errors.length > 0) {
  for (const error of errors) console.error(error);
  throw new Error('Refusing to continue: uploaded Version bindings, APP_URL, or secret binding names are not approved.');
}
console.log('PASS: uploaded Version API bindings, APP_URL, and secret binding names match the Staging allowlist. Routes, schedules, and workers.dev are checked separately through their own GET endpoints.');
