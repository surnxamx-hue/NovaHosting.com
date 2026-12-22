-- PostgreSQL equivalent of D1 0004_php_runtime.sql.
BEGIN;
CREATE TABLE IF NOT EXISTS php_runtime_instances (
  id BIGSERIAL PRIMARY KEY,
  website_id BIGINT NOT NULL UNIQUE REFERENCES hosting_websites(id) ON DELETE CASCADE,
  account_id BIGINT NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  node_id BIGINT NOT NULL REFERENCES server_nodes(id),
  runtime_key VARCHAR(128) NOT NULL UNIQUE,
  container_id VARCHAR(255),
  image VARCHAR(255) NOT NULL,
  php_version VARCHAR(16) NOT NULL CHECK (php_version IN ('8.2', '8.3')),
  web_server VARCHAR(16) NOT NULL DEFAULT 'apache' CHECK (web_server = 'apache'),
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'provisioning', 'running', 'stopped', 'suspended', 'failed', 'deleting', 'deleted')),
  storage_prefix TEXT NOT NULL,
  cpu_millicores INT NOT NULL DEFAULT 500,
  memory_mb INT NOT NULL DEFAULT 512,
  disk_mb INT NOT NULL DEFAULT 2048,
  max_processes INT NOT NULL DEFAULT 64,
  last_health_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_php_runtime_node_status ON php_runtime_instances(node_id, status);
CREATE INDEX IF NOT EXISTS idx_php_runtime_account ON php_runtime_instances(account_id);

CREATE TABLE IF NOT EXISTS runtime_commands (
  id BIGSERIAL PRIMARY KEY,
  runtime_id BIGINT NOT NULL REFERENCES php_runtime_instances(id) ON DELETE CASCADE,
  node_id BIGINT NOT NULL REFERENCES server_nodes(id),
  action VARCHAR(20) NOT NULL CHECK (action IN ('provision', 'start', 'stop', 'restart', 'suspend', 'resume', 'delete')),
  idempotency_key VARCHAR(190) NOT NULL UNIQUE,
  payload_json JSONB NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'dispatched', 'running', 'completed', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  dispatched_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_runtime_commands_dispatch ON runtime_commands(node_id, status, available_at, id);

CREATE TABLE IF NOT EXISTS runtime_events (
  id BIGSERIAL PRIMARY KEY,
  runtime_id BIGINT NOT NULL REFERENCES php_runtime_instances(id) ON DELETE CASCADE,
  node_id BIGINT NOT NULL REFERENCES server_nodes(id),
  event_type VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_runtime_events_runtime ON runtime_events(runtime_id, id DESC);

CREATE TABLE IF NOT EXISTS runtime_database_bindings (
  id BIGSERIAL PRIMARY KEY,
  runtime_id BIGINT NOT NULL UNIQUE REFERENCES php_runtime_instances(id) ON DELETE CASCADE,
  database_id BIGINT NOT NULL UNIQUE REFERENCES databases(id) ON DELETE CASCADE,
  database_host VARCHAR(255) NOT NULL,
  database_port INT NOT NULL DEFAULT 3306,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMIT;
