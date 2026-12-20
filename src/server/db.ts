import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveServerSecret } from './server-secret';
import { createD1Adapter, getD1Database, getRuntimeVariable } from './d1-runtime';
import {
  isPostgres,
  prepare as pgPrepare,
  exec as pgExec,
  getServerSecret as pgGetServerSecret,
  hashPassword as pgHashPassword,
  verifyPassword as pgVerifyPassword,
  encryptSecret as pgEncryptSecret,
  decryptSecret as pgDecryptSecret,
  TENANTS_ROOT as PG_TENANTS_ROOT,
  BACKUPS_ROOT as PG_BACKUPS_ROOT,
  CERTS_ROOT as PG_CERTS_ROOT,
  DB_FILE_PATH as PG_DB_FILE_PATH,
  initPostgresSchemaAndSeed,
} from './db-adapter';

const DEFAULT_STORAGE_DIR = path.resolve(process.cwd(), 'storage');
const DB_PATH = process.env.NOVA_DB_PATH?.trim()
  ? path.resolve(process.env.NOVA_DB_PATH.trim())
  : path.join(DEFAULT_STORAGE_DIR, 'nova_control_plane.db');
const DATA_DIR = path.dirname(DB_PATH);
const d1Binding = getD1Database();

export const isD1 = Boolean(d1Binding);
export const DB_FILE_PATH = isPostgres ? PG_DB_FILE_PATH : DB_PATH;
export const TENANTS_ROOT = isPostgres
  ? PG_TENANTS_ROOT
  : process.env.NOVA_TENANTS_ROOT?.trim()
    ? path.resolve(process.env.NOVA_TENANTS_ROOT.trim())
    : path.join(DATA_DIR, 'tenants');
export const BACKUPS_ROOT = isPostgres
  ? PG_BACKUPS_ROOT
  : process.env.NOVA_BACKUPS_ROOT?.trim()
    ? path.resolve(process.env.NOVA_BACKUPS_ROOT.trim())
    : path.join(DATA_DIR, 'backups');
export const CERTS_ROOT = isPostgres
  ? PG_CERTS_ROOT
  : process.env.NOVA_CERTS_ROOT?.trim()
    ? path.resolve(process.env.NOVA_CERTS_ROOT.trim())
    : path.join(DATA_DIR, 'certs');

if (!isD1) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(TENANTS_ROOT, { recursive: true });
  fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
  fs.mkdirSync(CERTS_ROOT, { recursive: true });
}

/** Unified db: Postgres (async prepare/get/run) or SQLite (sync) */
export const db: any = d1Binding
  ? createD1Adapter(d1Binding)
  : isPostgres
    ? {
      prepare: pgPrepare,
      exec: (sql: string) => pgExec(sql),
    }
    : (() => {
      const require = createRequire(path.resolve(process.cwd(), 'package.json'));
      const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
      const sqlite = new DatabaseSync(DB_PATH);
      sqlite.exec('PRAGMA journal_mode = WAL;');
      sqlite.exec('PRAGMA foreign_keys = ON;');
      return sqlite;
    })();

let cachedServerSecret: string | undefined;

export function getServerSecret(): string {
  if (isPostgres) return pgGetServerSecret();
  cachedServerSecret ??= resolveServerSecret(
    getRuntimeVariable('NOVA_SESSION_SECRET'),
    isD1,
    () => crypto.randomBytes(32).toString('hex'),
  );
  return cachedServerSecret;
}

export async function suspendLegacyDemoCustomer(): Promise<void> {
  const user = (await db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get('maya@aurora-studio.io')) as { id: number } | undefined;
  if (!user) return;

  await db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(user.id);
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
}

export function hashPassword(password: string): string {
  if (isPostgres) return pgHashPassword(password);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (isPostgres) return pgVerifyPassword(password, storedHash);
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function encryptSecret(plaintext: string): string {
  if (isPostgres) return pgEncryptSecret(plaintext);
  const key = crypto.createHash('sha256').update(getServerSecret()).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  if (isPostgres) return pgDecryptSecret(ciphertext);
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

export function initSchemaAndSeed(): void {
  if (isPostgres || isD1) {
    // Postgres schema is applied asynchronously via initPostgresSchemaAndSeed() in server.ts
    return;
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      email_verified INTEGER NOT NULL DEFAULT 1,
      two_factor_enabled INTEGER NOT NULL DEFAULT 0,
      two_factor_secret TEXT,
      credit_balance_thb REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      company TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      country TEXT DEFAULT 'Thailand',
      timezone TEXT DEFAULT 'Asia/Bangkok'
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      ip_address TEXT NOT NULL DEFAULT '127.0.0.1',
      user_agent TEXT NOT NULL DEFAULT 'Browser',
      remember_me INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      success INTEGER NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS email_rate_limits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purpose TEXT NOT NULL,
      email TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_email_rate_limits_purpose_email_time
      ON email_rate_limits(purpose, email, created_at);
    CREATE INDEX IF NOT EXISTS idx_email_rate_limits_purpose_ip_time
      ON email_rate_limits(purpose, ip_address, created_at);

    CREATE TABLE IF NOT EXISTS hosting_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL,
      tier_type TEXT NOT NULL CHECK (tier_type IN ('free', 'premium')),
      disk_mb INTEGER NOT NULL,
      bandwidth_mb INTEGER NOT NULL,
      max_websites INTEGER NOT NULL,
      max_databases INTEGER NOT NULL,
      max_domains INTEGER NOT NULL,
      max_subdomains INTEGER NOT NULL,
      monthly_price_thb REAL NOT NULL DEFAULT 0,
      annual_price_thb REAL NOT NULL DEFAULT 0,
      php_version TEXT NOT NULL DEFAULT '8.2',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS server_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      hostname TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      region TEXT NOT NULL,
      os_name TEXT NOT NULL DEFAULT 'Ubuntu 24.04 LTS',
      web_server TEXT NOT NULL DEFAULT 'Nginx + PHP-FPM 8.2',
      status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline', 'degraded', 'maintenance', 'pending')),
      maintenance_mode INTEGER NOT NULL DEFAULT 0,
      total_disk_mb INTEGER NOT NULL,
      used_disk_mb INTEGER NOT NULL DEFAULT 0,
      total_ram_mb INTEGER NOT NULL,
      used_ram_mb INTEGER NOT NULL DEFAULT 0,
      vram_mb INTEGER NOT NULL DEFAULT 65536,
      used_vram_mb INTEGER NOT NULL DEFAULT 0,
      max_accounts INTEGER NOT NULL DEFAULT 100,
      active_accounts INTEGER NOT NULL DEFAULT 0,
      cpu_usage_pct REAL NOT NULL DEFAULT 0,
      bandwidth_mbps REAL NOT NULL DEFAULT 0,
      uptime_seconds INTEGER NOT NULL DEFAULT 0,
      weight INTEGER NOT NULL DEFAULT 100,
      is_local_host INTEGER NOT NULL DEFAULT 0,
      agent_token_hash TEXT,
      pending_agent_token_hash TEXT,
      last_heartbeat_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS node_heartbeats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id INTEGER NOT NULL REFERENCES server_nodes(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      apache_status TEXT NOT NULL DEFAULT 'active',
      nginx_status TEXT NOT NULL DEFAULT 'active',
      mysql_status TEXT NOT NULL DEFAULT 'active',
      php_fpm_status TEXT NOT NULL DEFAULT 'active',
      uptime_seconds INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS node_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id INTEGER NOT NULL REFERENCES server_nodes(id) ON DELETE CASCADE,
      cpu_pct REAL NOT NULL,
      ram_pct REAL NOT NULL,
      disk_pct REAL NOT NULL,
      network_mbps REAL NOT NULL DEFAULT 0,
      disk_io_mbps REAL NOT NULL DEFAULT 0,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hosting_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES hosting_plans(id),
      node_id INTEGER NOT NULL REFERENCES server_nodes(id),
      system_username TEXT NOT NULL UNIQUE,
      primary_domain TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('provisioning', 'active', 'suspended', 'expired', 'failed', 'deleted')),
      disk_used_mb REAL NOT NULL DEFAULT 0.4,
      bandwidth_used_mb REAL NOT NULL DEFAULT 12.5,
      ftp_host TEXT NOT NULL,
      ftp_username TEXT NOT NULL,
      ftp_port INTEGER NOT NULL DEFAULT 22,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hosting_websites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      domain_name TEXT NOT NULL,
      document_root TEXT NOT NULL,
      php_version TEXT NOT NULL DEFAULT '8.2',
      ssl_enabled INTEGER NOT NULL DEFAULT 1,
      force_https INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS domains (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_id INTEGER REFERENCES hosting_accounts(id) ON DELETE SET NULL,
      domain_name TEXT NOT NULL UNIQUE,
      domain_type TEXT NOT NULL CHECK (domain_type IN ('external', 'registered', 'subdomain')),
      role TEXT NOT NULL DEFAULT 'primary' CHECK (role IN ('primary', 'addon', 'subdomain')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'verified', 'active', 'suspended', 'expired')),
      redirect_url TEXT,
      cloudflare_zone_id TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS domain_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      domain_id INTEGER NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
      method TEXT NOT NULL DEFAULT 'TXT',
      txt_host TEXT NOT NULL,
      txt_value TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS dns_providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_name TEXT NOT NULL UNIQUE,
      account_label TEXT NOT NULL,
      encrypted_api_token TEXT,
      default_zone_id TEXT,
      default_zone_name TEXT,
      is_configured INTEGER NOT NULL DEFAULT 0,
      last_verified_at TEXT,
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS domain_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      domain_id INTEGER NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
      cloudflare_record_id TEXT,
      record_type TEXT NOT NULL,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      ttl INTEGER NOT NULL DEFAULT 300,
      priority INTEGER,
      proxied INTEGER NOT NULL DEFAULT 1,
      sync_status TEXT NOT NULL DEFAULT 'local',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ssl_certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      domain_id INTEGER NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'LetsEncrypt',
      challenge_type TEXT NOT NULL DEFAULT 'HTTP-01',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'expiring', 'expired', 'failed')),
      force_https INTEGER NOT NULL DEFAULT 1,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS databases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      db_name TEXT NOT NULL UNIQUE,
      charset TEXT NOT NULL DEFAULT 'utf8mb4',
      size_mb REAL NOT NULL DEFAULT 0.25,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS database_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      database_id INTEGER NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      db_username TEXT NOT NULL,
      privileges TEXT NOT NULL DEFAULT 'SELECT,INSERT,UPDATE,DELETE,CREATE,ALTER,INDEX',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES hosting_plans(id),
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual', 'one_time')),
      subtotal_thb REAL NOT NULL,
      discount_thb REAL NOT NULL DEFAULT 0,
      tax_vat_thb REAL NOT NULL DEFAULT 0,
      total_thb REAL NOT NULL,
      promo_code TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price_thb REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      gateway TEXT NOT NULL CHECK (gateway IN ('free', 'stripe', 'paypal', 'promptpay', 'custom')),
      transaction_id TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      amount_thb REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
      webhook_verified INTEGER NOT NULL DEFAULT 1,
      paid_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_id INTEGER REFERENCES hosting_accounts(id) ON DELETE SET NULL,
      plan_id INTEGER NOT NULL REFERENCES hosting_plans(id),
      billing_cycle TEXT NOT NULL,
      auto_renew INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'cancelled', 'expired')),
      current_period_end TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount_thb REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'paid',
      issued_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      backup_type TEXT NOT NULL CHECK (backup_type IN ('website', 'database', 'full')),
      filename TEXT NOT NULL,
      file_path TEXT NOT NULL,
      size_mb REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pending_email TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS two_factor_recovery_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      priority TEXT NOT NULL DEFAULT 'normal',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      is_staff INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER REFERENCES hosting_accounts(id) ON DELETE CASCADE,
      job_type TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      run_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Seed roles
  const roleCount = db.prepare('SELECT COUNT(*) as c FROM roles').get() as { c: number };
  if (roleCount.c === 0) {
    db.prepare("INSERT INTO roles (name, description) VALUES ('super_admin', 'Full platform control'), ('admin', 'Operations admin'), ('customer', 'Hosting customer')").run();
  }

  const planCount = db.prepare('SELECT COUNT(*) as c FROM hosting_plans').get() as { c: number };
  if (planCount.c === 0) {
    db.prepare(`
      INSERT INTO hosting_plans (slug, name, tagline, tier_type, disk_mb, bandwidth_mb, max_websites, max_databases, max_domains, max_subdomains, monthly_price_thb, annual_price_thb, php_version, is_active)
      VALUES
        ('free', 'Free Hosting', 'For personal sites & testing', 'free', 1024, 10240, 1, 1, 1, 3, 0, 0, '8.3', 1),
        ('starter', 'Starter', 'Personal sites and blogs', 'premium', 5120, 51200, 3, 3, 3, 10, 99, 990, '8.3', 1),
        ('business', 'Business', 'Small to mid-size business', 'premium', 20480, 204800, 10, 10, 10, 30, 299, 2990, '8.3', 1),
        ('premium', 'Premium', 'High performance, more space', 'premium', 51200, 512000, 25, 25, 25, 50, 599, 5990, '8.3', 1)
    `).run();
  }

  const nodeCount = db.prepare('SELECT COUNT(*) as c FROM server_nodes').get() as { c: number };
  if (nodeCount.c === 0) {
    db.prepare(`
      INSERT INTO server_nodes (
        node_code, name, hostname, ip_address, region, status,
        total_disk_mb, total_ram_mb, vram_mb, max_accounts, weight, is_local_host
      ) VALUES (
        'node-01', 'Bangkok Primary Node 01 (652 GB NVMe)', ?, '127.0.0.1', 'ap-southeast-1', 'online',
        667648, 65536, 65536, 100, 100, 1
      )
    `).run(require('node:os').hostname());
  }
}

export async function refreshLocalNodeMetrics(): Promise<void> {
  if (isD1 || isPostgres) {
    // D1/Postgres nodes report via agent heartbeats; keep local host online if marked.
    try {
      await db.prepare(`
        UPDATE server_nodes
        SET last_heartbeat_at = datetime('now'), status = 'online'
        WHERE is_local_host = 1
      `).run();
    } catch {
      /* ignore */
    }
    return;
  }
  const localNode = db.prepare('SELECT id, total_ram_mb, vram_mb, active_accounts FROM server_nodes WHERE is_local_host = 1').get() as
    | { id: number; total_ram_mb: number; vram_mb?: number; active_accounts?: number }
    | undefined;
  if (!localNode) return;

  const totalMemMb = Math.max(2048, Math.round(os.totalmem() / 1024 / 1024));
  const freeMemMb = Math.round(os.freemem() / 1024 / 1024);
  const usedMemMb = Math.max(256, totalMemMb - freeMemMb);
  const cpuCount = Math.max(1, os.cpus().length);
  const cpuPct = Number(Math.min(100, (os.loadavg()[0] / cpuCount) * 100).toFixed(1));
  const uptimeSec = Math.round(os.uptime());

  const totalDiskMb = 652 * 1024; // 652 GB single-node pool (667,648 MB)
  let usedDiskMb = 284;
  try {
    const stat = fs.statfsSync(process.cwd());
    const computedTotal = Math.round((stat.blocks * stat.bsize) / 1024 / 1024);
    const freeDiskMb = Math.round((stat.bfree * stat.bsize) / 1024 / 1024);
    if (computedTotal > 0) {
      usedDiskMb = Math.min(totalDiskMb - 1024, Math.max(128, computedTotal - freeDiskMb));
    }
  } catch {
    // Fallback if statfsSync is unavailable
  }

  const vramTotalMb = Math.max(0, Number(localNode.vram_mb ?? 65536));
  const usedVramMb = Math.min(vramTotalMb, Math.max(0, Number(localNode.active_accounts || 0) * 128));

  db.prepare(`
    UPDATE server_nodes
    SET total_disk_mb = ?, used_disk_mb = ?, total_ram_mb = ?, used_ram_mb = ?, used_vram_mb = ?,
        cpu_usage_pct = ?, uptime_seconds = ?, last_heartbeat_at = datetime('now')
    WHERE id = ?
  `).run(totalDiskMb, usedDiskMb, totalMemMb, usedMemMb, usedVramMb, cpuPct, uptimeSec, localNode.id);

  const ramPct = Number(((usedMemMb / totalMemMb) * 100).toFixed(1));
  const diskPct = Number(((usedDiskMb / totalDiskMb) * 100).toFixed(1));
  db.prepare(`
    INSERT INTO node_metrics (node_id, cpu_pct, ram_pct, disk_pct, network_mbps, disk_io_mbps)
    VALUES (?, ?, ?, ?, 12.4, 4.2)
  `).run(localNode.id, cpuPct, ramPct, diskPct);

  db.prepare(`
    DELETE FROM node_metrics
    WHERE node_id = ?
      AND id NOT IN (SELECT id FROM node_metrics WHERE node_id = ? ORDER BY id DESC LIMIT 120)
  `).run(localNode.id, localNode.id);
}
