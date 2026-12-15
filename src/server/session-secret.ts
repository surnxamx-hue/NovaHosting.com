export const MIN_SECRET_LENGTH = 32;

export class MissingSessionSecretError extends Error {
  constructor() {
    super('NOVA_SESSION_SECRET is required. Configure the Worker secret before using session or encryption features.');
    this.name = 'MissingSessionSecretError';
  }
}

export type SecretReader = (name: string) => string | undefined;
export type SecretGenerator = () => string;

export function resolveSessionSecret(read: SecretReader, generate: SecretGenerator): string {
  const configured = read('NOVA_SESSION_SECRET')?.trim();
  if (configured) {
    if (configured.length < MIN_SECRET_LENGTH) {
      console.warn('NOVA_SESSION_SECRET is shorter than the recommended minimum length.');
    }
    return configured;
  }

  if (read('NOVA_ALLOW_EPHEMERAL_SECRET') === '1') {
    console.warn('NOVA_SESSION_SECRET is missing; using an explicitly enabled ephemeral secret.');
    return generate();
  }

  throw new MissingSessionSecretError();
}
