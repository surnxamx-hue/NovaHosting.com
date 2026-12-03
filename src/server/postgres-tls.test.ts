import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import pg from 'pg';
import { getPostgresConnectionConfig } from './postgres-tls';

function getEffectivePgConnectionParameters(client: pg.Client): {
  host: string;
  ssl?: boolean | tls.ConnectionOptions;
} {
  const parameters = Reflect.get(client, 'connectionParameters');
  if (!parameters || typeof parameters !== 'object') {
    throw new Error('pg Client did not expose parsed connection parameters.');
  }
  return parameters as { host: string; ssl?: boolean | tls.ConnectionOptions };
}

test('remote PostgreSQL connections require certificate verification', () => {
  const config = getPostgresConnectionConfig('postgres://db.example.test/app', {
    NODE_ENV: 'production',
  });

  assert.equal(config.ssl?.rejectUnauthorized, true);
  assert.equal(config.ssl?.checkServerIdentity, undefined);
  const hostOverride = getPostgresConnectionConfig(
    'postgres://localhost/app?host=localhost&host=remote.example.test',
  );
  const effectiveClient = new pg.Client(hostOverride);
  const effectiveParameters = getEffectivePgConnectionParameters(effectiveClient);
  assert.equal(effectiveParameters.host, 'remote.example.test');
  const effectiveSsl = effectiveParameters.ssl;
  assert.ok(effectiveSsl && typeof effectiveSsl === 'object');
  assert.equal(effectiveSsl.rejectUnauthorized, true);
  const localOverride = getPostgresConnectionConfig('postgres://db.example.test/app?host=localhost');
  assert.equal(getEffectivePgConnectionParameters(new pg.Client(localOverride)).ssl, false);

  const hostnameMismatch = tls.checkServerIdentity('db.example.test', {
    subject: { CN: 'other.example.test' },
    subjectaltname: '',
  } as tls.PeerCertificate);
  assert.ok(hostnameMismatch instanceof Error);

  for (const tlsOverride of ['ssl=false', 'ssl=0', 'sslmode=disable']) {
    assert.throws(
      () => getPostgresConnectionConfig(`postgres://db.example.test/app?${tlsOverride}`),
      /TLS cannot be disabled/,
    );
  }
  assert.throws(
    () => getPostgresConnectionConfig('postgres://db.example.test/app?sslmode=no-verify'),
    /sslmode=no-verify is not allowed/,
  );
  const sanitized = getPostgresConnectionConfig(
    'postgres://db.example.test/app?sslmode=verify-ca&ssl=true',
  );
  assert.equal(new URL(sanitized.connectionString).searchParams.has('sslmode'), false);
  assert.equal(new URL(sanitized.connectionString).searchParams.has('ssl'), false);
  const sanitizedClient = new pg.Client(sanitized);
  const sanitizedSsl = getEffectivePgConnectionParameters(sanitizedClient).ssl;
  assert.ok(sanitizedSsl && typeof sanitizedSsl === 'object');
  assert.equal(sanitizedSsl.rejectUnauthorized, true);

  const previousPgHost = process.env.PGHOST;
  try {
    process.env.PGHOST = 'db-from-env.example.test';
    const envHostConfig = getPostgresConnectionConfig('postgres:///app');
    const envHostClient = new pg.Client(envHostConfig);
    const envHostParameters = getEffectivePgConnectionParameters(envHostClient);
    assert.equal(envHostParameters.host, 'db-from-env.example.test');
    assert.ok(envHostParameters.ssl && typeof envHostParameters.ssl === 'object');
    assert.equal(envHostParameters.ssl.rejectUnauthorized, true);
  } finally {
    if (previousPgHost === undefined) delete process.env.PGHOST;
    else process.env.PGHOST = previousPgHost;
  }
});

test('PostgreSQL TLS loads the configured CA certificate', () => {
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-pg-ca-'));
  const caPath = path.join(certDir, 'root-ca.pem');
  const ca = `-----BEGIN CERTIFICATE-----\n${crypto.randomBytes(24).toString('base64')}\n-----END CERTIFICATE-----\n`;
  fs.writeFileSync(caPath, ca, { mode: 0o600 });

  try {
    const config = getPostgresConnectionConfig('postgres://db.example.test/app', {
      PGSSLROOTCERT: caPath,
    });
    assert.equal(config.ssl?.rejectUnauthorized, true);
    assert.equal(config.ssl?.ca, ca);
  } finally {
    fs.rmSync(certDir, { recursive: true, force: true });
  }
});

test('effective pg TLS settings trust a custom CA and reject invalid or mismatched certificates', async () => {
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-pg-handshake-'));
  const certPath = path.join(certDir, 'server.pem');
  const keyPath = path.join(certDir, 'server-key.pem');
  let server: tls.Server | undefined;

  try {
    execFileSync('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-subj',
      '/CN=localhost',
      '-addext',
      'basicConstraints=critical,CA:TRUE',
      '-addext',
      'subjectAltName=DNS:localhost',
    ], { stdio: 'ignore' });

    server = tls.createServer({
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
    }, (socket) => socket.end());
    await new Promise<void>((resolve, reject) => {
      server?.once('error', reject);
      server?.listen(0, resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');

    const trustedClient = new pg.Client(getPostgresConnectionConfig(
      'postgres://db.example.test/app',
      { PGSSLROOTCERT: certPath },
    ));
    const trustedSsl = getEffectivePgConnectionParameters(trustedClient).ssl;
    assert.ok(trustedSsl && typeof trustedSsl === 'object');
    assert.equal(trustedSsl.rejectUnauthorized, true);

    const connect = (host: string, ssl: tls.ConnectionOptions) => new Promise<void>((resolve, reject) => {
      const socket = tls.connect({ ...ssl, host, port: address.port }, () => {
        socket.end();
        resolve();
      });
      socket.once('error', reject);
    });

    await connect('localhost', trustedSsl);
    await assert.rejects(
      connect('127.0.0.1', trustedSsl),
      (error: NodeJS.ErrnoException) => error.code === 'ERR_TLS_CERT_ALTNAME_INVALID',
    );

    const untrustedClient = new pg.Client(getPostgresConnectionConfig('postgres://db.example.test/app'));
    const untrustedSsl = getEffectivePgConnectionParameters(untrustedClient).ssl;
    assert.ok(untrustedSsl && typeof untrustedSsl === 'object');
    await assert.rejects(
      connect('localhost', untrustedSsl),
      (error: NodeJS.ErrnoException) => error.code === 'DEPTH_ZERO_SELF_SIGNED_CERT',
    );
  } finally {
    if (server?.listening) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    fs.rmSync(certDir, { recursive: true, force: true });
  }
});

test('local PostgreSQL development remains available without TLS, but validates TLS when requested', () => {
  assert.equal(
    getPostgresConnectionConfig('postgres://localhost/app').ssl,
    undefined,
  );
  assert.equal(
    getPostgresConnectionConfig('postgres://localhost/app?sslmode=require').ssl?.rejectUnauthorized,
    true,
  );
  assert.equal(
    getPostgresConnectionConfig('postgres://localhost/app?sslmode=disable').ssl,
    undefined,
  );
  const productionLocal = getPostgresConnectionConfig(
    'postgres://localhost/app',
    { NODE_ENV: 'production' },
  );
  assert.equal(productionLocal.ssl?.rejectUnauthorized, true);
  assert.throws(
    () => getPostgresConnectionConfig(
      'postgres://localhost/app?ssl=false',
      { NODE_ENV: 'production' },
    ),
    /TLS cannot be disabled/,
  );
});
