-- Dedicated persistent request throttling for email endpoints.
-- Keep these records separate from login_attempts so mail requests cannot
-- trigger login lockouts or appear as failed sign-in events.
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
