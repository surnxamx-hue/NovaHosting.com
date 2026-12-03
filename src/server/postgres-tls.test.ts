import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { getPostgresConnectionConfig } from './postgres-tls';

test('remote PostgreSQL connections require certificate verification', () => {
  const config = getPostgresConnectionConfig('postgres://db.example.test/app', {
    NODE_ENV: 'production',
  });

  assert.equal(config.ssl?.rejectUnauthorized, true);
  assert.equal(config.ssl?.checkServerIdentity, undefined);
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
  assert.equal(sanitized.ssl?.rejectUnauthorized, true);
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
});
