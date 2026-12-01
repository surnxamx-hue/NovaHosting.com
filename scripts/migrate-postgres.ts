/**
 * Apply Postgres schema + seed to DATABASE_URL.
 *
 * Usage:
 *   DATABASE_URL="postgres://..." npx tsx scripts/migrate-postgres.ts
 */
import 'dotenv/config';
import { initPostgresSchemaAndSeed, closePool, isPostgres } from '../src/server/pg';

async function main() {
  if (!isPostgres) {
    console.error('DATABASE_URL (or POSTGRES_URL) is not set.');
    process.exit(1);
  }
  console.log('Connecting and applying schema...');
  await initPostgresSchemaAndSeed();
  await closePool();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
