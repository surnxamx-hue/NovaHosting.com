-- PostgreSQL upgrade for heartbeat nonce storage.
-- Idempotent: existing nonce rows are preserved and old node_id/used_at columns are not dropped.

BEGIN;

CREATE TABLE IF NOT EXISTS postgres_schema_migrations (
  name VARCHAR(200) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE agent_nonces ADD COLUMN IF NOT EXISTS node_code VARCHAR(60);
ALTER TABLE agent_nonces ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE agent_nonces ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE agent_nonces ALTER COLUMN nonce TYPE VARCHAR(200);

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'agent_nonces'
      AND column_name = 'node_id'
  ) THEN
    EXECUTE '
      UPDATE agent_nonces a
      SET node_code = COALESCE(sn.node_code, ''unknown'')
      FROM server_nodes sn
      WHERE a.node_id = sn.id
        AND (a.node_code IS NULL OR btrim(a.node_code) = '''')
    ';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'agent_nonces'
      AND column_name = 'used_at'
  ) THEN
    EXECUTE '
      UPDATE agent_nonces
      SET expires_at = COALESCE(used_at, NOW()) + INTERVAL ''10 minutes''
      WHERE expires_at IS NULL
    ';
  END IF;
END
$migration$;

UPDATE agent_nonces
SET node_code = 'unknown'
WHERE node_code IS NULL OR btrim(node_code) = '';

UPDATE agent_nonces
SET expires_at = COALESCE(created_at, NOW()) + INTERVAL '10 minutes'
WHERE expires_at IS NULL;

UPDATE agent_nonces
SET created_at = NOW()
WHERE created_at IS NULL;

ALTER TABLE agent_nonces ALTER COLUMN node_code SET NOT NULL;
ALTER TABLE agent_nonces ALTER COLUMN expires_at SET NOT NULL;
ALTER TABLE agent_nonces ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE agent_nonces ALTER COLUMN created_at SET DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_agent_nonces_expires ON agent_nonces(expires_at);
CREATE INDEX IF NOT EXISTS idx_agent_nonces_node_code ON agent_nonces(node_code);

INSERT INTO postgres_schema_migrations (name)
VALUES ('0003_postgres_agent_nonces')
ON CONFLICT (name) DO NOTHING;

COMMIT;
