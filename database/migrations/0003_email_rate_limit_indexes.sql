-- Index persistent login_attempts records used by email endpoint rate limits.
CREATE INDEX IF NOT EXISTS idx_login_attempts_email_ip_reason_time
  ON login_attempts(email, ip_address, reason, created_at);
