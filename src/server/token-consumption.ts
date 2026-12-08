/**
 * `used_at` and `verified_at` are TIMESTAMPTZ in PostgreSQL and ISO text
 * timestamps in SQLite/D1. Keep the marker a plain ISO-8601 timestamp so the
 * same value is valid in every supported database.
 */
export function createTokenConsumeMarker(): string {
  return new Date().toISOString();
}
