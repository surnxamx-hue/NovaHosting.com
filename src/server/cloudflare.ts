import dns from 'node:dns/promises';
import { db, decryptSecret } from './db';

export interface CloudflareRecordPayload {
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied?: boolean;
  priority?: number;
}

export interface CloudflareSyncResult {
  synced: boolean;
  mode: 'cloudflare_live' | 'local_store';
  cloudflareRecordId?: string;
  error?: string;
}

function getConfiguredCloudflareToken(): { token: string | null; defaultZoneId: string | null } {
  const row = db
    .prepare("SELECT encrypted_api_token, default_zone_id, is_configured FROM dns_providers WHERE provider_name = 'cloudflare'")
    .get() as { encrypted_api_token: string | null; default_zone_id: string | null; is_configured: number } | undefined;

  if (!row || !row.is_configured || !row.encrypted_api_token) {
    return { token: null, defaultZoneId: row?.default_zone_id ?? null };
  }
  try {
    return {
      token: decryptSecret(row.encrypted_api_token),
      defaultZoneId: row.default_zone_id,
    };
  } catch {
    return { token: null, defaultZoneId: null };
  }
}

async function callCloudflareApi<T>(
  method: string,
  endpoint: string,
  token: string,
  body?: unknown
): Promise<{ success: boolean; result?: T; errors?: Array<{ message: string }> }> {
  let lastErr = 'Unknown Cloudflare error';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://api.cloudflare.com/client/v4${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(8000),
      });
      const data = (await res.json()) as {
        success: boolean;
        result?: T;
        errors?: Array<{ message: string }>;
      };
      if (data.success) return data;
      lastErr = data.errors?.[0]?.message || `HTTP ${res.status}`;
      if (res.status >= 400 && res.status < 500) break; // do not retry client errors
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Network error calling Cloudflare API';
    }
  }
  return { success: false, errors: [{ message: lastErr }] };
}

export async function verifyCloudflareCredentials(token: string, zoneId?: string): Promise<{
  ok: boolean;
  message: string;
  zoneName?: string;
}> {
  const verifyTokenRes = await callCloudflareApi<{ id: string; status: string }>(
    'GET',
    '/user/tokens/verify',
    token
  );
  if (!verifyTokenRes.success) {
    return {
      ok: false,
      message: verifyTokenRes.errors?.[0]?.message || 'Cloudflare API token verification failed.',
    };
  }
  if (zoneId) {
    const zoneRes = await callCloudflareApi<{ id: string; name: string; status: string }>(
      'GET',
      `/zones/${encodeURIComponent(zoneId)}`,
      token
    );
    if (!zoneRes.success) {
      return {
        ok: false,
        message: zoneRes.errors?.[0]?.message || 'Token valid, but zone ownership check failed.',
      };
    }
    return {
      ok: true,
      message: `Verified token and zone ${zoneRes.result?.name} (${zoneRes.result?.status})`,
      zoneName: zoneRes.result?.name,
    };
  }
  return { ok: true, message: 'Cloudflare API token verified (active).' };
}

export async function syncDnsRecordToCloudflare(
  action: 'create' | 'update' | 'delete',
  zoneId: string | null,
  cloudflareRecordId: string | null,
  payload?: CloudflareRecordPayload
): Promise<CloudflareSyncResult> {
  const { token, defaultZoneId } = getConfiguredCloudflareToken();
  const targetZone = zoneId || defaultZoneId;

  if (!token || !targetZone) {
    return { synced: false, mode: 'local_store' };
  }

  if (action === 'create' && payload) {
    const res = await callCloudflareApi<{ id: string }>(
      'POST',
      `/zones/${encodeURIComponent(targetZone)}/dns_records`,
      token,
      {
        type: payload.type,
        name: payload.name,
        content: payload.content,
        ttl: payload.ttl,
        proxied: payload.proxied ?? false,
        ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
      }
    );
    if (!res.success) {
      return { synced: false, mode: 'cloudflare_live', error: res.errors?.[0]?.message };
    }
    return { synced: true, mode: 'cloudflare_live', cloudflareRecordId: res.result?.id };
  }

  if (action === 'update' && cloudflareRecordId && payload) {
    const res = await callCloudflareApi<{ id: string }>(
      'PATCH',
      `/zones/${encodeURIComponent(targetZone)}/dns_records/${encodeURIComponent(cloudflareRecordId)}`,
      token,
      {
        type: payload.type,
        name: payload.name,
        content: payload.content,
        ttl: payload.ttl,
        proxied: payload.proxied ?? false,
        ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
      }
    );
    if (!res.success) {
      return { synced: false, mode: 'cloudflare_live', error: res.errors?.[0]?.message };
    }
    return { synced: true, mode: 'cloudflare_live', cloudflareRecordId: res.result?.id };
  }

  if (action === 'delete' && cloudflareRecordId) {
    const res = await callCloudflareApi<{ id: string }>(
      'DELETE',
      `/zones/${encodeURIComponent(targetZone)}/dns_records/${encodeURIComponent(cloudflareRecordId)}`,
      token
    );
    if (!res.success) {
      return { synced: false, mode: 'cloudflare_live', error: res.errors?.[0]?.message };
    }
    return { synced: true, mode: 'cloudflare_live', cloudflareRecordId };
  }

  return { synced: false, mode: 'local_store' };
}

export async function listCloudflareZones(): Promise<{
  ok: boolean;
  zones: Array<{ id: string; name: string; status: string }>;
  error?: string;
}> {
  const { token } = getConfiguredCloudflareToken();
  if (!token) {
    return { ok: false, zones: [], error: 'Cloudflare API token not configured.' };
  }
  const res = await callCloudflareApi<Array<{ id: string; name: string; status: string }>>(
    'GET',
    '/zones?per_page=50',
    token
  );
  if (!res.success) {
    return { ok: false, zones: [], error: res.errors?.[0]?.message || 'Failed to fetch zones.' };
  }
  return { ok: true, zones: res.result || [] };
}

export async function checkDnsPropagation(domainName: string): Promise<{
  domain: string;
  checkedAt: string;
  aRecords: string[];
  nsRecords: string[];
  mxRecords: Array<{ exchange: string; priority: number }>;
  txtRecords: string[][];
  verifyTxtRecords: string[][];
  resolvable: boolean;
}> {
  const clean = domainName.trim().toLowerCase();
  const [aRes, nsRes, mxRes, txtRes, verifyTxtRes] = await Promise.allSettled([
    dns.resolve4(clean),
    dns.resolveNs(clean),
    dns.resolveMx(clean),
    dns.resolveTxt(clean),
    dns.resolveTxt(`_nova-verify.${clean}`),
  ]);

  const aRecords = aRes.status === 'fulfilled' ? aRes.value : [];
  const nsRecords = nsRes.status === 'fulfilled' ? nsRes.value : [];
  const mxRecords = mxRes.status === 'fulfilled' ? mxRes.value : [];
  const txtRecords = txtRes.status === 'fulfilled' ? txtRes.value : [];
  const verifyTxtRecords = verifyTxtRes.status === 'fulfilled' ? verifyTxtRes.value : [];

  return {
    domain: clean,
    checkedAt: new Date().toISOString(),
    aRecords,
    nsRecords,
    mxRecords,
    txtRecords,
    verifyTxtRecords,
    resolvable: aRecords.length > 0 || nsRecords.length > 0,
  };
}

