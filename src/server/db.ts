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

/** SQLite schema + seed. Postgres uses database/schema.postgres.sql via initPostgresSchemaAndSeed. */
export function initSchemaAndSeed(): void {
  if (isPostgres) {
    return;
  }
  // Full SQLite DDL is applied from the original schema block in the complete source tree.
  // Essential bootstrap tables for local SQLite mode:
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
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
      tier_type TEXT NOT NULL,
      disk_mb INTEGER NOT NULL,
      bandwidth_mb INTEGER NOT NULL,
      max_websites INTEGER NOT NULL DEFAULT 1,
      max_databases INTEGER NOT NULL DEFAULT 1,
      max_domains INTEGER NOT NULL DEFAULT 1,
      max_subdomains INTEGER NOT NULL DEFAULT 5,
      monthly_price_thb REAL NOT NULL DEFAULT 0,
      annual_price_thb REAL NOT NULL DEFAULT 0,
      php_version TEXT NOT NULL DEFAULT '8.3',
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
      status TEXT NOT NULL DEFAULT 'online',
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
      last_heartbeat_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS system_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS dns_providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_name TEXT NOT NULL UNIQUE,
      account_label TEXT NOT NULL DEFAULT '',
      encrypted_api_token TEXT,
      default_zone_id TEXT,
      default_zone_name TEXT,
      is_configured INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS hosting_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES hosting_plans(id),
      node_id INTEGER REFERENCES server_nodes(id),
      system_username TEXT NOT NULL UNIQUE,
      primary_domain TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      disk_used_mb REAL NOT NULL DEFAULT 0,
      bandwidth_used_mb REAL NOT NULL DEFAULT 0,
      ftp_host TEXT,
      ftp_username TEXT,
      ftp_port INTEGER DEFAULT 22,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS node_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id INTEGER NOT NULL REFERENCES server_nodes(id) ON DELETE CASCADE,
      cpu_pct REAL NOT NULL DEFAULT 0,
      ram_pct REAL NOT NULL DEFAULT 0,
      disk_pct REAL NOT NULL DEFAULT 0,
      network_mbps REAL NOT NULL DEFAULT 0,
      disk_io_mbps REAL NOT NULL DEFAULT 0,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const rolesCount = db.prepare('SELECT COUNT(*) AS c FROM roles').get() as { c: number };
  if (!rolesCount.c) {
    db.prepare("INSERT INTO roles (name, description) VALUES ('super_admin', 'Full platform control'), ('admin', 'Operations'), ('customer', 'End-user')").run();
  }
  const plansCount = db.prepare('SELECT COUNT(*) AS c FROM hosting_plans').get() as { c: number };
  if (!plansCount.c) {
    db.prepare(`INSERT INTO hosting_plans
      (slug, name, tagline, tier_type, disk_mb, bandwidth_mb, max_websites, max_databases, max_domains, max_subdomains, monthly_price_thb, annual_price_thb, php_version, is_active)
      VALUES
      ('free', 'Free Starter', 'เริ่มต้นฟรี', 'free', 1024, 10240, 1, 1, 1, 3, 0, 0, '8.3', 1),
      ('starter', 'Starter', 'เว็บส่วนตัว', 'premium', 5120, 51200, 3, 3, 3, 10, 99, 990, '8.3', 1),
      ('business', 'Business', 'ธุรกิจ', 'premium', 20480, 204800, 10, 10, 10, 30, 299, 2990, '8.3', 1),
      ('premium', 'Premium', 'ประสิทธิภาพสูง', 'premium', 51200, 512000, 25, 25, 25, 50, 599, 5990, '8.3', 1)`).run();
  }
  const nodesCount = db.prepare('SELECT COUNT(*) AS c FROM server_nodes').get() as { c: number };
  if (!nodesCount.c) {
    db.prepare(`INSERT INTO server_nodes
      (node_code, name, hostname, ip_address, region, status, total_disk_mb, used_disk_mb, total_ram_mb, used_ram_mb, vram_mb, used_vram_mb, max_accounts, active_accounts, is_local_host, weight)
      VALUES
      ('node-01', 'Bangkok Primary Node 01 (652 GB NVMe)', 'node-01.novahost.cloud', '103.214.112.14', 'ap-southeast-1', 'online', 667648, 512, 2048, 256, 65536, 128, 200, 0, 1, 100)`).run();
  }
  const settingsCount = db.prepare('SELECT COUNT(*) AS c FROM system_settings').get() as { c: number };
  if (!settingsCount.c) {
    for (const [k, v] of [
      ['registration_enabled', '1'],
      ['free_hosting_enabled', '1'],
      ['maintenance_mode', '0'],
      ['default_locale', 'th'],
      ['platform_name', 'NOVA Hosting'],
    ] as [string, string][]) {
      db.prepare('INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)').run(k, v);
    }
  }
}

export async function refreshLocalNodeMetrics(): Promise<void> {
  if (isPostgres) {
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

  const totalDiskMb = 652 * 1024;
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
