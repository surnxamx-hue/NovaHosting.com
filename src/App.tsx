import { useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from './api/client';
import type { StoragePoolSummary, ToastMessage, User } from './types';
import { type Locale, t } from './i18n/translations';
import { ToastStack } from './components/ToastStack';
import { PublicSite } from './components/PublicSite';
import { AuthView } from './components/AuthView';
import { CustomerPortal } from './components/CustomerPortal';
import { AdminPortal } from './components/AdminPortal';
import { AuthTokenPage } from './components/AuthTokenPage';

type AppView = 'public' | 'auth' | 'customer' | 'admin' | 'token';
type AuthMode = 'login' | 'register' | 'admin';

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/home';
  return pathname.replace(/\/+$/, '') || '/home';
}

function pathToState(pathname: string): { view: AppView; authMode: AuthMode } {
  const path = normalizePath(pathname);
  switch (path) {
    case '/login':
      return { view: 'auth', authMode: 'login' };
    case '/register':
      return { view: 'auth', authMode: 'register' };
    case '/admin/login':
      return { view: 'auth', authMode: 'admin' };
    case '/dashboard':
    case '/portal':
      return { view: 'customer', authMode: 'login' };
    case '/admin':
      return { view: 'admin', authMode: 'admin' };
    case '/reset-password':
    case '/verify-email':
      return { view: 'token', authMode: 'login' };
    case '/home':
    default:
      return { view: 'public', authMode: 'login' };
  }
}

function viewToPath(view: AppView, authMode: AuthMode): string {
  switch (view) {
    case 'auth':
      if (authMode === 'register') return '/register';
      if (authMode === 'admin') return '/admin/login';
      return '/login';
    case 'customer':
      return '/dashboard';
    case 'admin':
      return '/admin';
    case 'token':
      return normalizePath(window.location.pathname);
    case 'public':
    default:
      return '/home';
  }
}

function navigate(path: string, replace = false) {
  const next = normalizePath(path);
  if (normalizePath(window.location.pathname) === next) return;
  if (replace) window.history.replaceState({}, '', next);
  else window.history.pushState({}, '', next);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export default function App() {
  const initial = pathToState(window.location.pathname);
  const [view, setView] = useState<AppView>(initial.view);
  const [authMode, setAuthMode] = useState<AuthMode>(initial.authMode);
  const [user, setUser] = useState<User | null>(null);
  const [storagePool, setStoragePool] = useState<StoragePoolSummary | null>(null);
  const [isDark, setIsDark] = useState(() => {
    try {
      const saved = window.localStorage.getItem('nova_theme');
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });
  const [lang, setLang] = useState<Locale>(() => {
    try {
      const saved = window.localStorage.getItem('nova_lang');
      return saved === 'en' ? 'en' : 'th';
    } catch {
      return 'th';
    }
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [customerInitialTab, setCustomerInitialTab] = useState<'overview' | 'hosting' | 'billing'>('overview');

  useEffect(() => {
    const onPopState = () => {
      const next = pathToState(window.location.pathname);
      setView(next.view);
      setAuthMode(next.authMode);
    };
    window.addEventListener('popstate', onPopState);
    // Normalize bare "/" to "/home" without creating history noise.
    if (window.location.pathname === '/' || window.location.pathname === '') {
      window.history.replaceState({}, '', '/home');
    }
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const desired = viewToPath(view, authMode);
    if (normalizePath(window.location.pathname) !== desired) {
      window.history.replaceState({}, '', desired);
    }
  }, [view, authMode]);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem('nova_theme', isDark ? 'dark' : 'light');
    } catch {
      // ignore storage failure
    }
  }, [isDark]);

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      window.localStorage.setItem('nova_lang', lang);
    } catch {
      // ignore storage failure
    }
  }, [lang]);

  function toggleLang(next?: Locale) {
    setLang((prev) => next ?? (prev === 'th' ? 'en' : 'th'));
  }

  function notify(type: 'success' | 'error' | 'info', title: string, detail?: string) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, title, detail }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((tItem) => tItem.id !== id));
    }, 4500);
  }

  function goPublic() {
    setView('public');
    navigate('/home');
  }

  function goAuth(mode: AuthMode) {
    setAuthMode(mode);
    setView('auth');
    navigate(viewToPath('auth', mode));
  }

  function goCustomer() {
    setView('customer');
    navigate('/dashboard');
  }

  function goAdmin() {
    setView('admin');
    navigate('/admin');
  }

  async function loadStoragePool() {
    try {
      const res = await apiRequest<{ storagePool: StoragePoolSummary }>('/public/storage-pool');
      setStoragePool(res.storagePool);
    } catch {
      // handled silently on initial boot
    }
  }

  useEffect(() => {
    loadStoragePool();
  }, []);

  // Guard authenticated routes when session is missing.
  useEffect(() => {
    if ((view === 'customer' || view === 'admin') && !user) {
      goAuth(view === 'admin' ? 'admin' : 'login');
    }
  }, [view, user]);

  function handleLaunchHosting() {
    setCustomerInitialTab('hosting');
    if (!user) {
      goAuth('register');
      notify(
        'info',
        t(lang, 'เปิดใช้งานพื้นที่โฮสติ้งรวม', 'Launch Unified Storage Hosting'),
        t(lang, 'เข้าสู่ระบบหรือสมัครสมาชิกเพื่อรับพื้นที่โฮสติ้งรวมสูงสุดทุกโหนด', 'Sign in or register to provision from the unified cluster storage pool.')
      );
      return;
    }
    goCustomer();
  }

  function handleAuthSuccess(authedUser: User) {
    setUser(authedUser);
    const isAdmin = authedUser.roles.some((r) => r === 'admin' || r === 'super_admin');
    if (isAdmin && authMode === 'admin') {
      goAdmin();
    } else {
      goCustomer();
    }
  }

  async function handleLogout() {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    goPublic();
    notify('info', t(lang, 'ออกจากระบบแล้ว', 'Signed out'));
  }

  return (
    <>
      {view === 'token' && (
        <AuthTokenPage mode={window.location.pathname === '/verify-email' ? 'verify' : 'reset'} lang={lang} />
      )}

      {view === 'public' && (
        <PublicSite
          storagePool={storagePool}
          user={user}
          isDark={isDark}
          lang={lang}
          onToggleTheme={() => setIsDark((d) => !d)}
          onToggleLang={toggleLang}
          onOpenAuth={(mode) => goAuth(mode)}
          onLaunchHosting={handleLaunchHosting}
          onOpenPortal={() => {
            if (!user) goAuth('login');
            else if (user.roles.some((r) => r === 'admin' || r === 'super_admin')) goAdmin();
            else goCustomer();
          }}
          onNotify={notify}
        />
      )}

      {view === 'auth' && (
        <AuthView
          initialMode={authMode}
          lang={lang}
          onToggleLang={toggleLang}
          onBack={() => goPublic()}
          onSuccess={handleAuthSuccess}
          onNotify={notify}
        />
      )}

      {view === 'customer' && user && (
        <CustomerPortal
          user={user}
          isDark={isDark}
          lang={lang}
          initialTab={customerInitialTab}
          onToggleTheme={() => setIsDark((d) => !d)}
          onToggleLang={toggleLang}
          onSwitchAdmin={
            user.roles.some((r) => ['admin', 'super_admin', 'support'].includes(r))
              ? () => goAdmin()
              : undefined
          }
          onOpenPublic={() => goPublic()}
          onLogout={handleLogout}
          onNotify={notify}
        />
      )}

      {view === 'admin' && user && (
        <AdminPortal
          user={user}
          isDark={isDark}
          lang={lang}
          onToggleTheme={() => setIsDark((d) => !d)}
          onToggleLang={toggleLang}
          onSwitchCustomer={() => goCustomer()}
          onOpenPublic={() => goPublic()}
          onLogout={handleLogout}
          onNotify={notify}
        />
      )}

      <ToastStack
        toasts={toasts}
        lang={lang}
        onDismiss={(id) => setToasts((prev) => prev.filter((tItem) => tItem.id !== id))}
      />
    </>
  );
}
