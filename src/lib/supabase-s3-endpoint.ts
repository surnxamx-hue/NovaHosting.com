export function validateSupabaseS3Endpoint(endpoint: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error('Supabase S3 endpoint must be a valid URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Supabase S3 endpoint must use HTTPS.');
  }
  if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
    throw new Error('Supabase S3 endpoint must not include credentials, a custom port, query, or fragment.');
  }
  if (!/^[a-z0-9][a-z0-9-]*\.(?:storage\.)?supabase\.co$/i.test(parsed.hostname)) {
    throw new Error('Only Supabase Storage S3 endpoints are allowed; other S3-compatible providers are disabled.');
  }
  if (parsed.pathname.replace(/\/$/, '') !== '/storage/v1/s3') {
    throw new Error('Supabase S3 endpoint path must be /storage/v1/s3.');
  }

  return parsed;
}
