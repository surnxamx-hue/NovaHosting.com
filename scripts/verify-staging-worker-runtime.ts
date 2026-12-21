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
  if (!response.ok) {
    const domainStatusErrors = path.includes('/workers/domains') ? validateStagingWorkerDomainsHttpStatus(response.status) : [];
    throw new Error(domainStatusErrors[0] ?? `Cloudflare GET ${path} failed with HTTP ${response.status}; refusing to continue.`);
  }
  const payload: unknown = await response.json();
  const envelope = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : undefined;
  if (!envelope || envelope.success !== true) throw new Error(`Cloudflare GET ${path} did not return success:true; refusing to continue.`);
  return payload;
}
const { validateStagingSubdomainResponse, validateStagingSchedulesResponse, validateStagingWorkerDomainsResponse, validateStagingWorkerDomainsHttpStatus, validateStagingZonesResponse, validateStagingRoutesResponse, validateStagingRouteCoverage } =
  await import('../src/lib/staging-worker-runtime');
const errors: string[] = [];
const subdomainPath = `/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}/subdomain`;
const schedulesPath = `/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}/schedules`;
errors.push(...validateStagingSubdomainResponse(await get(subdomainPath)));
errors.push(...validateStagingSchedulesResponse(await get(schedulesPath)));
let domainPage = 1;
let domainTotalPages = 1;
let customDomainsScanned = 0;
do {
  const domainsPath = `/accounts/${encodeURIComponent(accountId)}/workers/domains?per_page=50&page=${domainPage}`;
  const domains = validateStagingWorkerDomainsResponse(await get(domainsPath), domainPage, workerName);
  errors.push(...domains.errors);
  if (domains.errors.length || domains.totalPages === undefined) break;
  domainTotalPages = domains.totalPages;
  if (domainTotalPages > 100) throw new Error('Cloudflare returned more than 100 Worker Domains pages; refusing incomplete custom-domain verification.');
  customDomainsScanned += domains.matchingDomains === undefined ? 0 : domains.matchingDomains;
  domainPage += 1;
} while (domainPage <= domainTotalPages);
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
  throw new Error('Refusing to continue: Staging workers.dev, Preview URL, schedules, Custom Domains, or routes do not match policy.');
}
console.log(`PASS: GET-only Cloudflare runtime policy verified (workers.dev disabled, Preview URLs enabled, no schedules, Staging Custom Domains allowed when enabled, no matching Worker routes; custom domains scanned across all pages, matching: ${customDomainsScanned}; zones scanned: ${zonesScanned}).`);
