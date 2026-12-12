type ApiEnvelope = {
  success?: boolean;
  result?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** GA Workers Version API returns bindings at result.bindings. */
export function getWorkerVersionBindings(payload: unknown): unknown {
  return asRecord(asRecord(payload)?.result)?.bindings;
}

export function buildWorkerVersionUrl(accountId: string, workerName: string, versionId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/workers/${encodeURIComponent(workerName)}/versions/${encodeURIComponent(versionId)}`;
}

export function cloudflareRequestSucceeded(payload: unknown): boolean {
  return (asRecord(payload) as ApiEnvelope | undefined)?.success === true;
}
