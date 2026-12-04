export type OriginCheckReason = 'invalid-origin' | 'cross-origin';

export interface OriginCheckInput {
  method: string;
  origin?: string | null;
  host?: string | null;
  appUrl?: string | null;
}

export type OriginCheckResult =
  | { allowed: true }
  | { allowed: false; reason: OriginCheckReason };

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function evaluateOrigin(input: OriginCheckInput): OriginCheckResult {
  const method = (input.method || '').toUpperCase();
  if (SAFE_METHODS.has(method)) {
    return { allowed: true };
  }

  const { origin, host } = input;
  if (!origin || !host) {
    return { allowed: true };
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return { allowed: false, reason: 'invalid-origin' };
  }

  let configuredAppHost: string | null = null;
  if (input.appUrl) {
    try {
      configuredAppHost = new URL(input.appUrl).host;
    } catch {
      return { allowed: false, reason: 'invalid-origin' };
    }
  }

  if (originHost !== host && originHost !== configuredAppHost) {
    return { allowed: false, reason: 'cross-origin' };
  }

  return { allowed: true };
}
