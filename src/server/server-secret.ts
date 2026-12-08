export function resolveServerSecret(
  configuredSecret: string | undefined,
  requireConfigured: boolean,
  createFallback: () => string,
): string {
  const secret = configuredSecret?.trim();

  if (!secret) {
    if (requireConfigured) {
      throw new Error(
        'NOVA_SESSION_SECRET is required for the D1 runtime; refusing to use an ephemeral secret.',
      );
    }
    return createFallback();
  }

  if (requireConfigured && new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error('NOVA_SESSION_SECRET must be at least 32 bytes for the D1 runtime.');
  }

  return secret;
}
