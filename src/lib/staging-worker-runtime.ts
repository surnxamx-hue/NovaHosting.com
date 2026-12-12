function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function getResult(payload: unknown): unknown {
  const envelope = asRecord(payload);
  if (!envelope || envelope.success !== true) return undefined;
  return envelope.result;
}
export function validateStagingSubdomainResponse(payload: unknown): string[] {
  const result = asRecord(getResult(payload));
  if (!result || typeof result.enabled !== 'boolean' || typeof result.previews_enabled !== 'boolean') {
    return ['Cloudflare subdomain GET response is missing enabled/previews_enabled fields.'];
  }
  const errors: string[] = [];
  if (result.enabled !== false) errors.push('Staging workers.dev subdomain must be disabled.');
  if (result.previews_enabled !== true) errors.push('Staging Worker Preview URLs must remain enabled for the smoke test.');
  return errors;
}
export function validateStagingSchedulesResponse(payload: unknown): string[] {
  const result = asRecord(getResult(payload));
  if (!result || !Array.isArray(result.schedules)) return ['Cloudflare schedules GET response is missing result.schedules array.'];
  if (result.schedules.length !== 0) return ['Staging Worker must have no Cron schedules.'];
  return [];
}
export function validateStagingZonesResponse(payload: unknown, expectedPage = 1): { errors: string[]; zones?: Array<{ id: string }>; totalPages?: number } {
  const envelope = asRecord(payload);
  const result = getResult(payload);
  const info = asRecord(envelope?.result_info);
  if (!envelope || !result || !Array.isArray(envelope.result) || !info ||
      !Number.isInteger(info.page) || info.page !== expectedPage ||
      !Number.isInteger(info.per_page) || (info.per_page as number) < 1 ||
      !Number.isInteger(info.count) || info.count !== envelope.result.length ||
      !Number.isInteger(info.total_count) || (info.total_count as number) < 0 ||
      !Number.isInteger(info.total_pages) || (info.total_pages as number) < 0) {
    return { errors: ['Cloudflare Zones GET response is missing result array or pagination metadata.'] };
  }
  const totalCount = info.total_count as number;
  const perPage = info.per_page as number;
  const totalPages = info.total_pages as number;
  const expectedTotalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / perPage);
  const expectedPageCount = totalCount === 0
    ? 0
    : Math.min(perPage, Math.max(0, totalCount - ((expectedPage - 1) * perPage)));
  if (totalPages !== expectedTotalPages || expectedPage > Math.max(1, totalPages) ||
      info.count !== expectedPageCount || envelope.result.length !== expectedPageCount) {
    return { errors: ['Cloudflare Zones GET response pagination metadata does not match the requested page or total zone count.'] };
  }
  const zones: Array<{ id: string }> = [];
  for (const item of envelope.result) {
    const zone = asRecord(item);
    if (!zone || typeof zone.id !== 'string' || zone.id.trim() === '') {
      return { errors: ['Cloudflare Zones GET response contains a malformed zone entry.'] };
    }
    zones.push({ id: zone.id });
  }
  return { errors: [], zones, totalPages };
}
export function validateStagingRoutesResponse(payload: unknown, workerName = 'nova-hosting-stg'): string[] {
  const result = getResult(payload);
  if (!Array.isArray(result)) return ['Cloudflare Worker Routes GET response is missing result array.'];
  const errors: string[] = [];
  for (const item of result) {
    const route = asRecord(item);
    if (!route || typeof route.id !== 'string' || typeof route.pattern !== 'string') {
      errors.push('Cloudflare Worker Routes GET response contains a malformed route entry.');
      continue;
    }
    if (route.script !== undefined && route.script !== null && typeof route.script !== 'string') {
      errors.push('Cloudflare Worker Routes GET response contains an invalid script field.');
      continue;
    }
    if (route.script === workerName) errors.push('A Cloudflare route targets nova-hosting-stg; Staging policy requires no routes.');
  }
  return errors;
}

/** A zone-scoped Routes API cannot verify route absence when no zones are enumerable. */
export function validateStagingRouteCoverage(zones: unknown): string[] {
  if (!Array.isArray(zones) || zones.length === 0) {
    return ['Staging route state is unconfirmed: Cloudflare returned no zones, so no zone-scoped Worker Routes GET could be performed.'];
  }
  return [];
}
