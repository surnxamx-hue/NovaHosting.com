import { validateWorkerD1Binding } from '../src/lib/worker-binding';
import { validateWorkerSafetyFlags, validateWorkerStorageBindings } from '../src/lib/worker-storage-binding';
import {
  buildWorkerVersionUrl,
  cloudflareRequestSucceeded,
  getWorkerVersionBindings,
} from '../src/lib/cloudflare-worker-api';

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const workerName = 'nova-hosting-stg';
const expectedDatabaseId = 'c736292f-95c3-48c9-bcdd-afa891c416f8';
const expectedStorage = {
  endpoint: 'https://yplqkaoyrontgfqbkhud.storage.supabase.co/storage/v1/s3',
  region: 'ap-northeast-1',
  bucket: 'nova-hosting-files-stg',
};
const versionId = process.argv[2];

if (!accountId || !apiToken) {
  throw new Error('Cloudflare Staging verification credentials are missing.');
}
if (!versionId?.trim()) {
  throw new Error('An uploaded Staging Worker Version ID is required; active settings are never queried by this upload-only verifier.');
}

const endpoint = buildWorkerVersionUrl(accountId, workerName, versionId);
const response = await fetch(endpoint, {
  method: 'GET',
  headers: { Authorization: `Bearer ${apiToken}` },
});
if (!response.ok) {
  throw new Error(`Unable to verify uploaded Staging Worker version (HTTP ${response.status}).`);
}

const payload: unknown = await response.json();
if (!cloudflareRequestSucceeded(payload)) {
  throw new Error('Cloudflare did not confirm the uploaded Staging Worker version.');
}

const bindings = getWorkerVersionBindings(payload);
const errors = [
  ...validateWorkerD1Binding(bindings, expectedDatabaseId),
  ...validateWorkerStorageBindings(bindings, expectedStorage),
  ...validateWorkerSafetyFlags(bindings),
];
if (errors.length > 0) {
  for (const error of errors) console.error(error);
  throw new Error('Refusing to continue: uploaded version has unsafe Staging D1, Storage, or safety-flag bindings.');
}
console.log('PASS: uploaded Staging Worker version has the approved D1, Supabase Storage, and all four disabled safety flags; activation was not performed.');
