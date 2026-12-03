import fs from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const TLS_CONNECTION_PARAMETERS = new Set(['ssl', 'sslmode', 'sslrootcert', 'uselibpqcompat']);

export function getPostgresConnectionConfig(
  connectionString: string,
  environment: NodeJS.ProcessEnv = process.env,
): { connectionString: string; ssl: ConnectionOptions | undefined } {
  const parsed = new URL(connectionString);
  const hostParams = parsed.searchParams.getAll('host');
  const hostname = (hostParams[hostParams.length - 1] || parsed.hostname || environment.PGHOST || 'localhost')
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  const isLocal = LOCAL_HOSTS.has(hostname);
  const allowLocalPlaintext = isLocal && environment.NODE_ENV !== 'production';
  const sslModes = parsed.searchParams.getAll('sslmode').map((value) => value.trim().toLowerCase());
  const sslValues = parsed.searchParams.getAll('ssl').map((value) => value.trim().toLowerCase());
  const caPath =
    environment.PGSSLROOTCERT?.trim() ||
    parsed.searchParams.get('sslrootcert')?.trim() ||
    '';

  if (sslModes.includes('no-verify')) {
    throw new Error('PostgreSQL sslmode=no-verify is not allowed.');
  }

  const tlsDisabled =
    sslModes.includes('disable') ||
    sslValues.some((value) => ['false', '0', 'off', 'no'].includes(value));
  if (tlsDisabled && !allowLocalPlaintext) {
    throw new Error('TLS cannot be disabled for remote or production PostgreSQL connections.');
  }

  const ssl = allowLocalPlaintext && tlsDisabled
    ? undefined
    : allowLocalPlaintext && sslModes.length === 0 && sslValues.length === 0 && !caPath
      ? undefined
      : {
          rejectUnauthorized: true,
          ...(caPath ? { ca: fs.readFileSync(caPath, 'utf8') } : {}),
        };

  for (const parameter of Array.from(parsed.searchParams.keys())) {
    if (TLS_CONNECTION_PARAMETERS.has(parameter.toLowerCase())) {
      parsed.searchParams.delete(parameter);
    }
  }

  return { connectionString: parsed.toString(), ssl };
}
