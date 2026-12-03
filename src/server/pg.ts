/**
 * PostgreSQL connection layer for NOVA Control Plane.
 * Activated when DATABASE_URL (or POSTGRES_URL) is set.
 */
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getPostgresConnectionConfig } from './postgres-tls';

const { Pool } = pg;

const connectionString =
  process.env.DATABASE_URL?.trim() ||
  process.env.POSTGRES_URL?.trim() ||
  process.env.POSTGRES_PRISMA_URL?.trim() ||
  '';

export const isPostgres = Boolean(connectionString);

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!isPostgres) {
    throw new Error('DATABASE_URL is not configured.');
  }
  if (!pool) {
    const postgresConfig = getPostgresConnectionConfig(connectionString);
    pool = new Pool({
      ...postgresConfig,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    });
    pool.on('error', (err) => {
      console.error('[pg] unexpected pool error', err);
    });
  }
  return pool;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function queryOne<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<T | undefined> {
  const res = await query<T>(text, params);
  return res.rows[0];
}

export async function queryAll<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<T[]> {
  const res = await query<T>(text, params);
  return res.rows;
}

/** Run a multi-statement SQL file (schema). */
export async function runSqlFile(filePath: string): Promise<void> {
  const sql = fs.readFileSync(filePath, 'utf8');
  await getPool().query(sql);
}

export async function initPostgresSchemaAndSeed(): Promise<void> {
  const schemaPath = path.resolve(process.cwd(), 'database/schema.postgres.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Postgres schema not found at ${schemaPath}`);
  }

  // Enable pgcrypto / uuid if available (Prisma Postgres usually has gen_random_uuid)
  try {
    await query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
  } catch {
    // ignore if not permitted
  }

  await runSqlFile(schemaPath);

  const migrationPath = path.resolve(process.cwd(), 'database/postgres/migrations/0003_postgres_agent_nonces.sql');
  if (fs.existsSync(migrationPath)) {
    await runSqlFile(migrationPath);
  }

  // ---- Seed (idempotent) ----
  const rolesCount = await queryOne<{ c: string }>('SELECT COUNT(*)::text AS c FROM roles');
  if (Number(rolesCount?.c || 0) === 0) {
    await query(
      `INSERT INTO roles (name, description) VALUES
        ('super_admin', 'Full platform control'),
        ('admin', 'Operations and support'),
        ('customer', 'End-user customer')`,
    );
    await query(
      `INSERT INTO permissions (code, description) VALUES
        ('manage_users', 'Create and manage users'),
        ('manage_nodes', 'Manage server nodes'),
        ('manage_billing', 'Manage billing and plans'),
        ('view_audit', 'View activity logs'),
        ('manage_tickets', 'Handle support tickets')`,
    );
  }

  const plansCount = await queryOne<{ c: string }>('SELECT COUNT(*)::text AS c FROM hosting_plans');
  if (Number(plansCount?.c || 0) === 0) {
    await query(
      `INSERT INTO hosting_plans
        (slug, name, tagline, tier_type, disk_mb, bandwidth_mb, max_websites, max_databases, max_domains, max_subdomains, monthly_price_thb, annual_price_thb, php_version, is_active)
       VALUES
        ('free', 'Free Starter', 'เริ่มต้นฟรีสำหรับเว็บเล็ก', 'free', 1024, 10240, 1, 1, 1, 3, 0, 0, '8.3', true),
        ('starter', 'Starter', 'เหมาะกับเว็บส่วนตัวและบล็อก', 'premium', 5120, 51200, 3, 3, 3, 10, 99, 990, '8.3', true),
        ('business', 'Business', 'ธุรกิจขนาดเล็ก-กลาง', 'premium', 20480, 204800, 10, 10, 10, 30, 299, 2990, '8.3', true),
        ('premium', 'Premium', 'ประสิทธิภาพสูง พื้นที่มาก', 'premium', 51200, 512000, 25, 25, 25, 50, 599, 5990, '8.3', true)`,
    );
  }

  const nodesCount = await queryOne<{ c: string }>('SELECT COUNT(*)::text AS c FROM server_nodes');
  if (Number(nodesCount?.c || 0) === 0) {
    await query(
      `INSERT INTO server_nodes
        (node_code, name, hostname, ip_address, region, status, total_disk_mb, used_disk_mb, total_ram_mb, used_ram_mb, vram_mb, used_vram_mb, max_accounts, active_accounts, is_local_host, weight)
       VALUES
        ('node-01', 'Bangkok Primary Node 01 (652 GB NVMe)', 'node-01.novahost.cloud', '103.214.112.14', 'ap-southeast-1', 'online', 667648, 512, 2048, 256, 65536, 128, 200, 0, true, 100)`,
    );
  }

  const dnsCount = await queryOne<{ c: string }>('SELECT COUNT(*)::text AS c FROM dns_providers');
  if (Number(dnsCount?.c || 0) === 0) {
    await query(
      `INSERT INTO dns_providers (name, provider_type, is_default) VALUES ('Cloudflare', 'cloudflare', true)`,
    );
  }

  const settingsCount = await queryOne<{ c: string }>('SELECT COUNT(*)::text AS c FROM system_settings');
  if (Number(settingsCount?.c || 0) === 0) {
    const defaults: [string, string][] = [
      ['registration_enabled', '1'],
      ['free_hosting_enabled', '1'],
      ['maintenance_mode', '0'],
      ['default_locale', 'th'],
      ['platform_name', 'NOVA Hosting'],
    ];
    for (const [k, v] of defaults) {
      await query(
        `INSERT INTO system_settings (setting_key, setting_value) VALUES ($1, $2)
         ON CONFLICT (setting_key) DO NOTHING`,
        [k, v],
      );
    }
  }

  console.log('[pg] Schema + seed applied successfully.');
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

// ---- Crypto helpers (same as SQLite version) ----
const SERVER_SECRET =
  process.env.NOVA_SESSION_SECRET?.trim() ||
  crypto.randomBytes(32).toString('hex');

export function getServerSecret(): string {
  return SERVER_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}
