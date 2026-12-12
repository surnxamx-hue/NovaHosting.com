import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('PostgreSQL schema and migration keep heartbeat nonce fields compatible', () => {
  const schema = fs.readFileSync(
    path.resolve(process.cwd(), 'database/schema.postgres.sql'),
    'utf8',
  );
  const migration = fs.readFileSync(
    path.resolve(process.cwd(), 'database/postgres/migrations/0003_postgres_agent_nonces.sql'),
    'utf8',
  );

  assert.match(schema, /nonce VARCHAR\(200\) PRIMARY KEY/);
  assert.match(schema, /node_code VARCHAR\(60\) NOT NULL/);
  assert.match(schema, /expires_at TIMESTAMPTZ NOT NULL/);
  assert.match(schema, /idx_agent_nonces_expires/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS node_code/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS expires_at/);
  assert.match(migration, /ALTER COLUMN nonce TYPE VARCHAR\(200\)/);
  assert.match(migration, /0003_postgres_agent_nonces/);
});

test('PostgreSQL 0003 migration upgrades an existing nonce schema and is repeatable', (t) => {
  const containerName = `nova-pg-migration-${process.pid}`;
  const migration = fs.readFileSync(
    path.resolve(process.cwd(), 'database/postgres/migrations/0003_postgres_agent_nonces.sql'),
    'utf8',
  );

  try {
    execFileSync('docker', ['rm', '-f', containerName], { stdio: 'ignore' });
  } catch {
    // Container is not present before the test starts.
  }

  try {
    try {
      execFileSync('docker', [
        'run', '-d',
        '--name', containerName,
        '-e', 'POSTGRES_PASSWORD=nova-test',
        '-e', 'POSTGRES_DB=nova',
        'postgres:16-alpine',
      ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      const dockerError = error as NodeJS.ErrnoException & {
        status?: number | null;
        stderr?: string | Buffer | null;
      };
      const exitCode = dockerError.status ?? 'unavailable';
      const stderr = Buffer.isBuffer(dockerError.stderr)
        ? dockerError.stderr.toString('utf8').trim()
        : String(dockerError.stderr ?? '').trim();
      const reason = stderr || dockerError.message || String(error);
      console.error(
        `[postgres-migration] Integration test skipped: docker run could not create the PostgreSQL container. Exit code: ${exitCode}. stderr: ${reason}`,
      );
      t.skip(`Docker container creation failed (exit code ${exitCode}): ${reason}`);
      return;
    }

    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        execFileSync('docker', [
          'exec', containerName,
          'pg_isready', '-U', 'postgres', '-d', 'nova',
        ], { stdio: 'ignore' });
        ready = true;
        break;
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      }
    }
    assert.equal(ready, true, 'PostgreSQL test container did not become ready');

    const psql = (sql: string, database = 'nova') => {
      let lastError: unknown;
      for (let attempt = 0; attempt < 20; attempt++) {
        try {
          return execFileSync('docker', [
            'exec', '-i', containerName,
            'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database,
          ], { input: sql, encoding: 'utf8' });
        } catch (error) {
          lastError = error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
        }
      }
      throw lastError;
    };

    psql(`
      CREATE TABLE server_nodes (
        id SERIAL PRIMARY KEY,
        node_code VARCHAR(60) NOT NULL UNIQUE
      );
      CREATE TABLE agent_nonces (
        nonce VARCHAR(64) PRIMARY KEY,
        node_id INT REFERENCES server_nodes(id) ON DELETE CASCADE,
        used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      INSERT INTO server_nodes (node_code) VALUES ('node-existing');
      INSERT INTO agent_nonces (nonce, node_id)
      VALUES ('existing-nonce', 1);
    `);

    psql(migration);

    const firstUpgrade = psql(`
      SELECT node_code, expires_at IS NOT NULL AS has_expiry
      FROM agent_nonces
      WHERE nonce = 'existing-nonce';
    `);
    assert.match(firstUpgrade, /node-existing\s+\|\s+t/);

    psql(`
      INSERT INTO agent_nonces (nonce, node_code, expires_at)
      VALUES ('heartbeat-nonce', 'node-existing', NOW() + INTERVAL '10 minutes')
      ON CONFLICT (nonce) DO NOTHING;
    `);
    psql(`
      INSERT INTO agent_nonces (nonce, node_code, expires_at)
      VALUES ('heartbeat-nonce', 'node-existing', NOW() + INTERVAL '10 minutes')
      ON CONFLICT (nonce) DO NOTHING;
    `);
    const duplicateCount = psql(`
      SELECT count(*) AS nonce_count
      FROM agent_nonces
      WHERE nonce = 'heartbeat-nonce';
    `);
    assert.match(duplicateCount, /1/);

    psql(migration);
    const repeatStatus = psql(`
      SELECT count(*) AS migration_count
      FROM postgres_schema_migrations
      WHERE name = '0003_postgres_agent_nonces';
    `);
    assert.match(repeatStatus, /1/);

    psql('CREATE DATABASE nova_clean');
    const cleanSchema = fs.readFileSync(
      path.resolve(process.cwd(), 'database/schema.postgres.sql'),
      'utf8',
    );
    psql(cleanSchema, 'nova_clean');
    psql(migration, 'nova_clean');
    psql(migration, 'nova_clean');
    const cleanNonceInsert = psql(`
      INSERT INTO agent_nonces (nonce, node_code, expires_at)
      VALUES ('new-heartbeat-nonce', 'node-01', NOW() + INTERVAL '10 minutes')
      ON CONFLICT (nonce) DO NOTHING
      RETURNING nonce, node_code;
    `, 'nova_clean');
    assert.match(cleanNonceInsert, /new-heartbeat-nonce\s+\|\s+node-01/);
  } finally {
    try {
      execFileSync('docker', ['rm', '-f', containerName], { stdio: 'ignore' });
    } catch {
      // Cleanup is best-effort for a disposable test container.
    }
  }
});
