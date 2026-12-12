import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';

const postgresAvailable = Boolean(process.env.NOVA_TEST_PGHOST);

function createPostgresClient(database = 'nova'): Client {
  return new Client({
    host: process.env.NOVA_TEST_PGHOST,
    port: Number(process.env.NOVA_TEST_PGPORT ?? 5432),
    user: process.env.NOVA_TEST_PGUSER ?? 'postgres',
    password: process.env.NOVA_TEST_PGPASSWORD ?? 'nova-test',
    database,
    connectionTimeoutMillis: 5_000,
  });
}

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

test('PostgreSQL 0003 migration upgrades an existing nonce schema and is repeatable', {
  skip: !postgresAvailable,
}, async () => {
  const migration = fs.readFileSync(
    path.resolve(process.cwd(), 'database/postgres/migrations/0003_postgres_agent_nonces.sql'),
    'utf8',
  );
  const schema = fs.readFileSync(
    path.resolve(process.cwd(), 'database/schema.postgres.sql'),
    'utf8',
  );
  const client = createPostgresClient();

  await client.connect();
  try {
    await client.query(`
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

    await client.query(migration);

    const firstUpgrade = await client.query(`
      SELECT node_code, expires_at IS NOT NULL AS has_expiry
      FROM agent_nonces
      WHERE nonce = 'existing-nonce';
    `);
    assert.deepEqual(firstUpgrade.rows[0], {
      node_code: 'node-existing',
      has_expiry: true,
    });

    await client.query(`
      INSERT INTO agent_nonces (nonce, node_code, expires_at)
      VALUES ('heartbeat-nonce', 'node-existing', NOW() + INTERVAL '10 minutes')
      ON CONFLICT (nonce) DO NOTHING;
    `);
    await client.query(`
      INSERT INTO agent_nonces (nonce, node_code, expires_at)
      VALUES ('heartbeat-nonce', 'node-existing', NOW() + INTERVAL '10 minutes')
      ON CONFLICT (nonce) DO NOTHING;
    `);
    const duplicateCount = await client.query(`
      SELECT count(*)::int AS nonce_count
      FROM agent_nonces
      WHERE nonce = 'heartbeat-nonce';
    `);
    assert.equal(duplicateCount.rows[0].nonce_count, 1);

    await client.query(migration);
    const repeatStatus = await client.query(`
      SELECT count(*)::int AS migration_count
      FROM postgres_schema_migrations
      WHERE name = '0003_postgres_agent_nonces';
    `);
    assert.equal(repeatStatus.rows[0].migration_count, 1);

    await client.query('CREATE DATABASE nova_clean');
    const cleanClient = createPostgresClient('nova_clean');
    await cleanClient.connect();
    try {
      await cleanClient.query(schema);
      await cleanClient.query(migration);
      await cleanClient.query(migration);
      const cleanNonceInsert = await cleanClient.query(`
        INSERT INTO agent_nonces (nonce, node_code, expires_at)
        VALUES ('new-heartbeat-nonce', 'node-01', NOW() + INTERVAL '10 minutes')
        ON CONFLICT (nonce) DO NOTHING
        RETURNING nonce, node_code;
      `);
      assert.deepEqual(cleanNonceInsert.rows[0], {
        nonce: 'new-heartbeat-nonce',
        node_code: 'node-01',
      });
    } finally {
      await cleanClient.end();
    }
  } finally {
    try {
      await client.query('DROP DATABASE IF EXISTS nova_clean WITH (FORCE)');
    } catch {
      // Cleanup is best-effort for this disposable CI database.
    }
    await client.end();
  }
});
