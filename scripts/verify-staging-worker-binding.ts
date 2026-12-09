import { validateWorkerD1Binding } from '../src/lib/worker-binding';

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const workerName = 'nova-hosting-stg';
const expectedDatabaseId = 'c736292f-95c3-48c9-bcdd-afa891c416f8';

if (!accountId || !apiToken) {
  throw new Error('Cloudflare staging verification credentials are missing.');
}

const response = await fetch(
  `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${workerName}/settings`,
  { headers: { Authorization: `Bearer ${apiToken}` } },
);

if (!response.ok) {
  throw new Error(`Unable to verify Staging Worker settings (HTTP ${response.status}).`);
}

const payload = await response.json() as {
  success?: boolean;
  result?: { bindings?: unknown };
};

if (payload.success !== true) {
  throw new Error('Cloudflare did not confirm Staging Worker settings.');
}

const errors = validateWorkerD1Binding(payload.result?.bindings, expectedDatabaseId);
if (errors.length > 0) {
  for (const error of errors) console.error(error);
  throw new Error('Refusing to continue: deployed Staging Worker DB binding is unsafe.');
}

console.log('PASS: deployed Staging Worker DB binding matches the approved Staging D1 database.');
