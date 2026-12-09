import { validateWorkerD1Binding } from '../src/lib/worker-binding';

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const workerName = 'nova-hosting-stg';
const expectedDatabaseId = 'c736292f-95c3-48c9-bcdd-afa891c416f8';
const versionId = process.argv[2];

if (!accountId || !apiToken) {
  throw new Error('Cloudflare staging verification credentials are missing.');
}

// When a version ID is supplied, inspect the uploaded version (not the live
// Worker settings) so an unsafe version is rejected before it receives traffic.
const endpoint = versionId
  ? `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/workers/${encodeURIComponent(workerName)}/versions/${encodeURIComponent(versionId)}`
  : `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}/settings`;

const response = await fetch(endpoint, {
  headers: { Authorization: `Bearer ${apiToken}` },
});

if (!response.ok) {
  const target = versionId ? 'uploaded Staging Worker version' : 'active Staging Worker settings';
  throw new Error(`Unable to verify ${target} (HTTP ${response.status}).`);
}

const payload = await response.json() as {
  success?: boolean;
  result?: { bindings?: unknown };
};

if (payload.success !== true) {
  throw new Error('Cloudflare did not confirm Staging Worker configuration.');
}

const errors = validateWorkerD1Binding(payload.result?.bindings, expectedDatabaseId);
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
