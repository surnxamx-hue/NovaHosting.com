-- Per-website PHP/Apache runtime metadata and durable command outbox.
-- Website files remain in the configured Supabase S3-compatible bucket; no R2 binding is used.
CREATE TABLE IF NOT EXISTS php_runtime_instances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  website_id INTEGER NOT NULL UNIQUE REFERENCES hosting_websites(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES hosting_accounts(id) ON DELETE CASCADE,
  node_id INTEGER NOT NULL REFERENCES server_nodes(id),
  runtime_key TEXT NOT NULL UNIQUE,
  container_id TEXT,
  image TEXT NOT NULL,
  php_version TEXT NOT NULL CHECK (php_version IN ('8.2', '8.3')),
  web_server TEXT NOT NULL DEFAULT 'apache' CHECK (web_server = 'apache'),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'provisioning', 'running', 'stopped', 'suspended', 'failed', 'deleting', 'deleted')),
  storage_prefix TEXT NOT NULL,
  cpu_millicores INTEGER NOT NULL DEFAULT 500,
  memory_mb INTEGER NOT NULL DEFAULT 512,
  disk_mb INTEGER NOT NULL DEFAULT 2048,
  max_processes INTEGER NOT NULL DEFAULT 64,
  last_health_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_php_runtime_node_status ON php_runtime_instances(node_id, status);
CREATE INDEX IF NOT EXISTS idx_php_runtime_account ON php_runtime_instances(account_id);

CREATE TABLE IF NOT EXISTS runtime_commands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  runtime_id INTEGER NOT NULL REFERENCES php_runtime_instances(id) ON DELETE CASCADE,
  node_id INTEGER NOT NULL REFERENCES server_nodes(id),
  action TEXT NOT NULL CHECK (action IN ('provision', 'start', 'stop', 'restart', 'suspend', 'resume', 'delete')),
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'dispatched', 'running', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TEXT NOT NULL DEFAULT (datetime('now')),
  dispatched_at TEXT,
  lease_expires_at TEXT,
  completed_at TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_runtime_commands_dispatch ON runtime_commands(node_id, status, available_at, id);

CREATE TABLE IF NOT EXISTS runtime_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  runtime_id INTEGER NOT NULL REFERENCES php_runtime_instances(id) ON DELETE CASCADE,
  node_id INTEGER NOT NULL REFERENCES server_nodes(id),
  event_type TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_runtime_events_runtime ON runtime_events(runtime_id, id DESC);

CREATE TABLE IF NOT EXISTS runtime_database_bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  runtime_id INTEGER NOT NULL UNIQUE REFERENCES php_runtime_instances(id) ON DELETE CASCADE,
  database_id INTEGER NOT NULL UNIQUE REFERENCES databases(id) ON DELETE CASCADE,
  database_host TEXT NOT NULL,
  database_port INTEGER NOT NULL DEFAULT 3306,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
