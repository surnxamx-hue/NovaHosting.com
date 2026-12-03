import { useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from './api/client';
import type { StoragePoolSummary, ToastMessage, User } from './types';
import { type Locale, t } from './i18n/translations';
import { ToastStack } from './components/ToastStack';
import { PublicSite } from './components/PublicSite';
import { AuthView } from './components/AuthView';
import { CustomerPortal } from './components/CustomerPortal';
import { AdminPortal } from './components/AdminPortal';

type AppView = 'public' | 'auth' | 'customer' | 'admin';

export default function App() {
  const [view, setView] = useState<AppView>('public');
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'admin'>('login');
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

  function handleLaunchHosting() {
    setCustomerInitialTab('hosting');
    if (!user) {
      setAuthMode('register');
      setView('auth');
      notify(
        'info',
        t(lang, 'เปิดใช้งานพื้นที่โฮสติ้งรวม', 'Launch Unified Storage Hosting'),
        t(lang, 'เข้าสู่ระบบหรือสมัครสมาชิกเพื่อรับพื้นที่โฮสติ้งรวมสูงสุดทุกโหนด', 'Sign in or register to provision from the unified cluster storage pool.')
      );
      return;
    }
    setView('customer');
  }

  function handleAuthSuccess(authedUser: User) {
    setUser(authedUser);
    const isAdmin = authedUser.roles.some((r) => r === 'admin' || r === 'super_admin');
    if (isAdmin && authMode === 'admin') {
      setView('admin');
    } else {
      setView('customer');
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
    setView('public');
    notify('info', t(lang, 'ออกจากระบบแล้ว', 'Signed out'));
  }

  return (
    <>
      {view === 'public' && (
        <PublicSite
          storagePool={storagePool}
          user={user}
          isDark={isDark}
          lang={lang}
          onToggleTheme={() => setIsDark((d) => !d)}
          onToggleLang={toggleLang}
          onOpenAuth={(mode) => {
            setAuthMode(mode);
            setView('auth');
          }}
          onLaunchHosting={handleLaunchHosting}
          onOpenPortal={() => {
            if (!user) setView('auth');
            else if (user.roles.some((r) => r === 'admin' || r === 'super_admin')) setView('admin');
            else setView('customer');
          }}
          onNotify={notify}
        />
      )}

      {view === 'auth' && (
        <AuthView
          initialMode={authMode}
          lang={lang}
          onToggleLang={toggleLang}
          onBack={() => setView('public')}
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
              ? () => setView('admin')
              : undefined
          }
          onOpenPublic={() => setView('public')}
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
          onSwitchCustomer={() => setView('customer')}
          onOpenPublic={() => setView('public')}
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

