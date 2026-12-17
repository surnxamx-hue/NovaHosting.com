import { useEffect, useState } from 'react';
import { apiRequest, getAuthToken, setAuthToken } from './api/client';
import type { StoragePoolSummary, ToastMessage, User } from './types';
import { type Locale, t } from './i18n/translations';
import { ToastStack } from './components/ToastStack';
import { PublicSite } from './components/PublicSite';
import './gonova-orbit.css';
import { AuthView } from './components/AuthView';
import { CustomerPortal } from './components/CustomerPortal';
import { AdminPortal } from './components/AdminPortal';
import { AuthTokenPage } from './components/AuthTokenPage';
import { normalizeSessionUser, hasAdminPortalAccess, canManageHostingPlans, canAccessAdminTab } from './lib/auth-session';
import { navigateDocument, resolveNovaRoute } from './routing';

export default function App() {
  const route = resolveNovaRoute(window.location.pathname);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!getAuthToken());
  const [storagePool, setStoragePool] = useState<StoragePoolSummary | null>(null);
  const isDark = true;
  const [lang, setLang] = useState<Locale>(() => {
    try { return window.localStorage.getItem('nova_lang') === 'en' ? 'en' : 'th'; } catch { return 'th'; }
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    document.documentElement.classList.add('dark');
    document.documentElement.lang = lang;
    try { window.localStorage.setItem('nova_theme', 'dark'); window.localStorage.setItem('nova_lang', lang); } catch { /* storage unavailable */ }
  }, [lang]);

  useEffect(() => {
    apiRequest<{ storagePool: StoragePoolSummary }>('/public/storage-pool').then(r => setStoragePool(r.storagePool)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!getAuthToken()) { setAuthReady(true); return; }
    apiRequest<{ user: User }>('/auth/me')
      .then(r => { const restored = normalizeSessionUser(r); if (!restored) { setAuthToken(null); setUser(null); return; } setUser(restored); })
      .catch(() => { setAuthToken(null); setUser(null); })
      .finally(() => setAuthReady(true));
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if ((route.area === 'customer' || route.area === 'admin') && !user) {
      navigateDocument('/login');
      return;
    }
    if (route.area === 'admin' && user && !hasAdminPortalAccess(user)) {
      navigateDocument('/portal/overview');
      return;
    }
    if (route.area === 'admin' && user && !canAccessAdminTab(user, route.tab)) {
      navigateDocument('/admin/dashboard');
    }
  }, [authReady, route.area, user]);

  function toggleLang(next?: Locale) { setLang(prev => next ?? (prev === 'th' ? 'en' : 'th')); }
  function notify(type: 'success' | 'error' | 'info', title: string, detail?: string) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts(prev => [...prev, { id, type, title, detail }]);
    window.setTimeout(() => setToasts(prev => prev.filter(item => item.id !== id)), 4500);
  }
  async function handleLogout() {
    try { await apiRequest('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    setAuthToken(null); setUser(null); navigateDocument('/');
  }
  function handleAuthSuccess(authedUser: User) {
    setUser(authedUser);
    const admin = hasAdminPortalAccess(authedUser);
    navigateDocument(admin ? '/admin/dashboard' : '/portal/overview');
  }

  return (
    <>
      {!authReady ? <div className="min-h-screen grid place-items-center text-slate-400">Loading NOVA…</div> : null}
      {authReady && route.area === 'public' && <PublicSite storagePool={storagePool} user={user} isDark={isDark} lang={lang}
        onToggleTheme={() => {}} onToggleLang={toggleLang}
        onOpenAuth={mode => navigateDocument(mode === 'register' ? '/register' : mode === 'admin' ? '/admin-login' : '/login')}
        onLaunchHosting={() => navigateDocument(user ? '/portal/hosting' : '/register')}
        onOpenPortal={() => navigateDocument(!user ? '/login' : hasAdminPortalAccess(user) ? '/admin/dashboard' : '/portal/overview')}
        onNotify={notify} />}
      {route.area === 'token' && <AuthTokenPage mode={route.mode} lang={lang} />}
      {authReady && route.area === 'auth' && <AuthView initialMode={route.mode === 'forgot' ? 'login' : route.mode} lang={lang} onToggleLang={toggleLang}
        onBack={() => navigateDocument('/')} onSuccess={handleAuthSuccess} onNotify={notify} />}
      {authReady && route.area === 'customer' && user && <CustomerPortal user={user} isDark={isDark} lang={lang} initialTab={route.tab}
        onToggleTheme={() => {}} onToggleLang={toggleLang}
        onSwitchAdmin={() => navigateDocument('/admin/dashboard')} onOpenPublic={() => navigateDocument('/')} onLogout={handleLogout} onNotify={notify} />}
      {authReady && route.area === 'admin' && user && <AdminPortal initialTab={route.tab} user={user} isDark={isDark} lang={lang}
        onToggleTheme={() => {}} onToggleLang={toggleLang}
        onSwitchCustomer={() => navigateDocument('/portal/overview')} onOpenPublic={() => navigateDocument('/')} onLogout={handleLogout} onNotify={notify} />}
      {authReady && route.area === 'not-found' && <main className="min-h-screen grid place-items-center text-center text-slate-300"><div><h1 className="text-2xl font-semibold">404</h1><p className="mt-2">Page not found</p><a className="mt-4 inline-block text-cyan-400" href="/">Return home</a></div></main>}
      <ToastStack toasts={toasts} lang={lang} onDismiss={id => setToasts(prev => prev.filter(item => item.id !== id))} />
    </>
  );
}
