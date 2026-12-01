-- Initial Cloudflare D1 schema generated from the Control Plane SQLite schema.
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

ALTER TABLE database_users ADD COLUMN password_hash TEXT;
ALTER TABLE ssl_certificates ADD COLUMN auto_renew INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ssl_certificates ADD COLUMN cert_path TEXT;
ALTER TABLE ssl_certificates ADD COLUMN revoked_at TEXT;
ALTER TABLE backups ADD COLUMN error_log TEXT;
ALTER TABLE provisioning_jobs ADD COLUMN error_message TEXT;
ALTER TABLE provisioning_jobs ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE server_nodes ADD COLUMN node_agent_url TEXT;

INSERT OR IGNORE INTO roles (name, description) VALUES
  ('customer', 'Public hosting customer'),
  ('support', 'Customer support specialist'),
  ('admin', 'Platform administrator'),
  ('super_admin', 'Full infrastructure & billing super admin');

INSERT OR IGNORE INTO permissions (code, description) VALUES
  ('hosting.manage_own', 'Manage own hosting accounts and websites'),
  ('dns.manage_own', 'Manage own DNS records'),
  ('admin.nodes', 'Manage multi-node cluster and scheduler'),
  ('admin.billing', 'Manage orders, invoices, and hosting plans'),
  ('admin.users', 'Manage user accounts and roles'),
  ('admin.security', 'Inspect audit logs and security policies');

INSERT OR IGNORE INTO hosting_plans (
  slug, name, tagline, tier_type, disk_mb, bandwidth_mb,
  max_websites, max_databases, max_domains, max_subdomains,
  monthly_price_thb, annual_price_thb, php_version
) VALUES
  ('free', 'Free Hosting', 'For personal sites & testing', 'free', 500, 5120, 1, 1, 1, 1, 0, 0, '8.2'),
  ('starter', 'Starter', 'For growing blogs & portfolios', 'premium', 5120, 51200, 3, 5, 5, 10, 149, 1490, '8.2'),
  ('business', 'Business', 'For production SaaS & teams', 'premium', 20480, 204800, 10, 20, 20, 50, 399, 3990, '8.3'),
  ('premium', 'Premium', 'For high-traffic multi-site fleets', 'premium', 51200, 512000, 30, 50, 50, 150, 899, 8990, '8.3');

INSERT OR IGNORE INTO server_nodes (
  node_code, name, hostname, ip_address, region, os_name, web_server, status,
  maintenance_mode, total_disk_mb, used_disk_mb, total_ram_mb, used_ram_mb,
  vram_mb, used_vram_mb, max_accounts, active_accounts, cpu_usage_pct, bandwidth_mbps,
  uptime_seconds, weight, is_local_host
) VALUES (
  'node-01', 'Bangkok Primary Node 01 (652 GB NVMe)', 'sg1-core.novahost.cloud',
  '103.214.112.14', 'ap-southeast-1', 'Cloudflare Workers', 'Nginx + PHP-FPM 8.2',
  'online', 0, 667648, 284, 2048, 256, 65536, 128, 1000, 1, 0, 12.4, 0, 120, 0
);

INSERT INTO node_heartbeats (node_id, status, uptime_seconds)
SELECT id, 'online', 0 FROM server_nodes WHERE node_code = 'node-01'
AND NOT EXISTS (SELECT 1 FROM node_heartbeats WHERE node_id = server_nodes.id);

INSERT INTO node_metrics (node_id, cpu_pct, ram_pct, disk_pct, network_mbps, disk_io_mbps)
SELECT id, 0, 12.5, 0.04, 12.4, 4.2 FROM server_nodes WHERE node_code = 'node-01'
AND NOT EXISTS (SELECT 1 FROM node_metrics WHERE node_id = server_nodes.id);

INSERT OR IGNORE INTO dns_providers (
  provider_name, account_label, encrypted_api_token, default_zone_name, is_configured
) VALUES ('cloudflare', 'Cloudflare DNS API v4', NULL, 'novahost.cloud', 0);

INSERT OR IGNORE INTO system_settings (setting_key, setting_value) VALUES
  ('platform_name', 'NOVA Public Web Hosting'),
  ('default_nameservers', 'ns1.novahost.cloud, ns2.novahost.cloud'),
  ('installer_completed', '1'),
  ('registration_enabled', '1'),
  ('free_hosting_enabled', '1'),
  ('payment_sandbox_mode', '1');
