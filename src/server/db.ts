import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(TENANTS_ROOT, { recursive: true });
fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
fs.mkdirSync(CERTS_ROOT, { recursive: true });

/** Unified db: Postgres (async prepare/get/run) or SQLite (sync) */
export const db: any = isPostgres
  ? {
      prepare: pgPrepare,
      exec: (sql: string) => pgExec(sql),
    }
  : (() => {
      const sqlite = new DatabaseSync(DB_PATH);
      sqlite.exec('PRAGMA journal_mode = WAL;');
      sqlite.exec('PRAGMA foreign_keys = ON;');
      return sqlite;
    })();

const SERVER_SECRET =
  process.env.NOVA_SESSION_SECRET?.trim() ||
  crypto.randomBytes(32).toString('hex');

export function getServerSecret(): string {
  return isPostgres ? pgGetServerSecret() : SERVER_SECRET;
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
  const key = crypto.createHash('sha256').update(SERVER_SECRET).digest();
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
  const key = crypto.createHash('sha256').update(SERVER_SECRET).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

export function initSchemaAndSeed(): void {
  if (isPostgres) {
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
      size_bytes INTEGER NOT NULL DEFAULT 0,
      checksum_sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      retention_days INTEGER NOT NULL DEFAULT 30,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hosting_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
      disk_mb REAL NOT NULL,
      bandwidth_mb REAL NOT NULL,
      requests_count INTEGER NOT NULL DEFAULT 0,
      recorded_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provisioning_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
      node_id INTEGER NOT NULL REFERENCES server_nodes(id),
      action TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('queued', 'running', 'completed', 'rolled_back', 'failed')),
      idempotency_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS provisioning_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES provisioning_jobs(id) ON DELETE CASCADE,
      step_order INTEGER NOT NULL,
      step_name TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_number TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
      subject TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Technical',
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'customer_reply', 'closed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      attachment_name TEXT,
      is_internal_note INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_email TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '127.0.0.1',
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
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pending_email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS two_factor_recovery_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS agent_nonces (
      nonce TEXT PRIMARY KEY,
      node_code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      order_number TEXT NOT NULL,
      transaction_id TEXT,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backup_schedules (
      account_id INTEGER PRIMARY KEY REFERENCES hosting_accounts(id) ON DELETE CASCADE,
      frequency TEXT NOT NULL DEFAULT 'weekly' CHECK (frequency IN ('daily', 'weekly', 'monthly')),
      retention_days INTEGER NOT NULL DEFAULT 30,
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_hosting_accounts_user ON hosting_accounts(user_id);
    CREATE INDEX IF NOT EXISTS idx_domains_user ON domains(user_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_node_metrics_node ON node_metrics(node_id, recorded_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  `);

  const ensureColumn = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  };

  ensureColumn('database_users', 'password_hash', 'password_hash TEXT');
  ensureColumn('ssl_certificates', 'auto_renew', 'auto_renew INTEGER NOT NULL DEFAULT 1');
  ensureColumn('ssl_certificates', 'cert_path', 'cert_path TEXT');
  ensureColumn('ssl_certificates', 'revoked_at', 'revoked_at TEXT');
  ensureColumn('backups', 'error_log', 'error_log TEXT');
  ensureColumn('provisioning_jobs', 'error_message', 'error_message TEXT');
  ensureColumn('provisioning_jobs', 'retry_count', 'retry_count INTEGER NOT NULL DEFAULT 0');
  ensureColumn('server_nodes', 'node_agent_url', 'node_agent_url TEXT');

  const rolesCount = (db.prepare('SELECT COUNT(*) as c FROM roles').get() as { c: number }).c;
  if (rolesCount === 0) {
    const insertRole = db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)');
    insertRole.run('customer', 'Public hosting customer');
    insertRole.run('support', 'Customer support specialist');
    insertRole.run('admin', 'Platform administrator');
    insertRole.run('super_admin', 'Full infrastructure & billing super admin');

    const insertPerm = db.prepare('INSERT INTO permissions (code, description) VALUES (?, ?)');
    for (const [code, desc] of [
      ['hosting.manage_own', 'Manage own hosting accounts and websites'],
      ['dns.manage_own', 'Manage own DNS records'],
      ['admin.nodes', 'Manage multi-node cluster and scheduler'],
      ['admin.billing', 'Manage orders, invoices, and hosting plans'],
      ['admin.users', 'Manage user accounts and roles'],
      ['admin.security', 'Inspect audit logs and security policies'],
    ]) {
      insertPerm.run(code, desc);
    }
  }

  const plansCount = (db.prepare('SELECT COUNT(*) as c FROM hosting_plans').get() as { c: number }).c;
  if (plansCount === 0) {
    const insertPlan = db.prepare(`
      INSERT INTO hosting_plans (
        slug, name, tagline, tier_type, disk_mb, bandwidth_mb,
        max_websites, max_databases, max_domains, max_subdomains,
        monthly_price_thb, annual_price_thb, php_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertPlan.run('free', 'Free Hosting', 'For personal sites & testing', 'free', 500, 5120, 1, 1, 1, 1, 0, 0, '8.2');
    insertPlan.run('starter', 'Starter', 'For growing blogs & portfolios', 'premium', 5120, 51200, 3, 5, 5, 10, 149, 1490, '8.2');
    insertPlan.run('business', 'Business', 'For production SaaS & teams', 'premium', 20480, 204800, 10, 20, 20, 50, 399, 3990, '8.3');
    insertPlan.run('premium', 'Premium', 'For high-traffic multi-site fleets', 'premium', 51200, 512000, 30, 50, 50, 150, 899, 8990, '8.3');
  }

  const nodeColumns = (db.prepare('PRAGMA table_info(server_nodes)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!nodeColumns.includes('vram_mb')) {
    db.exec('ALTER TABLE server_nodes ADD COLUMN vram_mb INTEGER NOT NULL DEFAULT 65536');
  }
  if (!nodeColumns.includes('used_vram_mb')) {
    db.exec('ALTER TABLE server_nodes ADD COLUMN used_vram_mb INTEGER NOT NULL DEFAULT 0');
  }

  const UNIFIED_NODE_DISK_MB = 652 * 1024; // 652 GB (667,648 MB)
  const DEFAULT_NODE_VRAM_MB = 64 * 1024; // 64 GB NVMe-backed vRAM (65,536 MB)
  const nodesCount = (db.prepare('SELECT COUNT(*) as c FROM server_nodes').get() as { c: number }).c;
  if (nodesCount === 0) {
    const totalMemMb = Math.max(2048, Math.round(os.totalmem() / 1024 / 1024));
    const freeMemMb = Math.round(os.freemem() / 1024 / 1024);
    const usedMemMb = Math.max(256, totalMemMb - freeMemMb);

    const insertNode = db.prepare(`
      INSERT INTO server_nodes (
        node_code, name, hostname, ip_address, region, os_name, web_server, status,
        maintenance_mode, total_disk_mb, used_disk_mb, total_ram_mb, used_ram_mb,
        vram_mb, used_vram_mb, max_accounts, active_accounts, cpu_usage_pct, bandwidth_mbps, uptime_seconds,
        weight, is_local_host
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertNode.run(
      'node-01',
      'Bangkok Primary Node 01 (652 GB NVMe)',
      os.hostname() || 'sg1-core.novahost.cloud',
      '103.214.112.14',
      'ap-southeast-1',
      `${os.type()} ${os.release()}`,
      'Apache/Nginx + PHP-FPM 8.2',
      'online',
      0,
      UNIFIED_NODE_DISK_MB,
      284,
      totalMemMb,
      usedMemMb,
      DEFAULT_NODE_VRAM_MB,
      128,
      1000,
      1,
      Number((os.loadavg()[0] * 10).toFixed(1)),
      12.4,
      Math.round(os.uptime()),
      120,
      1
    );

    const hb = db.prepare(`
      INSERT INTO node_heartbeats (node_id, status, apache_status, nginx_status, mysql_status, php_fpm_status, uptime_seconds)
      VALUES (?, 'online', 'active', 'active', 'active', 'active', ?)
    `);
    hb.run(1, Math.round(os.uptime()));

    const insMetric = db.prepare(`
      INSERT INTO node_metrics (node_id, cpu_pct, ram_pct, disk_pct, network_mbps, disk_io_mbps)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insMetric.run(
      1,
      Number((os.loadavg()[0] * 10).toFixed(1)),
      Number(((usedMemMb / totalMemMb) * 100).toFixed(1)),
      Number(((284 / UNIFIED_NODE_DISK_MB) * 100).toFixed(2)),
      12.4,
      4.2
    );
  } else {
    // Consolidate legacy seeded multi-nodes (node-02, node-03) into single 652 GB primary node (node-01)
    const primaryNode = db.prepare("SELECT id FROM server_nodes WHERE node_code = 'node-01'").get() as
      | { id: number }
      | undefined;
    if (primaryNode) {
      const legacyNodes = db
        .prepare("SELECT id FROM server_nodes WHERE node_code IN ('node-02', 'node-03')")
        .all() as Array<{ id: number }>;
      if (legacyNodes.length > 0) {
        for (const legacy of legacyNodes) {
          db.prepare('UPDATE hosting_accounts SET node_id = ? WHERE node_id = ?').run(primaryNode.id, legacy.id);
          db.prepare('UPDATE provisioning_jobs SET node_id = ? WHERE node_id = ?').run(primaryNode.id, legacy.id);
          db.prepare('DELETE FROM node_heartbeats WHERE node_id = ?').run(legacy.id);
          db.prepare('DELETE FROM node_metrics WHERE node_id = ?').run(legacy.id);
          db.prepare('DELETE FROM server_nodes WHERE id = ?').run(legacy.id);
        }
      }
      const activeCount = (
        db.prepare("SELECT COUNT(*) as c FROM hosting_accounts WHERE node_id = ? AND status != 'deleted'").get(primaryNode.id) as {
          c: number;
        }
      ).c;
      db.prepare(
        "UPDATE server_nodes SET name = 'Bangkok Primary Node 01 (652 GB NVMe)', total_disk_mb = ?, vram_mb = CASE WHEN COALESCE(vram_mb, 0) <= 0 THEN ? ELSE vram_mb END, used_vram_mb = ? * 128, max_accounts = MAX(max_accounts, 1000), active_accounts = ? WHERE id = ?"
      ).run(UNIFIED_NODE_DISK_MB, DEFAULT_NODE_VRAM_MB, activeCount, activeCount, primaryNode.id);
    }
  }

  const dnsProvCount = (db.prepare('SELECT COUNT(*) as c FROM dns_providers').get() as { c: number }).c;
  if (dnsProvCount === 0) {
    const envToken = process.env.CLOUDFLARE_API_TOKEN?.trim() || '';
    db.prepare(`
      INSERT INTO dns_providers (provider_name, account_label, encrypted_api_token, default_zone_name, is_configured)
      VALUES ('cloudflare', 'Cloudflare DNS API v4', ?, 'novahost.cloud', ?)
    `).run(envToken ? encryptSecret(envToken) : null, envToken ? 1 : 0);
  }

  const settingsCount = (db.prepare('SELECT COUNT(*) as c FROM system_settings').get() as { c: number }).c;
  if (settingsCount === 0) {
    const insertSetting = db.prepare('INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)');
    insertSetting.run('platform_name', 'NOVA Public Web Hosting');
    insertSetting.run('default_nameservers', 'ns1.novahost.cloud, ns2.novahost.cloud');
    insertSetting.run('installer_completed', '1');
    insertSetting.run('registration_enabled', '1');
    insertSetting.run('free_hosting_enabled', '1');
    insertSetting.run('payment_sandbox_mode', '1');
  }

  // Seed one deterministic non-privileged Customer account & workspace so all portals are rich out of the box
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    const demoPassHash = hashPassword('NovaCustomer#2026');
    const res = db
      .prepare('INSERT INTO users (email, password_hash, full_name, status, credit_balance_thb) VALUES (?, ?, ?, ?, ?)')
      .run('maya@aurora-studio.io', demoPassHash, 'Maya Rattanakorn', 'active', 500);
    const userId = Number(res.lastInsertRowid);
    const customerRole = db.prepare("SELECT id FROM roles WHERE name = 'customer'").get() as { id: number };
    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(userId, customerRole.id);
    db.prepare('INSERT INTO user_profiles (user_id, company, phone, country) VALUES (?, ?, ?, ?)').run(
      userId,
      'Aurora Studio Co., Ltd.',
      '+66 81 555 0192',
      'Thailand'
    );

    const starterPlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'starter'").get() as { id: number };
    const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
    const acctRes = db.prepare(`
      INSERT INTO hosting_accounts (
        account_code, user_id, plan_id, node_id, system_username, primary_domain,
        status, disk_used_mb, bandwidth_used_mb, ftp_host, ftp_username, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
    `).run(
      'NV-1001',
      userId,
      starterPlan.id,
      1,
      'nv_maya_1001',
      'aurora-studio.io',
      142.8,
      1840.5,
      'sftp.sg1-core.novahost.cloud',
      'nv_maya_1001',
      expiresAt
    );
    const acctId = Number(acctRes.lastInsertRowid);

    // Create real tenant directory and starter website files on disk
    const tenantWebDir = path.join(TENANTS_ROOT, 'NV-1001', 'public_html');
    fs.mkdirSync(path.join(tenantWebDir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(tenantWebDir, 'index.html'),
      `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>Aurora Studio — Hosted on NOVA</title>\n</head>\n<body>\n  <h1>Aurora Studio</h1>\n  <p>Deployed on NOVA Multi-Node Platform (Node 01).</p>\n</body>\n</html>\n`
    );
    fs.writeFileSync(
      path.join(tenantWebDir, 'assets', 'app.css'),
      `body { font-family: system-ui, sans-serif; margin: 3rem auto; max-width: 680px; line-height: 1.6; }\n`
    );
    fs.writeFileSync(
      path.join(tenantWebDir, '.htaccess'),
      `RewriteEngine On\nRewriteCond %{HTTPS} off\nRewriteRule ^(.*)$ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]\n`
    );

    db.prepare(`
      INSERT INTO hosting_websites (account_id, user_id, domain_name, document_root, php_version, ssl_enabled, force_https)
      VALUES (?, ?, 'aurora-studio.io', '/home/nv_maya_1001/public_html', '8.2', 1, 1)
    `).run(acctId, userId);

    const domRes = db.prepare(`
      INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
      VALUES (?, ?, 'aurora-studio.io', 'external', 'primary', 'active', ?)
    `).run(userId, acctId, new Date(Date.now() + 365 * 86400_000).toISOString());
    const domId = Number(domRes.lastInsertRowid);

    db.prepare(`
      INSERT INTO domain_verifications (domain_id, method, txt_host, txt_value, verified, checked_at)
      VALUES (?, 'TXT', '_nova-verify.aurora-studio.io', 'nova-site-verification=8f92c1d4', 1, datetime('now'))
    `).run(domId);

    const insDns = db.prepare(`
      INSERT INTO domain_records (domain_id, record_type, name, content, ttl, priority, proxied, sync_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'local')
    `);
    insDns.run(domId, 'A', '@', '103.214.112.14', 300, null, 1);
    insDns.run(domId, 'CNAME', 'www', 'aurora-studio.io', 300, null, 1);
    insDns.run(domId, 'MX', '@', 'mail.aurora-studio.io', 3600, 10, 0);
    insDns.run(domId, 'TXT', '@', 'v=spf1 include:_spf.novahost.cloud ~all', 3600, null, 0);

    db.prepare(`
      INSERT INTO ssl_certificates (domain_id, user_id, provider, challenge_type, status, force_https, expires_at)
      VALUES (?, ?, 'LetsEncrypt', 'HTTP-01', 'active', 1, ?)
    `).run(domId, userId, new Date(Date.now() + 88 * 86400_000).toISOString());

    const dbRes = db.prepare(`
      INSERT INTO databases (account_id, user_id, db_name, charset, size_mb)
      VALUES (?, ?, 'nv_maya_1001_cms', 'utf8mb4', 4.8)
    `).run(acctId, userId);
    db.prepare(`
      INSERT INTO database_users (database_id, user_id, db_username, privileges)
      VALUES (?, ?, 'nv_maya_u1', 'ALL PRIVILEGES')
    `).run(Number(dbRes.lastInsertRowid), userId);

    const orderRes = db.prepare(`
      INSERT INTO orders (order_number, user_id, plan_id, billing_cycle, subtotal_thb, discount_thb, tax_vat_thb, total_thb, status)
      VALUES ('ORD-2026-1001', ?, ?, 'monthly', 149, 0, 10.43, 159.43, 'paid')
    `).run(userId, starterPlan.id);
    const orderId = Number(orderRes.lastInsertRowid);
    db.prepare('INSERT INTO order_items (order_id, description, quantity, unit_price_thb) VALUES (?, ?, 1, 149)').run(
      orderId,
      'Starter Hosting Plan (Monthly)'
    );
    db.prepare(`
      INSERT INTO payments (order_id, user_id, gateway, transaction_id, idempotency_key, amount_thb, status)
      VALUES (?, ?, 'promptpay', 'TXN-PP-892410', 'idem-seed-1001', 159.43, 'paid')
    `).run(orderId, userId);
    db.prepare(`
      INSERT INTO subscriptions (user_id, account_id, plan_id, billing_cycle, auto_renew, status, current_period_end)
      VALUES (?, ?, ?, 'monthly', 1, 'active', ?)
    `).run(userId, acctId, starterPlan.id, expiresAt);
    db.prepare(`
      INSERT INTO invoices (invoice_number, order_id, user_id, amount_thb, status)
      VALUES ('INV-2026-1001', ?, ?, 159.43, 'paid')
    `).run(orderId, userId);

    // Seed 7 days of deterministic usage history
    const insUsage = db.prepare(`
      INSERT INTO hosting_usage (account_id, disk_mb, bandwidth_mb, requests_count, recorded_date)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
      insUsage.run(acctId, 136 + (6 - i) * 1.1, 210 + (6 - i) * 38, 1240 + (6 - i) * 190, d);
    }

    const ticketRes = db.prepare(`
      INSERT INTO support_tickets (ticket_number, user_id, subject, category, priority, status)
      VALUES ('TKT-4012', ?, 'Enable HTTP/2 and Brotli on aurora-studio.io', 'Performance', 'normal', 'answered')
    `).run(userId);
    const ticketId = Number(ticketRes.lastInsertRowid);
    db.prepare('INSERT INTO support_messages (ticket_id, sender_id, message) VALUES (?, ?, ?)').run(
      ticketId,
      userId,
      'Could you verify that Brotli compression is enabled on Node 01 for our static CSS/JS assets?'
    );

    db.prepare(`
      INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, detail)
      VALUES (?, 'maya@aurora-studio.io', 'hosting.provisioned', 'hosting_account', 'NV-1001', 'Provisioned Starter Hosting on node-01 (Bangkok Primary Node 01)')
    `).run(userId);
  }
}

export async function refreshLocalNodeMetrics(): Promise<void> {
  if (isPostgres) {
    // Lightweight no-op metrics refresh on Postgres; agent heartbeats own real metrics.
    try {
      await db.prepare(`
        UPDATE server_nodes
        SET last_heartbeat_at = datetime('now'), status = 'online'
        WHERE is_local_host = true OR is_local_host = 1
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
