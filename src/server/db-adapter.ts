/**
 * Unified DB adapter for NOVA Control Plane.
 * Postgres when DATABASE_URL is set; otherwise the caller should use SQLite db.ts.
 */
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getD1Database } from './d1-runtime';
import { resolveSessionSecret } from './session-secret';
import { getPostgresConnectionConfig } from './postgres-tls';

const connectionString =
  process.env.DATABASE_URL?.trim() ||
  process.env.POSTGRES_URL?.trim() ||
  process.env.POSTGRES_PRISMA_URL?.trim() ||
  '';

const isD1 = Boolean(getD1Database());
export const isPostgres = Boolean(connectionString);

let pgPool: any = null;
let txClient: any = null;

function loadPg() {
  try {
    const require = createRequire(path.resolve(process.cwd(), 'package.json'));
    return require('pg');
  } catch {
    try {
      const require = createRequire('/tmp/deps/package.json');
      return require('pg');
    } catch {
      const require = createRequire('/tmp/pgtest/package.json');
      return require('pg');
    }
  }
}

export function getPgPool() {
  if (!isPostgres) throw new Error('DATABASE_URL not set');
  if (!pgPool) {
    const pg = loadPg();
    const postgresConfig = getPostgresConnectionConfig(connectionString);
    pgPool = new pg.Pool({
      ...postgresConfig,
      max: 12,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    });
  }
  return pgPool;
}

/** Active query runner: transaction client if open, else pool */
function runner() {
  return txClient || getPgPool();
}

/** Convert SQLite ? placeholders + datetime('now') to Postgres */
export function toPgSql(sql: string): string {
  let n = 0;
  // Boolean columns stored as BOOLEAN in Postgres but queried as 0/1 in original SQLite SQL
  const boolCols = [
    'is_active', 'is_local_host', 'maintenance_mode', 'email_verified', 'two_factor_enabled',
    'remember_me', 'success', 'is_default', 'is_read', 'is_internal_note', 'ssl_enabled',
    'force_https', 'auto_renew', 'verified', 'webhook_verified', 'proxied', 'cancel_at_period_end',
  ];
  let out = sql
    .replace(/datetime\s*\(\s*'now'\s*\)/gi, 'NOW()')
    .replace(/datetime\s*\(\s*"now"\s*\)/gi, 'NOW()')
    .replace(/datetime\s*\(\s*'now'\s*,\s*'-(\d+)\s+minutes'\s*\)/gi, "NOW() - INTERVAL '\$1 minutes'")
    .replace(/datetime\s*\(\s*'now'\s*,\s*'-(\d+)\s+hours'\s*\)/gi, "NOW() - INTERVAL '\$1 hours'")
    .replace(/datetime\s*\(\s*'now'\s*,\s*'-(\d+)\s+days'\s*\)/gi, "NOW() - INTERVAL '\$1 days'");

  for (const col of boolCols) {
    // col = 1 / col = 0  (with optional table alias)
    out = out.replace(new RegExp(`\\b([a-zA-Z_][\\w]*\\.)?${col}\\s*=\\s*1\\b`, 'gi'), `($1${col} = true OR $1${col}::int = 1)`);
    out = out.replace(new RegExp(`\\b([a-zA-Z_][\\w]*\\.)?${col}\\s*=\\s*0\\b`, 'gi'), `($1${col} = false OR $1${col}::int = 0)`);
  }

  // SQLite → Postgres dialect
  out = out.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO');
  // If INSERT OR IGNORE was used, try add ON CONFLICT DO NOTHING when missing
  // (handled per-query below for safety)

  // Boolean literals in SET / VALUES contexts: column = 0/1 already handled.
  // Explicit: ", 0)" or ", 1)" at end of VALUES for email_verified etc — convert common patterns
  out = out.replace(/\bemail_verified\s*,\s*[^)]*?\bVALUES\s*\(([^)]*)\)/gi, (m) => m);
  out = out.replace(/\bemail_verified\)\s*VALUES\s*\(([^)]*),\s*0\s*\)/gi, 'email_verified) VALUES ($1, false)');
  out = out.replace(/\bemail_verified\)\s*VALUES\s*\(([^)]*),\s*1\s*\)/gi, 'email_verified) VALUES ($1, true)');

  // SET col = 0/1 already covered by boolCols loop

  out = out.replace(/\?/g, () => `$${++n}`);
  return out;
}

const DEFAULT_STORAGE_DIR = path.resolve(process.cwd(), 'storage');
const DB_PATH = process.env.NOVA_DB_PATH?.trim()
  ? path.resolve(process.env.NOVA_DB_PATH.trim())
  : path.join(DEFAULT_STORAGE_DIR, 'nova_control_plane.db');
const DATA_DIR = path.dirname(DB_PATH);

export const DB_FILE_PATH = DB_PATH;
export const TENANTS_ROOT = process.env.NOVA_TENANTS_ROOT?.trim()
  ? path.resolve(process.env.NOVA_TENANTS_ROOT.trim())
  : path.join(DATA_DIR, 'tenants');
export const BACKUPS_ROOT = process.env.NOVA_BACKUPS_ROOT?.trim()
  ? path.resolve(process.env.NOVA_BACKUPS_ROOT.trim())
  : path.join(DATA_DIR, 'backups');
export const CERTS_ROOT = process.env.NOVA_CERTS_ROOT?.trim()
  ? path.resolve(process.env.NOVA_CERTS_ROOT.trim())
  : path.join(DATA_DIR, 'certs');

if (!isD1) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(TENANTS_ROOT, { recursive: true });
  fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
  fs.mkdirSync(CERTS_ROOT, { recursive: true });
}

let serverSecret: string | undefined;

export function __resetPostgresServerSecretCacheForTests(): void {
  serverSecret = undefined;
}

export function getServerSecret(): string {
  if (serverSecret !== undefined) return serverSecret;
  const resolved = resolveSessionSecret(
    (name) => process.env[name],
    () => crypto.randomBytes(32).toString('hex'),
  );
  serverSecret = resolved;
  return resolved;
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

export function encryptSecret(plaintext: string): string {
  const key = crypto.createHash('sha256').update(getServerSecret()).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted secret format.');
  const [ivHex, tagHex, dataHex] = parts;
  const key = crypto.createHash('sha256').update(getServerSecret()).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

export async function query<T = any>(
  sql: string,
  params: unknown[] = [],
): Promise<{ rows: T[]; rowCount: number }> {
  const res = await runner().query(toPgSql(sql), params);
  return { rows: res.rows as T[], rowCount: res.rowCount ?? 0 };
}

export async function queryOne<T = any>(
  sql: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  const { rows } = await query<T>(sql, params);
  return rows[0];
}

export async function queryAll<T = any>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const { rows } = await query<T>(sql, params);
  return rows;
}

export async function execute(
  sql: string,
  params: unknown[] = [],
): Promise<{ rowCount: number; lastId?: number }> {
  let pgSql = toPgSql(sql);
  const isInsert = /^\s*INSERT\s+/i.test(sql);
  if (isInsert && !/RETURNING/i.test(sql)) {
    pgSql = pgSql.replace(/;?\s*$/, '') + ' RETURNING id';
  }
  try {
    const res = await runner().query(pgSql, params);
    return {
      rowCount: res.rowCount ?? 0,
      lastId: res.rows?.[0]?.id != null ? Number(res.rows[0].id) : undefined,
    };
  } catch (err: any) {
    if (isInsert && /RETURNING id/i.test(pgSql) && err?.code === '42703') {
      const base = toPgSql(sql);
      const res = await getPgPool().query(base, params);
      return { rowCount: res.rowCount ?? 0 };
    }
    throw err;
  }
}

/** Drop-in style prepare — methods are async */
export function prepare(sql: string) {
  const pgSqlBase = toPgSql(sql);
  return {
    async get<T = any>(...params: unknown[]): Promise<T | undefined> {
      const res = await runner().query(pgSqlBase, params);
      return res.rows[0] as T | undefined;
    },
    async all<T = any>(...params: unknown[]): Promise<T[]> {
      const res = await runner().query(pgSqlBase, params);
      return res.rows as T[];
    },
    async run(
      ...params: unknown[]
    ): Promise<{ changes: number; lastInsertRowid: number }> {
      let pgSql = pgSqlBase;
      const isInsert = /^\s*INSERT\s+/i.test(sql);
      if (isInsert && !/RETURNING/i.test(sql)) {
        pgSql = pgSql.replace(/;?\s*$/, '') + ' RETURNING id';
      }
      try {
        const res = await runner().query(pgSql, params);
        return {
          changes: res.rowCount ?? 0,
          lastInsertRowid:
            res.rows?.[0]?.id != null ? Number(res.rows[0].id) : 0,
        };
      } catch (err: any) {
        // Tables without an `id` column (e.g. user_roles) — retry without RETURNING
        if (isInsert && /RETURNING id/i.test(pgSql) && err?.code === '42703') {
          const res = await runner().query(pgSqlBase, params);
          return { changes: res.rowCount ?? 0, lastInsertRowid: 0 };
        }
        throw err;
      }
    },
  };
}

export async function exec(sql: string): Promise<void> {
  const trimmed = sql.trim().toUpperCase();
  if (trimmed === 'BEGIN' || trimmed === 'BEGIN TRANSACTION') {
    if (txClient) {
      // already in a transaction
      return;
    }
    txClient = await getPgPool().connect();
    await txClient.query('BEGIN');
    return;
  }
  if (trimmed === 'COMMIT') {
    if (!txClient) return;
    try {
      await txClient.query('COMMIT');
    } finally {
      txClient.release();
      txClient = null;
    }
    return;
  }
  if (trimmed === 'ROLLBACK') {
    if (!txClient) return;
    try {
      await txClient.query('ROLLBACK');
    } finally {
      txClient.release();
      txClient = null;
    }
    return;
  }
  await runner().query(toPgSql(sql));
}

export async function closeDb(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
}

export async function getSystemSetting(
  key: string,
  fallback = '',
): Promise<string> {
  const row = await queryOne<{ setting_value: string }>(
    'SELECT setting_value FROM system_settings WHERE setting_key = ?',
    [key],
  );
  return row?.setting_value ?? fallback;
}

export async function setSystemSetting(
  key: string,
  value: string,
): Promise<void> {
  await execute(
    `INSERT INTO system_settings (setting_key, setting_value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT (setting_key) DO UPDATE
     SET setting_value = EXCLUDED.setting_value, updated_at = NOW()`,
    [key, value],
  );
}

export async function initPostgresSchemaAndSeed(): Promise<void> {
  const schemaPath = path.resolve(process.cwd(), 'database/schema.postgres.sql');
  if (fs.existsSync(schemaPath)) {
    try {
      await getPgPool().query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
    } catch {
      /* ignore */
    }
    const sql = fs.readFileSync(schemaPath, 'utf8');
    await getPgPool().query(sql);
    const migrationPath = path.resolve(process.cwd(), 'database/postgres/migrations/0003_postgres_agent_nonces.sql');
    if (fs.existsSync(migrationPath)) {
      await getPgPool().query(fs.readFileSync(migrationPath, 'utf8'));
    }
  }

  const rolesCount = await queryOne<{ c: string }>(
    'SELECT COUNT(*)::text AS c FROM roles',
  );
  if (Number(rolesCount?.c || 0) === 0) {
    await exec(`INSERT INTO roles (name, description) VALUES
      ('super_admin', 'Full platform control'),
      ('admin', 'Operations and support'),
      ('customer', 'End-user customer')`);
  }

  const plansCount = await queryOne<{ c: string }>(
    'SELECT COUNT(*)::text AS c FROM hosting_plans',
  );
  if (Number(plansCount?.c || 0) === 0) {
    await exec(`INSERT INTO hosting_plans
      (slug, name, tagline, tier_type, disk_mb, bandwidth_mb, max_websites, max_databases, max_domains, max_subdomains, monthly_price_thb, annual_price_thb, php_version, is_active)
      VALUES
      ('free', 'Free Starter', 'เริ่มต้นฟรี', 'free', 1024, 10240, 1, 1, 1, 3, 0, 0, '8.3', true),
      ('starter', 'Starter', 'เว็บส่วนตัว', 'premium', 5120, 51200, 3, 3, 3, 10, 99, 990, '8.3', true),
      ('business', 'Business', 'ธุรกิจ', 'premium', 20480, 204800, 10, 10, 10, 30, 299, 2990, '8.3', true),
      ('premium', 'Premium', 'ประสิทธิภาพสูง', 'premium', 51200, 512000, 25, 25, 25, 50, 599, 5990, '8.3', true)`);
  }

  const nodesCount = await queryOne<{ c: string }>(
    'SELECT COUNT(*)::text AS c FROM server_nodes',
  );
  if (Number(nodesCount?.c || 0) === 0) {
    await exec(`INSERT INTO server_nodes
      (node_code, name, hostname, ip_address, region, status, total_disk_mb, used_disk_mb, total_ram_mb, used_ram_mb, vram_mb, used_vram_mb, max_accounts, active_accounts, is_local_host, weight)
      VALUES
      ('node-01', 'Bangkok Primary Node 01 (652 GB NVMe)', 'node-01.novahost.cloud', '103.214.112.14', 'ap-southeast-1', 'online', 667648, 512, 2048, 256, 65536, 128, 200, 0, true, 100)`);
  }

  const dnsCount = await queryOne<{ c: string }>(
    'SELECT COUNT(*)::text AS c FROM dns_providers',
  );
  if (Number(dnsCount?.c || 0) === 0) {
    await exec(
      `INSERT INTO dns_providers (name, provider_type, is_default) VALUES ('Cloudflare', 'cloudflare', true)`,
    );
  }

  const settingsCount = await queryOne<{ c: string }>(
    'SELECT COUNT(*)::text AS c FROM system_settings',
  );
  if (Number(settingsCount?.c || 0) === 0) {
    const defaults: [string, string][] = [
      ['registration_enabled', '1'],
      ['free_hosting_enabled', '1'],
      ['maintenance_mode', '0'],
      ['default_locale', 'th'],
      ['platform_name', 'NOVA Hosting'],
    ];
    for (const [k, v] of defaults) {
      await execute(
        `INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)
         ON CONFLICT (setting_key) DO NOTHING`,
        [k, v],
      );
    }
  }

  console.log('[pg] Schema + seed ready');
}
