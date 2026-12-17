export type CustomerRoute = 'overview' | 'hosting' | 'websites' | 'domains' | 'dns' | 'files' | 'databases' | 'ssl' | 'sftp' | 'backups' | 'usage' | 'billing' | 'tickets' | 'settings';
export type AdminRoute = 'dashboard' | 'users' | 'plans' | 'hosting' | 'websites' | 'domains' | 'dns' | 'orders' | 'payments' | 'subscriptions' | 'invoices' | 'nodes' | 'monitoring' | 'ssl' | 'backups' | 'tickets' | 'logs' | 'security' | 'settings';
const customerRoutes = new Set<CustomerRoute>(['overview','hosting','websites','domains','dns','files','databases','ssl','sftp','backups','usage','billing','tickets','settings']);
const adminRoutes = new Set<AdminRoute>(['dashboard','users','plans','hosting','websites','domains','dns','orders','payments','subscriptions','invoices','nodes','monitoring','ssl','backups','tickets','logs','security','settings']);
export function resolveNovaRoute(pathname: string) {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { area: 'public' as const };
  if (path === '/login') return { area: 'auth' as const, mode: 'login' as const };
  if (path === '/register') return { area: 'auth' as const, mode: 'register' as const };
  if (path === '/admin-login') return { area: 'auth' as const, mode: 'admin' as const };
  if (path === '/forgot-password') return { area: 'auth' as const, mode: 'forgot' as const };
  if (path === '/reset-password') return { area: 'token' as const, mode: 'reset' as const };
  if (path === '/verify-email') return { area: 'token' as const, mode: 'verify' as const };
  if (path.startsWith('/portal/')) {
    const tab = path.slice('/portal/'.length) as CustomerRoute;
    return customerRoutes.has(tab) ? { area: 'customer' as const, tab } : { area: 'not-found' as const };
  }
  if (path.startsWith('/admin/')) {
    const tab = path.slice('/admin/'.length) as AdminRoute;
    return adminRoutes.has(tab) ? { area: 'admin' as const, tab } : { area: 'not-found' as const };
  }
  return { area: 'not-found' as const };
}
export function navigateDocument(path: string): void {
  if (typeof window !== 'undefined' && window.location.pathname !== path) window.location.assign(path);
}
