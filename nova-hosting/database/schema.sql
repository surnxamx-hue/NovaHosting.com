-- NOVA Public Web Hosting - Normalized MySQL 8.0 / MariaDB 10.6+ Schema
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS roles (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(100) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  status ENUM('active','suspended','pending') NOT NULL DEFAULT 'active',
  email_verified TINYINT(1) NOT NULL DEFAULT 0,
  two_factor_enabled TINYINT(1) NOT NULL DEFAULT 0,
  two_factor_secret VARCHAR(255) NULL,
  credit_balance_thb DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_users_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id BIGINT UNSIGNED NOT NULL,
  role_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, role_id),
  CONSTRAINT fk_ur_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ur_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id BIGINT UNSIGNED PRIMARY KEY,
  company VARCHAR(150) DEFAULT '',
  phone VARCHAR(50) DEFAULT '',
  country VARCHAR(80) DEFAULT 'Thailand',
  timezone VARCHAR(64) DEFAULT 'Asia/Bangkok',
  CONSTRAINT fk_up_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id CHAR(36) PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  ip_address VARCHAR(45) NOT NULL,
  user_agent VARCHAR(255) NOT NULL,
  remember_me TINYINT(1) NOT NULL DEFAULT 0,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_expires (expires_at),
  CONSTRAINT fk_sess_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS password_resets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_verifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  pending_email VARCHAR(190) NOT NULL DEFAULT '',
  expires_at DATETIME NOT NULL,
  verified_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ev_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS two_factor_recovery_codes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  code_hash CHAR(64) NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_2fa_user (user_id),
  CONSTRAINT fk_2fa_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  success TINYINT(1) NOT NULL,
  reason VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_la_email_time (email, created_at),
  INDEX idx_la_ip_time (ip_address, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hosting_plans (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  tagline VARCHAR(190) NOT NULL,
  tier_type ENUM('free','premium') NOT NULL,
  disk_mb INT UNSIGNED NOT NULL,
  bandwidth_mb INT UNSIGNED NOT NULL,
  max_websites INT UNSIGNED NOT NULL,
  max_databases INT UNSIGNED NOT NULL,
  max_domains INT UNSIGNED NOT NULL,
  max_subdomains INT UNSIGNED NOT NULL,
  monthly_price_thb DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  annual_price_thb DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  php_version VARCHAR(16) NOT NULL DEFAULT '8.2',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS server_nodes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_code VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  hostname VARCHAR(190) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  region VARCHAR(64) NOT NULL,
  os_name VARCHAR(100) NOT NULL DEFAULT 'Ubuntu 24.04 LTS',
  web_server VARCHAR(100) NOT NULL DEFAULT 'Nginx + PHP-FPM 8.2',
  status ENUM('online','offline','degraded','maintenance','pending') NOT NULL DEFAULT 'pending',
  maintenance_mode TINYINT(1) NOT NULL DEFAULT 0,
  total_disk_mb INT UNSIGNED NOT NULL,
  used_disk_mb INT UNSIGNED NOT NULL DEFAULT 0,
  total_ram_mb INT UNSIGNED NOT NULL,
  used_ram_mb INT UNSIGNED NOT NULL DEFAULT 0,
  max_accounts INT UNSIGNED NOT NULL DEFAULT 200,
  active_accounts INT UNSIGNED NOT NULL DEFAULT 0,
  cpu_usage_pct DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  bandwidth_mbps DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  uptime_seconds BIGINT UNSIGNED NOT NULL DEFAULT 0,
  weight INT UNSIGNED NOT NULL DEFAULT 100,
  is_local_host TINYINT(1) NOT NULL DEFAULT 0,
  agent_endpoint VARCHAR(255) NOT NULL DEFAULT '',
  node_agent_url VARCHAR(255) NULL,
  agent_token_hash CHAR(64) NULL,
  last_heartbeat_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_nonces (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_code VARCHAR(60) NOT NULL,
  nonce VARCHAR(120) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_node_nonce (node_code, nonce)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS node_heartbeats (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_id INT UNSIGNED NOT NULL,
  status VARCHAR(32) NOT NULL,
  apache_status VARCHAR(32) NOT NULL DEFAULT 'active',
  nginx_status VARCHAR(32) NOT NULL DEFAULT 'active',
  mysql_status VARCHAR(32) NOT NULL DEFAULT 'active',
  php_fpm_status VARCHAR(32) NOT NULL DEFAULT 'active',
  uptime_seconds BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_nh_node FOREIGN KEY (node_id) REFERENCES server_nodes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS node_metrics (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_id INT UNSIGNED NOT NULL,
  cpu_pct DECIMAL(5,2) NOT NULL,
  ram_pct DECIMAL(5,2) NOT NULL,
  disk_pct DECIMAL(5,2) NOT NULL,
  network_mbps DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  disk_io_mbps DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_nm_node_time (node_id, recorded_at),
  CONSTRAINT fk_nm_node FOREIGN KEY (node_id) REFERENCES server_nodes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hosting_accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_code VARCHAR(32) NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  plan_id INT UNSIGNED NOT NULL,
  node_id INT UNSIGNED NOT NULL,
  system_username VARCHAR(40) NOT NULL UNIQUE,
  primary_domain VARCHAR(190) NOT NULL,
  status ENUM('provisioning','active','suspended','expired','failed','deleted') NOT NULL DEFAULT 'provisioning',
  disk_used_mb DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  bandwidth_used_mb DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  ftp_host VARCHAR(190) NOT NULL DEFAULT '',
  ftp_username VARCHAR(64) NOT NULL DEFAULT '',
  ftp_port INT UNSIGNED NOT NULL DEFAULT 22,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ha_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ha_plan FOREIGN KEY (plan_id) REFERENCES hosting_plans(id),
  CONSTRAINT fk_ha_node FOREIGN KEY (node_id) REFERENCES server_nodes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hosting_websites (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  domain_name VARCHAR(190) NOT NULL,
  document_root VARCHAR(255) NOT NULL,
  php_version VARCHAR(16) NOT NULL DEFAULT '8.2',
  ssl_enabled TINYINT(1) NOT NULL DEFAULT 0,
  force_https TINYINT(1) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_hw_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  CONSTRAINT fk_hw_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS domains (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  account_id BIGINT UNSIGNED NULL,
  domain_name VARCHAR(190) NOT NULL UNIQUE,
  domain_type ENUM('external','registered','subdomain') NOT NULL,
  role ENUM('primary','addon','subdomain') NOT NULL DEFAULT 'primary',
  status ENUM('pending','verified','active','suspended','expired') NOT NULL DEFAULT 'pending',
  redirect_url VARCHAR(255) NULL,
  cloudflare_zone_id VARCHAR(64) NULL,
  expires_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_dom_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_dom_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS domain_verifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  domain_id BIGINT UNSIGNED NOT NULL,
  method VARCHAR(16) NOT NULL DEFAULT 'TXT',
  txt_host VARCHAR(190) NOT NULL,
  txt_value VARCHAR(190) NOT NULL,
  verified TINYINT(1) NOT NULL DEFAULT 0,
  checked_at DATETIME NULL,
  CONSTRAINT fk_dv_dom FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dns_providers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_name VARCHAR(64) NOT NULL UNIQUE,
  account_label VARCHAR(120) NOT NULL,
  encrypted_api_token TEXT NULL,
  default_zone_id VARCHAR(64) NULL,
  default_zone_name VARCHAR(190) NULL,
  is_configured TINYINT(1) NOT NULL DEFAULT 0,
  last_verified_at DATETIME NULL,
  last_error TEXT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS domain_records (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  domain_id BIGINT UNSIGNED NOT NULL,
  cloudflare_record_id VARCHAR(64) NULL,
  record_type VARCHAR(16) NOT NULL,
  name VARCHAR(190) NOT NULL,
  content VARCHAR(512) NOT NULL,
  ttl INT UNSIGNED NOT NULL DEFAULT 300,
  priority INT UNSIGNED NULL,
  proxied TINYINT(1) NOT NULL DEFAULT 1,
  sync_status VARCHAR(32) NOT NULL DEFAULT 'local',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_dr_dom FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ssl_certificates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  domain_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  provider VARCHAR(64) NOT NULL DEFAULT 'LetsEncrypt',
  challenge_type VARCHAR(16) NOT NULL DEFAULT 'HTTP-01',
  status ENUM('pending','active','expiring','expired','failed','revoked') NOT NULL DEFAULT 'pending',
  force_https TINYINT(1) NOT NULL DEFAULT 1,
  auto_renew TINYINT(1) NOT NULL DEFAULT 1,
  cert_path VARCHAR(512) NULL,
  revoked_at DATETIME NULL,
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  CONSTRAINT fk_ssl_dom FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE,
  CONSTRAINT fk_ssl_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `databases` (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  db_name VARCHAR(64) NOT NULL UNIQUE,
  charset VARCHAR(32) NOT NULL DEFAULT 'utf8mb4',
  size_mb DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_db_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  CONSTRAINT fk_db_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS database_users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  database_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  db_username VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NULL,
  privileges VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_dbu_db FOREIGN KEY (database_id) REFERENCES `databases`(id) ON DELETE CASCADE,
  CONSTRAINT fk_dbu_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS orders (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_number VARCHAR(64) NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  plan_id INT UNSIGNED NOT NULL,
  billing_cycle ENUM('monthly','annual','one_time') NOT NULL,
  subtotal_thb DECIMAL(12,2) NOT NULL,
  discount_thb DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  tax_vat_thb DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_thb DECIMAL(12,2) NOT NULL,
  promo_code VARCHAR(40) NULL,
  status ENUM('pending','paid','failed','refunded','cancelled') NOT NULL DEFAULT 'pending',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ord_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ord_plan FOREIGN KEY (plan_id) REFERENCES hosting_plans(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  description VARCHAR(255) NOT NULL,
  quantity INT UNSIGNED NOT NULL DEFAULT 1,
  unit_price_thb DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_oi_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  gateway ENUM('free','stripe','paypal','promptpay','custom') NOT NULL,
  transaction_id VARCHAR(120) NOT NULL UNIQUE,
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  amount_thb DECIMAL(12,2) NOT NULL,
  status ENUM('pending','paid','failed','refunded') NOT NULL DEFAULT 'pending',
  webhook_verified TINYINT(1) NOT NULL DEFAULT 0,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pay_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_pay_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  account_id BIGINT UNSIGNED NULL,
  plan_id INT UNSIGNED NOT NULL,
  billing_cycle VARCHAR(32) NOT NULL,
  auto_renew TINYINT(1) NOT NULL DEFAULT 1,
  status ENUM('active','past_due','cancelled','expired') NOT NULL DEFAULT 'active',
  current_period_end DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sub_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sub_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE SET NULL,
  CONSTRAINT fk_sub_plan FOREIGN KEY (plan_id) REFERENCES hosting_plans(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  invoice_number VARCHAR(64) NOT NULL UNIQUE,
  order_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  amount_thb DECIMAL(12,2) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'paid',
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_inv_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_inv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id VARCHAR(120) NOT NULL UNIQUE,
  gateway VARCHAR(40) NOT NULL DEFAULT 'stripe',
  event_type VARCHAR(80) NOT NULL,
  order_number VARCHAR(64) NOT NULL DEFAULT '',
  transaction_id VARCHAR(120) NULL,
  payload_hash CHAR(64) NOT NULL DEFAULT '',
  payload_json LONGTEXT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'processed',
  processed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS backups (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  backup_type ENUM('website','database','full') NOT NULL,
  filename VARCHAR(255) NOT NULL,
  file_path VARCHAR(512) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  checksum_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'completed',
  retention_days INT UNSIGNED NOT NULL DEFAULT 30,
  error_log TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bkp_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  CONSTRAINT fk_bkp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS backup_schedules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  frequency ENUM('daily','weekly','monthly') NOT NULL DEFAULT 'weekly',
  backup_type ENUM('website','database','full') NOT NULL DEFAULT 'full',
  retention_days INT UNSIGNED NOT NULL DEFAULT 30,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  last_run_at DATETIME NULL,
  next_run_at DATETIME NULL,
  CONSTRAINT fk_bs_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  CONSTRAINT fk_bs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hosting_usage (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  disk_mb DECIMAL(12,2) NOT NULL,
  bandwidth_mb DECIMAL(12,2) NOT NULL,
  requests_count BIGINT UNSIGNED NOT NULL DEFAULT 0,
  recorded_date DATE NOT NULL,
  CONSTRAINT fk_hu_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provisioning_jobs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  node_id INT UNSIGNED NOT NULL,
  action VARCHAR(64) NOT NULL,
  status ENUM('queued','running','completed','rolled_back','failed') NOT NULL DEFAULT 'queued',
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  error_message TEXT NULL,
  retry_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME NULL,
  CONSTRAINT fk_pj_acct FOREIGN KEY (account_id) REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  CONSTRAINT fk_pj_node FOREIGN KEY (node_id) REFERENCES server_nodes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provisioning_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_id BIGINT UNSIGNED NOT NULL,
  step_order INT UNSIGNED NOT NULL,
  step_name VARCHAR(120) NOT NULL,
  status VARCHAR(32) NOT NULL,
  detail TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pl_job FOREIGN KEY (job_id) REFERENCES provisioning_jobs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_tickets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ticket_number VARCHAR(32) NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  assigned_to BIGINT UNSIGNED NULL,
  subject VARCHAR(255) NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'Technical',
  priority ENUM('low','normal','high','urgent') NOT NULL DEFAULT 'normal',
  status ENUM('open','answered','customer_reply','closed') NOT NULL DEFAULT 'open',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_st_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_messages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ticket_id BIGINT UNSIGNED NOT NULL,
  sender_id BIGINT UNSIGNED NOT NULL,
  message TEXT NOT NULL,
  attachment_name VARCHAR(255) NULL,
  is_internal_note TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sm_ticket FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE,
  CONSTRAINT fk_sm_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(190) NOT NULL,
  body TEXT NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  actor_email VARCHAR(190) NOT NULL DEFAULT 'system',
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id VARCHAR(120) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  detail TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_al_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO roles (name, description) VALUES
('customer', 'Public hosting customer'),
('support', 'Customer support specialist'),
('admin', 'Platform administrator'),
('super_admin', 'Full infrastructure & billing super admin');

INSERT IGNORE INTO hosting_plans (slug, name, tagline, tier_type, disk_mb, bandwidth_mb, max_websites, max_databases, max_domains, max_subdomains, monthly_price_thb, annual_price_thb, php_version) VALUES
('free', 'Free Hosting', 'For personal sites & testing', 'free', 500, 5120, 1, 1, 1, 1, 0.00, 0.00, '8.2'),
('starter', 'Starter', 'For growing blogs & portfolios', 'premium', 5120, 51200, 3, 5, 5, 10, 149.00, 1490.00, '8.2'),
('business', 'Business', 'For production SaaS & teams', 'premium', 20480, 204800, 10, 20, 20, 50, 399.00, 3990.00, '8.3'),
('premium', 'Premium', 'For high-traffic multi-site fleets', 'premium', 51200, 512000, 30, 50, 50, 150, 899.00, 8990.00, '8.3');

SET FOREIGN_KEY_CHECKS = 1;
