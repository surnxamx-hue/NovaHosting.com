-- NOVA Hosting Control Plane — PostgreSQL schema
-- Compatible with Prisma Postgres / standard Postgres 14+
-- Converted from the SQLite control-plane schema

BEGIN;

CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  code VARCHAR(100) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  email_verified BOOLEAN NOT NULL DEFAULT TRUE,
  two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  two_factor_secret VARCHAR(255),
  credit_balance_thb NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company VARCHAR(150) DEFAULT '',
  phone VARCHAR(50) DEFAULT '',
  country VARCHAR(80) DEFAULT 'Thailand',
  timezone VARCHAR(64) DEFAULT 'Asia/Bangkok'
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  ip_address VARCHAR(45) NOT NULL DEFAULT '127.0.0.1',
  user_agent VARCHAR(255) NOT NULL DEFAULT 'Browser',
  remember_me BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGSERIAL PRIMARY KEY,
  email VARCHAR(190) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  success BOOLEAN NOT NULL,
  reason VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email_time ON login_attempts(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts(ip_address, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email_ip_reason_time ON login_attempts(email, ip_address, reason, created_at);
CREATE TABLE IF NOT EXISTS email_rate_limits (
  id BIGSERIAL PRIMARY KEY,
  purpose VARCHAR(32) NOT NULL,
  email VARCHAR(190) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_rate_limits_purpose_email_time ON email_rate_limits(purpose, email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_rate_limits_purpose_ip_time ON email_rate_limits(purpose, ip_address, created_at DESC);

CREATE TABLE IF NOT EXISTS hosting_plans (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  tagline VARCHAR(190) NOT NULL,
  tier_type VARCHAR(20) NOT NULL CHECK (tier_type IN ('free', 'premium')),
  disk_mb INT NOT NULL,
  bandwidth_mb INT NOT NULL,
  max_websites INT NOT NULL DEFAULT 1,
  max_databases INT NOT NULL DEFAULT 1,
  max_domains INT NOT NULL DEFAULT 1,
  max_subdomains INT NOT NULL DEFAULT 5,
  monthly_price_thb NUMERIC(10,2) NOT NULL DEFAULT 0,
  annual_price_thb NUMERIC(10,2) NOT NULL DEFAULT 0,
  php_version VARCHAR(16) NOT NULL DEFAULT '8.3',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS server_nodes (
  id SERIAL PRIMARY KEY,
  node_code VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  hostname VARCHAR(190) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  region VARCHAR(64) NOT NULL,
  os_name VARCHAR(100) NOT NULL DEFAULT 'Ubuntu 24.04 LTS',
  web_server VARCHAR(100) NOT NULL DEFAULT 'Nginx + PHP-FPM 8.3',
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  total_disk_mb INT NOT NULL,
  used_disk_mb INT NOT NULL DEFAULT 0,
  total_ram_mb INT NOT NULL,
  used_ram_mb INT NOT NULL DEFAULT 0,
  vram_mb INT NOT NULL DEFAULT 65536,
  used_vram_mb INT NOT NULL DEFAULT 0,
  max_accounts INT NOT NULL DEFAULT 200,
  active_accounts INT NOT NULL DEFAULT 0,
  cpu_usage_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  bandwidth_mbps NUMERIC(8,2) NOT NULL DEFAULT 0,
  uptime_seconds BIGINT NOT NULL DEFAULT 0,
  weight INT NOT NULL DEFAULT 100,
  is_local_host BOOLEAN NOT NULL DEFAULT FALSE,
  agent_endpoint VARCHAR(255) NOT NULL DEFAULT '',
  node_agent_url VARCHAR(255),
  agent_token_hash CHAR(64),
  pending_agent_token_hash CHAR(64),
  last_heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE server_nodes ADD COLUMN IF NOT EXISTS pending_agent_token_hash CHAR(64);

CREATE TABLE IF NOT EXISTS node_heartbeats (
  id BIGSERIAL PRIMARY KEY,
  node_id INT NOT NULL REFERENCES server_nodes(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL,
  cpu_usage_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  used_disk_mb INT NOT NULL DEFAULT 0,
  used_ram_mb INT NOT NULL DEFAULT 0,
  payload_json TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS node_metrics (
  id BIGSERIAL PRIMARY KEY,
  node_id INT NOT NULL REFERENCES server_nodes(id) ON DELETE CASCADE,
  metric_key VARCHAR(64) NOT NULL,
  metric_value NUMERIC(16,4) NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hosting_accounts (
  id BIGSERIAL PRIMARY KEY,
  account_code VARCHAR(32) NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id INT NOT NULL REFERENCES hosting_plans(id),
  node_id INT REFERENCES server_nodes(id) ON DELETE SET NULL,
  system_username VARCHAR(64) NOT NULL UNIQUE,
  primary_domain VARCHAR(190) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  disk_used_mb NUMERIC(12,2) NOT NULL DEFAULT 0,
  bandwidth_used_mb NUMERIC(12,2) NOT NULL DEFAULT 0,
  ftp_host VARCHAR(190),
  ftp_username VARCHAR(64),
  ftp_port INT DEFAULT 22,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hosting_accounts_user ON hosting_accounts(user_id);

CREATE TABLE IF NOT EXISTS hosting_websites (
  id BIGSERIAL PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  domain VARCHAR(190) NOT NULL,
  document_root VARCHAR(255) NOT NULL DEFAULT 'public_html',
  php_version VARCHAR(16) NOT NULL DEFAULT '8.3',
  ssl_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS domains (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id BIGINT REFERENCES hosting_accounts(id) ON DELETE SET NULL,
  domain_name VARCHAR(190) NOT NULL UNIQUE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  verification_method VARCHAR(20) DEFAULT 'dns',
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS domain_verifications (
  id BIGSERIAL PRIMARY KEY,
  domain_id BIGINT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
  method VARCHAR(20) NOT NULL,
  token VARCHAR(128) NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS dns_providers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  provider_type VARCHAR(40) NOT NULL DEFAULT 'cloudflare',
  api_token_encrypted TEXT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS domain_records (
  id BIGSERIAL PRIMARY KEY,
  domain_id BIGINT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
  record_type VARCHAR(10) NOT NULL,
  name VARCHAR(190) NOT NULL,
  content TEXT NOT NULL,
  ttl INT NOT NULL DEFAULT 300,
  priority INT,
  proxied BOOLEAN NOT NULL DEFAULT FALSE,
  external_id VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ssl_certificates (
  id BIGSERIAL PRIMARY KEY,
  domain_id BIGINT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
  issuer VARCHAR(100) NOT NULL DEFAULT 'Let''s Encrypt',
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  expires_at TIMESTAMPTZ,
  certificate_pem TEXT,
  private_key_encrypted TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS databases (
  id BIGSERIAL PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  db_name VARCHAR(64) NOT NULL UNIQUE,
  db_user VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS database_users (
  id BIGSERIAL PRIMARY KEY,
  database_id BIGINT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
  username VARCHAR(64) NOT NULL,
  password_encrypted TEXT NOT NULL,
  privileges VARCHAR(100) NOT NULL DEFAULT 'ALL',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  order_number VARCHAR(32) NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  subtotal_thb NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_thb NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_thb NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency VARCHAR(3) NOT NULL DEFAULT 'THB',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS order_items (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  plan_id INT REFERENCES hosting_plans(id),
  description VARCHAR(255) NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  unit_price_thb NUMERIC(12,2) NOT NULL,
  total_thb NUMERIC(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT REFERENCES orders(id) ON DELETE SET NULL,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(40) NOT NULL DEFAULT 'manual',
  provider_ref VARCHAR(128),
  amount_thb NUMERIC(12,2) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  payload_json TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id BIGINT REFERENCES hosting_accounts(id) ON DELETE SET NULL,
  plan_id INT NOT NULL REFERENCES hosting_plans(id),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  current_period_start TIMESTAMPTZ NOT NULL,
  current_period_end TIMESTAMPTZ NOT NULL,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
  id BIGSERIAL PRIMARY KEY,
  invoice_number VARCHAR(32) NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id BIGINT REFERENCES orders(id),
  amount_thb NUMERIC(12,2) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  due_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backups (
  id BIGSERIAL PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  backup_type VARCHAR(20) NOT NULL DEFAULT 'full',
  file_path TEXT NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  checksum_sha256 CHAR(64),
  status VARCHAR(20) NOT NULL DEFAULT 'completed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hosting_usage (
  id BIGSERIAL PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  disk_used_mb NUMERIC(12,2) NOT NULL DEFAULT 0,
  bandwidth_used_mb NUMERIC(12,2) NOT NULL DEFAULT 0,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS provisioning_jobs (
  id BIGSERIAL PRIMARY KEY,
  account_id BIGINT REFERENCES hosting_accounts(id) ON DELETE SET NULL,
  node_id INT REFERENCES server_nodes(id) ON DELETE SET NULL,
  job_type VARCHAR(40) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued',
  payload_json TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS provisioning_logs (
  id BIGSERIAL PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES provisioning_jobs(id) ON DELETE CASCADE,
  step_order INT NOT NULL,
  step_name VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL,
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id BIGSERIAL PRIMARY KEY,
  ticket_number VARCHAR(32) NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_to BIGINT REFERENCES users(id) ON DELETE SET NULL,
  subject VARCHAR(255) NOT NULL,
  category VARCHAR(60) NOT NULL DEFAULT 'Technical',
  priority VARCHAR(20) NOT NULL DEFAULT 'normal',
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_messages (
  id BIGSERIAL PRIMARY KEY,
  ticket_id BIGINT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  attachment_name VARCHAR(255),
  is_internal_note BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(190) NOT NULL,
  body TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  actor_email VARCHAR(190) NOT NULL DEFAULT 'system',
  action VARCHAR(80) NOT NULL,
  target_type VARCHAR(60) NOT NULL,
  target_id VARCHAR(64) NOT NULL,
  ip_address VARCHAR(45) NOT NULL DEFAULT '127.0.0.1',
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_resets (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_verifications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pending_email VARCHAR(190),
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS two_factor_recovery_codes (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash CHAR(64) NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_nonces (
  nonce VARCHAR(200) PRIMARY KEY,
  node_code VARCHAR(60) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE agent_nonces ADD COLUMN IF NOT EXISTS node_code VARCHAR(60);
ALTER TABLE agent_nonces ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE agent_nonces ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE agent_nonces ALTER COLUMN nonce TYPE VARCHAR(200);
CREATE INDEX IF NOT EXISTS idx_agent_nonces_expires ON agent_nonces(expires_at);
CREATE INDEX IF NOT EXISTS idx_agent_nonces_node_code ON agent_nonces(node_code);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  event_id VARCHAR(128) PRIMARY KEY,
  provider VARCHAR(40) NOT NULL,
  payload_json TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backup_schedules (
  id BIGSERIAL PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  frequency VARCHAR(20) NOT NULL DEFAULT 'daily',
  hour_utc INT NOT NULL DEFAULT 2,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
