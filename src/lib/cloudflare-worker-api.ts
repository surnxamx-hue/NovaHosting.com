type ApiEnvelope = {
  success?: boolean;
  result?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * Cloudflare's GA Workers Version API returns bindings at result.bindings.
 * GET /accounts/:account/workers/workers/:worker/versions/:version
 */
export function getWorkerVersionBindings(payload: unknown): unknown {
  return asRecord(asRecord(payload)?.result)?.bindings;
}

/**
 * Cloudflare's legacy Script Settings API returns bindings at result.bindings.
 * GET /accounts/:account/workers/scripts/:script/settings
 */
export function getScriptSettingsBindings(payload: unknown): unknown {
  return asRecord(asRecord(payload)?.result)?.bindings;
}

export function buildWorkerVersionUrl(accountId: string, workerName: string, versionId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/workers/${encodeURIComponent(workerName)}/versions/${encodeURIComponent(versionId)}`;
}

export function buildScriptSettingsUrl(accountId: string, scriptName: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(scriptName)}/settings`;
}

export function cloudflareRequestSucceeded(payload: unknown): boolean {
  return (asRecord(payload) as ApiEnvelope | undefined)?.success === true;
}
