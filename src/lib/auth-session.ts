import type { User } from '../types';
export function normalizeSessionUser(response: unknown): User | null {
  if (!response || typeof response !== 'object') return null;
  const payload = response as { user?: unknown; roles?: unknown };
  if (!payload.user || typeof payload.user !== 'object') return null;
  const rawUser = payload.user as Record<string, unknown>;
  if (typeof rawUser.id !== 'number' || typeof rawUser.email !== 'string' || typeof rawUser.full_name !== 'string') return null;
  const source = Array.isArray(payload.roles) ? payload.roles : rawUser.roles;
  const roles = Array.isArray(source) ? source.filter((r): r is string => typeof r === 'string') : [];
  return { ...(rawUser as unknown as User), roles };
}
export function hasAdminPortalAccess(user: { roles?: unknown } | null | undefined): boolean {
  return Array.isArray(user?.roles) && user.roles.some(r => r === 'admin' || r === 'super_admin' || r === 'support');
}
export function canManageHostingPlans(user: { roles?: unknown } | null | undefined): boolean {
  return Array.isArray(user?.roles) && user.roles.some(r => r === 'admin' || r === 'super_admin');
}

export function canAccessAdminTab(user: { roles?: unknown } | null | undefined, tab: string): boolean {
  if (!hasAdminPortalAccess(user)) return false;
  const roles = Array.isArray(user?.roles) ? user.roles : [];
  if (roles.includes('admin') || roles.includes('super_admin')) return true;
  return ['dashboard', 'hosting', 'websites', 'domains', 'ssl', 'tickets'].includes(tab);
}
