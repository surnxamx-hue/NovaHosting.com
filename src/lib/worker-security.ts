export function isPublicPhpBundlePath(pathname: string): boolean {
  return pathname.replace(/\/+$/, '').toLowerCase() === '/api/public/php-bundle';
}

export function withTrustedClientIp(request: Request): Request {
  const cloudflareClientIp = request.headers.get('CF-Connecting-IP');
  if (cloudflareClientIp === null) return request;

  const headers = new Headers(request.headers);
  headers.set('X-Forwarded-For', cloudflareClientIp);
  return new Request(request, { headers });
}

export function withWorkerSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', "frame-ancestors 'none'");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
