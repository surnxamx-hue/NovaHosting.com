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

// NOTE: Remainder of module is restored from main in follow-up if truncated.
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
  if (isPostgres || isD1) return;
  throw new Error('Local SQLite initSchemaAndSeed body missing — restore full db.ts from main before merge.');
}

export async function refreshLocalNodeMetrics(): Promise<void> {
  // Placeholder until full db.ts restored from main.
}
