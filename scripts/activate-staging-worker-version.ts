/**
 * Activate a previously uploaded Staging Worker version (nova-hosting-stg only).
 *
 * Usage: npx tsx scripts/activate-staging-worker-version.ts <version_id>
 *
 * Required env:
 *   CLOUDFLARE_API_TOKEN
 *   CLOUDFLARE_ACCOUNT_ID
 *
 * Optional:
 *   STAGING_WORKER_NAME (default nova-hosting-stg)
 */

const PRODUCTION_WORKER_NAMES = new Set(['nova-hosting']);
const DEFAULT_STAGING_WORKER = 'nova-hosting-stg';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) fail(`Missing required environment variable: ${name}`);
  return value;
}

function assertVersionId(raw: string): string {
  const id = raw.trim();
  if (!/^[0-9a-fA-F-]{8,64}$/.test(id)) {
    fail(`Invalid version_id format: ${raw.slice(0, 80)}`);
  }
  return id;
}

function assertStagingWorkerName(name: string): string {
  const worker = name.trim();
  if (PRODUCTION_WORKER_NAMES.has(worker)) {
    fail(`Refusing production worker name: ${worker}`);
  }
  if (worker !== DEFAULT_STAGING_WORKER && !worker.includes('stg') && !worker.includes('staging')) {
    fail(`Worker name is not a staging target: ${worker}`);
  }
  return worker;
}

async function main(): Promise<void> {
  const versionId = assertVersionId(process.argv[2] || '');
  const accountId = requireEnv('CLOUDFLARE_ACCOUNT_ID');
  const token = requireEnv('CLOUDFLARE_API_TOKEN');
  const workerName = assertStagingWorkerName(
    process.env.STAGING_WORKER_NAME?.trim() || DEFAULT_STAGING_WORKER,
  );

  const url =
    `https://api.cloudflare.com/client/v4/accounts/${accountId}` +
    `/workers/scripts/${encodeURIComponent(workerName)}/deployments`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      strategy: 'percentage',
      versions: [{ version_id: versionId, percentage: 100 }],
    }),
  });

  const text = await response.text();
  let payload: { success?: boolean; errors?: Array<{ message?: string }>; result?: unknown };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    fail(`Cloudflare activation returned non-JSON (HTTP ${response.status}): ${text.slice(0, 200)}`);
  }

  if (!response.ok || payload.success !== true) {
    const msg = payload.errors?.map((e) => e.message).filter(Boolean).join('; ') || text.slice(0, 200);
    fail(`Activation failed (HTTP ${response.status}): ${msg}`);
  }

  console.log(
    JSON.stringify({
      ok: true,
      worker: workerName,
      version_id: versionId,
      activation: 'percentage-100',
    }),
  );
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
