const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const workerName = 'nova-hosting-stg';
if (!accountId || !apiToken) throw new Error('Cloudflare Staging read-only runtime verification credentials are missing.');
const apiBase = 'https://api.cloudflare.com/client/v4';
async function get(path: string): Promise<unknown> {
  const response = await fetch(`${apiBase}${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiToken}`, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Cloudflare GET ${path} failed with HTTP ${response.status}; refusing to continue.`);
  const payload: unknown = await response.json();
  const envelope = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : undefined;
  if (!envelope || envelope.success !== true) throw new Error(`Cloudflare GET ${path} did not return success:true; refusing to continue.`);
  return payload;
}
const { validateStagingSubdomainResponse, validateStagingSchedulesResponse, validateStagingZonesResponse, validateStagingRoutesResponse, validateStagingRouteCoverage } =
  await import('../src/lib/staging-worker-runtime');
const errors: string[] = [];
const subdomainPath = `/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}/subdomain`;
const schedulesPath = `/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}/schedules`;
errors.push(...validateStagingSubdomainResponse(await get(subdomainPath)));
errors.push(...validateStagingSchedulesResponse(await get(schedulesPath)));
let page = 1;
let totalPages = 1;
let zonesScanned = 0;
do {
  const zonesPayload = await get(`/zones?account.id=${encodeURIComponent(accountId)}&per_page=50&page=${page}`);
  const zones = validateStagingZonesResponse(zonesPayload, page);
  errors.push(...zones.errors);
  if (zones.errors.length || !zones.zones || zones.totalPages === undefined) break;
  errors.push(...validateStagingRouteCoverage(zones.zones));
  if (errors.length) break;
  totalPages = zones.totalPages;
  if (totalPages > 100) throw new Error('Cloudflare returned more than 100 zone pages; refusing incomplete route verification.');
  for (const zone of zones.zones) {
    const routePath = `/zones/${encodeURIComponent(zone.id)}/workers/routes`;
    errors.push(...validateStagingRoutesResponse(await get(routePath), workerName));
    zonesScanned += 1;
  }
  page += 1;
} while (page <= totalPages);
if (errors.length) {
  for (const error of errors) console.error(error);
  throw new Error('Refusing to continue: Staging workers.dev, Preview URL, schedules, or routes do not match policy.');
}
console.log(`PASS: GET-only Cloudflare runtime policy verified (workers.dev disabled, Preview URLs enabled, no schedules, no matching Worker routes; zones scanned: ${zonesScanned}).`);
