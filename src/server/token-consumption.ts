import crypto from 'node:crypto';

/** used_at/verified_at stores an ISO timestamp plus a unique per-request UUID. */
export function createTokenConsumeMarker(): string {
  return `${new Date().toISOString()}#${crypto.randomUUID()}`;
}
