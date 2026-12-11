import { validateWorkerD1Binding } from '../src/lib/worker-binding';
import {
  buildScriptSettingsUrl,
  buildWorkerVersionUrl,
  cloudflareRequestSucceeded,
  getScriptSettingsBindings,
  getWorkerVersionBindings,
} from '../src/lib/cloudflare-worker-api';

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const workerName = 'nova-hosting-stg';
const expectedDatabaseId = 'c736292f-95c3-48c9-bcdd-afa891c416f8';
const versionId = process.argv[2];

if (!accountId || !apiToken) {
  throw new Error('Cloudflare staging verification credentials are missing.');
}

const endpoint = versionId
  ? buildWorkerVersionUrl(accountId, workerName, versionId)
  : buildScriptSettingsUrl(accountId, workerName);

const response = await fetch(endpoint, {
  headers: { Authorization: `Bearer ${apiToken}` },
});

if (!response.ok) {
  const target = versionId ? 'uploaded Staging Worker version' : 'active Staging Worker settings';
  throw new Error(`Unable to verify ${target} (HTTP ${response.status}).`);
}

const payload: unknown = await response.json();
if (!cloudflareRequestSucceeded(payload)) {
  throw new Error('Cloudflare did not confirm Staging Worker configuration.');
}

const bindings = versionId
  ? getWorkerVersionBindings(payload)
  : getScriptSettingsBindings(payload);
const errors = validateWorkerD1Binding(bindings, expectedDatabaseId);

if (errors.length > 0) {
  for (const error of errors) console.error(error);
  const target = versionId ? 'uploaded version' : 'active Worker';
  throw new Error(`Refusing to continue: ${target} DB binding is unsafe.`);
}

if (versionId) {
  console.log('PASS: uploaded Staging Worker version has the approved Staging D1 binding; safe to activate.');
} else {
  console.log('PASS: active Staging Worker DB binding matches the approved Staging D1 database.');
}
