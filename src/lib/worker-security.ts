export function isPublicPhpBundlePath(pathname: string): boolean {
  return pathname.replace(/\/+$/, '').toLowerCase() === '/api/public/php-bundle';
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

export function blockPublicPhpBundleRequest(request: Request): Response | null {
  if (!isPublicPhpBundlePath(new URL(request.url).pathname)) return null;
  return withWorkerSecurityHeaders(new Response(null, { status: 404 }));
}

export function withTrustedClientIp<T extends Request>(request: T): T {
  const cloudflareClientIp = request.headers.get('CF-Connecting-IP');
  if (cloudflareClientIp === null) return request;

  const headers = new Headers(request.headers);
  headers.set('X-Forwarded-For', cloudflareClientIp);
  return new Request(request, { headers }) as T;
}
