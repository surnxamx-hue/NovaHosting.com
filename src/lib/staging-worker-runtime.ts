function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function getResult(payload: unknown): Record<string, unknown> | undefined {
  const envelope = asRecord(payload);
  if (!envelope || envelope.success !== true) return undefined;
  return asRecord(envelope.result);
}
export function validateStagingSubdomainResponse(payload: unknown): string[] {
  const result = getResult(payload);
  if (!result || typeof result.enabled !== 'boolean' || typeof result.previews_enabled !== 'boolean') {
    return ['Cloudflare subdomain GET response is missing enabled/previews_enabled fields.'];
  }
  const errors: string[] = [];
  if (result.enabled !== false) errors.push('Staging workers.dev subdomain must be disabled.');
  if (result.previews_enabled !== true) errors.push('Staging Worker Preview URLs must remain enabled for the smoke test.');
  return errors;
}
export function validateStagingSchedulesResponse(payload: unknown): string[] {
  const result = getResult(payload);
  if (!result || !Array.isArray(result.schedules)) return ['Cloudflare schedules GET response is missing result.schedules array.'];
  if (result.schedules.length !== 0) return ['Staging Worker must have no Cron schedules.'];
  return [];
}
export function validateStagingZonesResponse(payload: unknown): { errors: string[]; zones?: Array<{ id: string }>; totalPages?: number } {
  const envelope = asRecord(payload);
  const result = getResult(payload);
  const info = asRecord(envelope?.result_info);
  if (!result || !Array.isArray(envelope?.result) || !info || !Number.isInteger(info.total_pages) || (info.total_pages as number) < 0) {
    return { errors: ['Cloudflare Zones GET response is missing result array or pagination metadata.'] };
  }
  const zones: Array<{ id: string }> = [];
  for (const item of envelope.result) {
    const zone = asRecord(item);
    if (!zone || typeof zone.id !== 'string' || zone.id.trim() === '') {
      return { errors: ['Cloudflare Zones GET response contains a malformed zone entry.'] };
    }
    zones.push({ id: zone.id });
  }
  return { errors: [], zones, totalPages: info.total_pages as number };
}
export function validateStagingRoutesResponse(payload: unknown, workerName = 'nova-hosting-stg'): string[] {
  const result = getResult(payload);
  if (!result || !Array.isArray(result)) return ['Cloudflare Worker Routes GET response is missing result array.'];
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
