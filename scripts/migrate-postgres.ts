/**
 * Apply Postgres schema + seed to DATABASE_URL.
 *
 * Usage:
 *   DATABASE_URL="postgres://..." npx tsx scripts/migrate-postgres.ts
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { initPostgresSchemaAndSeed, closePool, isPostgres, query } from '../src/server/pg';

async function main() {
  if (!isPostgres) {
    console.error('DATABASE_URL (or POSTGRES_URL) is not set.');
    process.exit(1);
  }
  console.log('Connecting and applying schema...');
  await initPostgresSchemaAndSeed();
  const migrationPath = path.resolve(process.cwd(), 'database/postgres/migrations/0003_postgres_agent_nonces.sql');
  if (fs.existsSync(migrationPath)) {
    await query(fs.readFileSync(migrationPath, 'utf8'));
  }
  const status = await query<{ name: string }>(
    'SELECT name FROM postgres_schema_migrations WHERE name = $1',
    ['0003_postgres_agent_nonces'],
  );
  if (status.rows.length !== 1) {
    throw new Error('PostgreSQL migration 0003 was not recorded.');
  }
  await closePool();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
