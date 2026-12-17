import { useEffect, useState, type FormEvent } from 'react';
import {
  LayoutDashboard,
  Users,
  Server,
  Activity,
  Globe,
  Network,
  Layers,
  CreditCard,
  Shield,
  Archive,
  LifeBuoy,
  FileText,
  Settings,
  Download,
  RefreshCw,
  LogOut,
  Sun,
  Moon,
  Menu,
  X,
  Plus,
  CheckCircle2,
  Package,
} from 'lucide-react';
import { apiRequest, downloadWithAuth } from '../api/client';
import type { ServerNodeItem, User } from '../types';
import { NodeUtilizationBars } from './Charts';
import { NodeHealthVisualizer, type PollIntervalMs } from './NodeHealthVisualizer';
import { NovaLogo } from './NovaLogo';
import { type Locale, t as tr } from '../i18n/translations';
import { navigateDocument } from '../routing';
import { canManageHostingPlans } from '../lib/auth-session';

type AdminTab =
  | 'dashboard'
  | 'users'
  | 'plans'
  | 'hosting'
  | 'websites'
  | 'domains'
  | 'dns'
  | 'orders'
  | 'payments'
  | 'subscriptions'
  | 'invoices'
  | 'nodes'
  | 'monitoring'
  | 'ssl'
  | 'backups'
  | 'tickets'
  | 'logs'
  | 'security'
  | 'settings';

const ADMIN_NAV: Array<{ id: AdminTab; labelTh: string; labelEn: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', labelTh: 'แดชบอร์ด', labelEn: 'Dashboard', icon: LayoutDashboard },
  { id: 'users', labelTh: 'ผู้ใช้งาน', labelEn: 'Users', icon: Users },
  { id: 'plans', labelTh: 'แพ็กเกจโฮสติ้ง', labelEn: 'Hosting Plans', icon: Package },
  { id: 'hosting', labelTh: 'บัญชีโฮสติ้ง', labelEn: 'Hosting Accounts', icon: Layers },
  { id: 'websites', labelTh: 'เว็บไซต์', labelEn: 'Websites', icon: Globe },
  { id: 'domains', labelTh: 'โดเมน', labelEn: 'Domains', icon: Globe },
  { id: 'dns', labelTh: 'DNS / Cloudflare', labelEn: 'DNS / Cloudflare', icon: Network },
  { id: 'orders', labelTh: 'คำสั่งซื้อ', labelEn: 'Orders', icon: CreditCard },
  { id: 'payments', labelTh: 'การชำระเงิน', labelEn: 'Payments', icon: CreditCard },
  { id: 'subscriptions', labelTh: 'การต่ออายุสมาชิก', labelEn: 'Subscriptions', icon: CreditCard },
  { id: 'invoices', labelTh: 'ใบแจ้งหนี้', labelEn: 'Invoices', icon: FileText },
  { id: 'nodes', labelTh: 'เซิร์ฟเวอร์โหนด', labelEn: 'Server Nodes', icon: Server },
  { id: 'monitoring', labelTh: 'ติดตามสถานะโหนด', labelEn: 'Node Monitoring', icon: Activity },
  { id: 'ssl', labelTh: 'ใบรับรอง SSL', labelEn: 'SSL', icon: Shield },
  { id: 'backups', labelTh: 'สำรองข้อมูล', labelEn: 'Backups', icon: Archive },
  { id: 'tickets', labelTh: 'ตั๋วช่วยเหลือ', labelEn: 'Support Tickets', icon: LifeBuoy },
  { id: 'logs', labelTh: 'บันทึกกิจกรรม', labelEn: 'Activity Logs', icon: FileText },
  { id: 'security', labelTh: 'ความปลอดภัย', labelEn: 'Security', icon: Shield },
  { id: 'settings', labelTh: 'ตั้งค่าระบบ', labelEn: 'System Settings', icon: Settings },
];

export function AdminPortal({
  user,
  isDark,
  lang,
  onToggleTheme,
  onToggleLang,
  initialTab,
  onSwitchCustomer,
  onOpenPublic,
  onLogout,
  onNotify,
}: {
  user: User;
  isDark: boolean;
  lang: Locale;
  onToggleTheme: () => void;
  onToggleLang: (next?: Locale) => void;
  initialTab?: AdminTab;
  onSwitchCustomer: () => void;
  onOpenPublic: () => void;
  onLogout: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const tab = initialTab || 'dashboard';
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [stats, setStats] = useState<Record<string, number>>({});
  const [usersList, setUsersList] = useState<Array<Record<string, unknown>>>([]);
  const [plansList, setPlansList] = useState<Array<Record<string, unknown>>>([]);
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanSlug, setNewPlanSlug] = useState('');
  const [newPlanTier, setNewPlanTier] = useState<'free' | 'premium'>('premium');
  const [newPlanDiskMb, setNewPlanDiskMb] = useState(1024);
  const [newPlanBandwidthMb, setNewPlanBandwidthMb] = useState(10240);
  const [newPlanMonthlyPrice, setNewPlanMonthlyPrice] = useState(0);
  const [newPlanAnnualPrice, setNewPlanAnnualPrice] = useState(0);
  const [newPlanMaxWebsites, setNewPlanMaxWebsites] = useState(1);
  const [newPlanMaxDatabases, setNewPlanMaxDatabases] = useState(1);
  const [newPlanMaxDomains, setNewPlanMaxDomains] = useState(1);
  const [newPlanMaxSubdomains, setNewPlanMaxSubdomains] = useState(2);
  const [editingPlanId, setEditingPlanId] = useState<number | null>(null);
  const [hostingData, setHostingData] = useState<{
    accounts: Array<Record<string, unknown>>;
    websites: Array<Record<string, unknown>>;
    domains: Array<Record<string, unknown>>;
    sslCerts: Array<Record<string, unknown>>;
    backups: Array<Record<string, unknown>>;
  }>({ accounts: [], websites: [], domains: [], sslCerts: [], backups: [] });
  const [adminDatabases, setAdminDatabases] = useState<Array<Record<string, unknown>>>([]);
  const [nodes, setNodes] = useState<ServerNodeItem[]>([]);
  const [billingData, setBillingData] = useState<{
    orders: Array<Record<string, unknown>>;
    payments: Array<Record<string, unknown>>;
    subscriptions: Array<Record<string, unknown>>;
    invoices: Array<Record<string, unknown>>;
    webhookEvents?: Array<Record<string, unknown>>;
  }>({ orders: [], payments: [], subscriptions: [], invoices: [], webhookEvents: [] });
  const [cfProvider, setCfProvider] = useState<Record<string, unknown> | null>(null);
  const [cfToken, setCfToken] = useState('');
  const [cfZoneId, setCfZoneId] = useState('');
  const [cfZoneName, setCfZoneName] = useState('novahost.cloud');
  const [adminDnsData, setAdminDnsData] = useState<{
    records: Array<Record<string, unknown>>;
    cloudflareZones: { ok: boolean; zones?: Array<Record<string, unknown>>; message?: string };
  }>({ records: [], cloudflareZones: { ok: false } });

  const [adminTickets, setAdminTickets] = useState<Array<Record<string, unknown>>>([]);
  const [ticketReplies, setTicketReplies] = useState<Record<number, string>>({});
  const [ticketInternal, setTicketInternal] = useState<Record<number, boolean>>({});

  const [logsData, setLogsData] = useState<{
    logs: Array<Record<string, unknown>>;
    loginAttempts: Array<Record<string, unknown>>;
    provisioningJobs: Array<Record<string, unknown>>;
  }>({ logs: [], loginAttempts: [], provisioningJobs: [] });
  const [securityData, setSecurityData] = useState<{
    activeSessions: Array<Record<string, unknown>>;
    recentFailures: Array<Record<string, unknown>>;
    twoFaStats: { enabled?: number; total?: number };
  }>({ activeSessions: [], recentFailures: [], twoFaStats: {} });
  const [settingsMap, setSettingsMap] = useState<Record<string, string>>({});
  const [healthInfo, setHealthInfo] = useState<Record<string, unknown> | null>(null);

  // Filters & Modals
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState('');
  const [resetPwdTarget, setResetPwdTarget] = useState<{ id: number; email: string; newPassword: string } | null>(null);
  const [hostingSearch, setHostingSearch] = useState('');
  const [reassignTargets, setReassignTargets] = useState<Record<number, number>>({});
  const [logsSearch, setLogsSearch] = useState('');
  const [logsPage, setLogsPage] = useState(0);
  const [confirmDialog, setConfirmDialog] = useState<{ title: string; message: string; onConfirm: () => Promise<void> } | null>(null);

  // Add Node form
  const [newNodeCode, setNewNodeCode] = useState('');
  const [newNodeName, setNewNodeName] = useState('');
  const [newNodeHostname, setNewNodeHostname] = useState('');
  const [newNodeIp, setNewNodeIp] = useState('');
  const [newNodeRegion, setNewNodeRegion] = useState('ap-southeast-1');
  const [newNodeDisk, setNewNodeDisk] = useState(204800);
  const [newNodeRam, setNewNodeRam] = useState(32768);
  const [issuedAgentToken, setIssuedAgentToken] = useState<string | null>(null);

  // Scheduler simulator & Jobs
  const [simDiskMb, setSimDiskMb] = useState(1024);
  const [simRegion, setSimRegion] = useState('');
  const [simResult, setSimResult] = useState<{
    selected: { node_code: string; name: string; score: number; freeDiskMb: number } | null;
    candidates: Array<{ node_code: string; name: string; region: string; score: number; freeDiskMb: number; freeRamMb: number; availableSlots: number }>;
    rejectedReasons: Array<{ nodeCode: string; reason: string }>;
  } | null>(null);
  const [adminJobs, setAdminJobs] = useState<Array<Record<string, unknown>>>([]);
  const [pollIntervalMs, setPollIntervalMs] = useState<PollIntervalMs>(5000);
  const [isMonitoringRefreshing, setIsMonitoringRefreshing] = useState(false);
  const [monitoringLastUpdated, setMonitoringLastUpdated] = useState<string | null>(null);

  // Admin trigger backup
  const [triggerBackupAcctId, setTriggerBackupAcctId] = useState<number>(0);
  const [triggerBackupType, setTriggerBackupType] = useState<'full' | 'website' | 'database'>('full');

  async function loadDashboard() {
    try {
      const [ov, nd] = await Promise.all([
        apiRequest<{ stats: Record<string, number> }>('/admin/overview'),
        apiRequest<{ nodes: ServerNodeItem[] }>('/admin/nodes').catch(() => ({ nodes: [] })),
      ]);
      setStats(ov.stats);
      if (nd.nodes.length > 0) setNodes(nd.nodes);
    } catch (err) {
      onNotify('error', 'Admin overview error', err instanceof Error ? err.message : 'Error');
    }
  }

  async function loadTab(currentTab: AdminTab) {
    try {
      if (currentTab === 'dashboard') await loadDashboard();
      if (currentTab === 'users') {
        const qs = new URLSearchParams();
        if (userSearch.trim()) qs.set('q', userSearch.trim());
        if (userStatusFilter) qs.set('status', userStatusFilter);
        const res = await apiRequest<{ users: Array<Record<string, unknown>> }>(`/admin/users?${qs.toString()}`);
        setUsersList(res.users);
      }
      if (currentTab === 'plans') {
        const res = await apiRequest<{ plans: Array<Record<string, unknown>> }>('/admin/plans');
        setPlansList(res.plans);
      }
      if (['hosting', 'websites', 'domains', 'ssl', 'backups'].includes(currentTab)) {
        const [res, nd, dbs] = await Promise.all([
          apiRequest<typeof hostingData>('/admin/hosting'),
          apiRequest<{ nodes: ServerNodeItem[] }>('/admin/nodes').catch(() => ({ nodes: [] })),
          apiRequest<{ databases: Array<Record<string, unknown>> }>('/admin/databases').catch(() => ({ databases: [] })),
        ]);
        setHostingData(res);
        if (nd.nodes.length > 0) setNodes(nd.nodes);
        setAdminDatabases(dbs.databases || []);
        if (res.accounts[0] && !triggerBackupAcctId) {
          setTriggerBackupAcctId(Number(res.accounts[0].id));
        }
      }
      if (['nodes', 'monitoring'].includes(currentTab)) {
        const [res, jb] = await Promise.all([
          apiRequest<{ nodes: ServerNodeItem[] }>('/admin/nodes'),
          apiRequest<{ jobs: Array<Record<string, unknown>> }>('/admin/jobs').catch(() => ({ jobs: [] })),
        ]);
        setNodes(res.nodes);
        setAdminJobs(jb.jobs || []);
        setMonitoringLastUpdated(
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
        );
      }
      if (['orders', 'payments', 'subscriptions', 'invoices'].includes(currentTab)) {
        const res = await apiRequest<typeof billingData>('/admin/billing');
        setBillingData(res);
      }
      if (currentTab === 'dns') {
        const [res, dnsRes] = await Promise.all([
          apiRequest<{ provider: Record<string, unknown> }>('/admin/cloudflare'),
          apiRequest<typeof adminDnsData>('/admin/dns').catch(() => ({ records: [], cloudflareZones: { ok: false } })),
        ]);
        setCfProvider(res.provider);
        setCfZoneId(String(res.provider?.default_zone_id || ''));
        setCfZoneName(String(res.provider?.default_zone_name || 'novahost.cloud'));
        setAdminDnsData(dnsRes);
      }
      if (currentTab === 'tickets') {
        const res = await apiRequest<{ tickets: Array<Record<string, unknown>> }>('/admin/tickets');
        setAdminTickets(res.tickets);
      }
      if (currentTab === 'logs') {
        const res = await apiRequest<typeof logsData>('/admin/logs');
        setLogsData(res);
      }
      if (currentTab === 'security') {
        const [secRes, logsRes] = await Promise.all([
          apiRequest<typeof securityData>('/admin/security'),
          apiRequest<typeof logsData>('/admin/logs'),
        ]);
        setSecurityData(secRes);
        setLogsData(logsRes);
      }
      if (currentTab === 'settings') {
        const [st, hl] = await Promise.all([
          apiRequest<{ settings: Record<string, string> }>('/admin/settings'),
          apiRequest<Record<string, unknown>>('/health'),
        ]);
        setSettingsMap(st.settings);
        setHealthInfo(hl);
      }
    } catch (err) {
      onNotify('error', 'Failed to load admin data', err instanceof Error ? err.message : 'Forbidden');
    }
  }

  async function refreshMonitoringNodes(silent = false) {
    setIsMonitoringRefreshing(true);
    try {
      const [res, jb] = await Promise.all([
        apiRequest<{ nodes: ServerNodeItem[] }>('/admin/nodes'),
        apiRequest<{ jobs: Array<Record<string, unknown>> }>('/admin/jobs').catch(() => ({ jobs: [] })),
      ]);
      setNodes(res.nodes);
      setAdminJobs(jb.jobs || []);
      setMonitoringLastUpdated(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
      );
    } catch (err) {
      if (!silent) {
        onNotify('error', tr(lang, 'ดึงข้อมูลสุขภาพโหนดไม่สำเร็จ', 'Failed to refresh node telemetry'), err instanceof Error ? err.message : 'Error');
      }
    } finally {
      setIsMonitoringRefreshing(false);
    }
  }

  useEffect(() => {
    loadTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (tab !== 'monitoring' || pollIntervalMs <= 0) return;
    const timer = window.setInterval(() => {
      void refreshMonitoringNodes(true);
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, pollIntervalMs]);

  async function handleAddNode(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ oneTimeAgentToken: string }>('/admin/nodes', {
        method: 'POST',
        body: JSON.stringify({
          nodeCode: newNodeCode,
          name: newNodeName,
          hostname: newNodeHostname,
          ipAddress: newNodeIp,
          region: newNodeRegion,
          totalDiskMb: newNodeDisk,
          totalRamMb: newNodeRam,
        }),
      });
      setIssuedAgentToken(res.oneTimeAgentToken);
      onNotify('success', `Node ${newNodeCode} registered`, 'Copy the one-time Node Agent token now.');
      setNewNodeCode('');
      setNewNodeName('');
      setNewNodeHostname('');
      setNewNodeIp('');
      loadTab('nodes');
    } catch (err) {
      onNotify('error', 'Node registration failed', err instanceof Error ? err.message : 'Error');
    }
  }

  return (
    <div className="nova-console nova-admin min-h-screen text-[var(--nova-text)] flex">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[250px] border-r border-[var(--nova-border)] bg-[var(--nova-bg-elevated)] flex flex-col transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-[72px] px-5 border-b border-[var(--nova-border)] flex items-center justify-between">
          <button
            type="button"
            onClick={onOpenPublic}
            className="flex items-center gap-2.5 text-left"
          >
            <NovaLogo size={34} />
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close admin menu"
            className="lg:hidden p-1.5 rounded-lg text-[var(--nova-text-muted)] hover:bg-[var(--nova-accent-soft)] hover:text-[var(--nova-text)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5 nova-scrollbar" aria-label={tr(lang, 'เมนูผู้ดูแลระบบ', 'Admin navigation')}>
          <p className="px-3 pb-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--nova-text-dim)]">
            {tr(lang, 'พื้นที่ทำงาน', 'Workspace')}
          </p>
          {ADMIN_NAV.filter((item) => item.id !== 'plans' || canManageHostingPlans(user)).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  navigateDocument(`/admin/${item.id}`);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-3 border-l-[3px] px-3 py-2.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${
                  active
                    ? 'border-cyan-400 bg-cyan-500/10 text-[var(--nova-text)]'
                    : 'border-transparent text-[var(--nova-text-muted)] hover:bg-[var(--nova-accent-soft)] hover:text-[var(--nova-text)]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-cyan-400' : 'text-[var(--nova-text-dim)]'}`} />
                <span>{lang === 'th' ? item.labelTh : item.labelEn}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[var(--nova-border)] space-y-2">
          <button
            type="button"
            onClick={onSwitchCustomer}
            className="w-full py-2 px-3 rounded-lg border border-[var(--nova-border)] text-xs font-medium text-[var(--nova-text-muted)] hover:bg-[var(--nova-accent-soft)] hover:text-[var(--nova-text)] transition-colors"
          >
            {tr(lang, 'สลับไปพอร์ทัลลูกค้า', 'Customer Portal View')}
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-[var(--nova-border)] text-xs font-medium text-[var(--nova-text-muted)] hover:text-red-400 hover:border-red-500/30 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {tr(lang, 'ออกจากระบบ', 'Sign Out')}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0D111A]/90 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={tr(lang, 'เปิดเมนูผู้ดูแล', 'Open admin menu')}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap truncate">
              <span className="hidden sm:inline">Control Plane</span>
              <span className="hidden sm:inline mx-1.5">/</span>
              <span className="font-semibold text-slate-950 dark:text-white">
                {(() => {
                  const found = ADMIN_NAV.find((n) => n.id === tab);
                  return found ? (lang === 'th' ? found.labelTh : found.labelEn) : '';
                })()}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <span className="hidden md:inline font-mono text-xs text-slate-500">{user.email}</span>
            <div
              className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090B10] text-[11px]"
              role="group"
              aria-label={tr(lang, 'เลือกภาษา', 'Select language')}
            >
              <button
                type="button"
                onClick={() => onToggleLang('th')}
                className={`px-2 py-1 rounded-md font-medium whitespace-nowrap ${
                  lang === 'th' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                ไทย
              </button>
              <button
                type="button"
                onClick={() => onToggleLang('en')}
                className={`px-2 py-1 rounded-md font-medium whitespace-nowrap ${
                  lang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                EN
              </button>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? tr(lang, 'โหมดสว่าง', 'Switch to light mode') : tr(lang, 'โหมดมืด', 'Switch to dark mode')}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() =>
                downloadWithAuth('/admin/export-php-bundle', 'nova-hosting-php82-multinode.zip').catch((err) =>
                  onNotify('error', tr(lang, 'ส่งออกไม่สำเร็จ', 'Export failed'), err instanceof Error ? err.message : 'Unauthorized')
                )
              }
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tr(lang, 'ดาวน์โหลด PHP 8.2 ZIP', 'PHP 8.2 Bundle')}</span>
              <span className="sm:hidden">PHP ZIP</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-5 w-full space-y-4">
          {/* 1. DASHBOARD */}
          {tab === 'dashboard' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500">{tr(lang, 'ผู้ใช้งาน (ใช้งาน / ทั้งหมด)', 'Users (Active / Total)')}</p>
                  <p className="font-mono text-lg sm:text-2xl font-bold mt-1 tabular-nums whitespace-nowrap">
                    {stats.activeUsers ?? 0} / {stats.totalUsers ?? 0}
                  </p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500">{tr(lang, 'พื้นที่ NVMe โหนดหลัก (ว่าง / ทั้งหมด)', 'Node NVMe Pool (Free / Total)')}</p>
                  <p className="font-mono text-lg sm:text-2xl font-bold mt-1 tabular-nums whitespace-nowrap">
                    {Math.round(nodes.reduce((s, n) => s + Math.max(0, Number(n.total_disk_mb || 0) - Number(n.used_disk_mb || 0)), 0) / 1024)} / {Math.round(nodes.reduce((s, n) => s + Number(n.total_disk_mb || 0), 0) / 1024)} GB
                  </p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500">{tr(lang, 'หน่วยความจำ RAM + vRAM (ว่าง / รวม)', 'RAM + vRAM Pool (Free / Total)')}</p>
                  <p className="font-mono text-lg sm:text-2xl font-bold mt-1 tabular-nums whitespace-nowrap">
                    {Math.round(nodes.reduce((s, n) => s + Math.max(0, Number(n.total_ram_mb || 0) - Number(n.used_ram_mb || 0)) + Math.max(0, Number(n.vram_mb || 0) - Number(n.used_vram_mb || 0)), 0) / 1024)} / {Math.round(nodes.reduce((s, n) => s + Number(n.total_ram_mb || 0) + Number(n.vram_mb || 0), 0) / 1024)} GB
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                    {tr(lang, 'โหนดออนไลน์', 'Online')}: {stats.onlineNodes ?? 0} / {stats.totalNodes ?? 0}
                  </p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500">{tr(lang, 'รายได้ที่จัดเก็บแล้ว', 'Collected Revenue')}</p>
                  <p className="font-mono text-lg sm:text-2xl font-bold mt-1 tabular-nums whitespace-nowrap">
                    THB {(stats.monthlyRevenue ?? 0).toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-slate-500">{tr(lang, 'เว็บไซต์ทั้งหมด', 'Total Websites')}</p>
                  <p className="font-mono text-base sm:text-lg font-semibold mt-1 tabular-nums">{stats.totalWebsites ?? 0}</p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-slate-500">{tr(lang, 'โดเมนทั้งหมด', 'Total Domains')}</p>
                  <p className="font-mono text-base sm:text-lg font-semibold mt-1 tabular-nums">{stats.totalDomains ?? 0}</p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-slate-500">{tr(lang, 'รอชำระ / หมดอายุ', 'Pending / Expired')}</p>
                  <p className="font-mono text-base sm:text-lg font-semibold mt-1 tabular-nums">
                    {stats.pendingPayments ?? 0} / {stats.expiredHosting ?? 0}
                  </p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
                  <p className="text-slate-500">{tr(lang, 'ดิสก์ / แบนด์วิดท์ผู้เช่า', 'Tenant Disk / BW')}</p>
                  <p className="font-mono text-sm sm:text-lg font-semibold mt-1 tabular-nums whitespace-nowrap">
                    {stats.totalDiskMb ?? 0} / {stats.totalBandwidthMb ?? 0} MB
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h2 className="text-sm font-semibold">{tr(lang, 'การใช้ทรัพยากรคลัสเตอร์รายโหนด', 'Cluster Resource Utilization')}</h2>
                  <button
                    type="button"
                    onClick={() => navigateDocument('/admin/monitoring')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <Activity className="w-3.5 h-3.5 text-emerald-500" />
                    {tr(lang, 'เปิดจอมอนิเตอร์สด', 'Open Live Monitor')}
                  </button>
                </div>
                <NodeUtilizationBars nodes={nodes} lang={lang} />
              </div>
            </div>
          )}

          {/* 2. USERS */}
          {tab === 'users' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loadTab('users');
                }}
                className="flex flex-wrap items-center gap-3 border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] text-xs"
              >
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={tr(lang, 'ค้นหาชื่อหรืออีเมล...', 'Search name or email...')}
                  aria-label={tr(lang, 'ค้นหาผู้ใช้', 'Search users')}
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                />
                <select
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value)}
                  aria-label={tr(lang, 'กรองผู้ใช้ตามสถานะ', 'Filter users by status')}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                >
                  <option value="">{tr(lang, 'ทุกสถานะ', 'All Statuses')}</option>
                  <option value="active">{tr(lang, 'ใช้งานอยู่ (Active)', 'Active')}</option>
                  <option value="suspended">{tr(lang, 'ถูกระงับ (Suspended)', 'Suspended')}</option>
                </select>
                <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">
                  {tr(lang, 'กรองข้อมูล', 'Filter')}
                </button>
              </form>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-3 px-4">{tr(lang, 'ผู้ใช้', 'User')}</th>
                        <th className="py-3 px-4">{tr(lang, 'บทบาท (Role)', 'Role')}</th>
                        <th className="py-3 px-4">{tr(lang, 'บัญชีโฮสติ้ง', 'Accounts')}</th>
                        <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                        <th className="py-3 px-4 text-right">{tr(lang, 'จัดการ', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {usersList.map((u) => {
                        const primaryRole = String(u.roles || 'customer').split(',')[0];
                        return (
                          <tr key={String(u.id)}>
                            <td className="py-3 px-4">
                              <p className="font-semibold">{String(u.full_name)}</p>
                              <p className="font-mono text-slate-500">{String(u.email)}</p>
                            </td>
                            <td className="py-3 px-4 font-mono">
                              <select
                                aria-label={`Role for ${String(u.email)}`}
                                value={primaryRole}
                                disabled={Number(u.id) === user.id}
                                onChange={async (e) => {
                                  try {
                                    await apiRequest(`/admin/users/${u.id}/role`, {
                                      method: 'POST',
                                      body: JSON.stringify({ roleName: e.target.value }),
                                    });
                                    onNotify('success', tr(lang, 'อัปเดตบทบาทแล้ว', 'Role updated'));
                                    loadTab('users');
                                  } catch (err) {
                                    onNotify('error', tr(lang, 'ไม่อนุญาตให้อัปเดตบทบาท', 'Role update denied'), err instanceof Error ? err.message : 'Error');
                                  }
                                }}
                                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                              >
                                <option value="customer">customer</option>
                                <option value="support">support</option>
                                <option value="admin">admin</option>
                                <option value="super_admin">super_admin</option>
                              </select>
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums">{String(u.hosting_count)}</td>
                            <td className="py-3 px-4 font-mono">{String(u.status)}</td>
                            <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const next = u.status === 'active' ? 'suspended' : 'active';
                                    await apiRequest(`/admin/users/${u.id}/status`, {
                                      method: 'POST',
                                      body: JSON.stringify({ status: next }),
                                    });
                                    loadTab('users');
                                  } catch (err) {
                                    onNotify('error', tr(lang, 'อัปเดตสถานะไม่สำเร็จ', 'Status update failed'), err instanceof Error ? err.message : 'Error');
                                  }
                                }}
                                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                              >
                                {u.status === 'active' ? tr(lang, 'ระงับบัญชี', 'Suspend') : tr(lang, 'เปิดใช้งาน', 'Activate')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setResetPwdTarget({ id: Number(u.id), email: String(u.email), newPassword: '' })}
                                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                              >
                                {tr(lang, 'รีเซ็ตรหัสผ่าน', 'Reset Pwd')}
                              </button>
                              {Number(u.id) !== user.id && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDialog({
                                      title: tr(lang, 'ลบบัญชีผู้ใช้', 'Delete User Account'),
                                      message: tr(
                                        lang,
                                        `ต้องการลบบัญชี ${String(u.email)} และเพิกถอนเซสชันทั้งหมดหรือไม่?`,
                                        `Soft-delete ${String(u.email)} and revoke all sessions?`
                                      ),
                                      onConfirm: async () => {
                                        await apiRequest(`/admin/users/${u.id}`, { method: 'DELETE' });
                                        onNotify('success', tr(lang, 'ลบผู้ใช้แล้ว', 'User removed'));
                                        loadTab('users');
                                      },
                                    })
                                  }
                                  className="px-2.5 py-1 rounded text-red-500 hover:bg-red-500/10"
                                >
                                  {tr(lang, 'ลบ', 'Delete')}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* HOSTING PLAN MANAGEMENT */}
          {tab === 'plans' && (
            <div className="space-y-5">
              <form
                aria-label={tr(lang, 'แบบฟอร์มจัดการแพ็กเกจ', 'Hosting plan form')}
                onSubmit={async (event: FormEvent) => {
                  event.preventDefault();
                  try {
                    await apiRequest(editingPlanId ? `/admin/plans/${editingPlanId}` : '/admin/plans', {
                      method: editingPlanId ? 'PATCH' : 'POST',
                      body: JSON.stringify({
                        name: newPlanName,
                        slug: newPlanSlug,
                        tierType: newPlanTier,
                        diskMb: newPlanDiskMb,
                        bandwidthMb: newPlanBandwidthMb,
                        maxWebsites: newPlanMaxWebsites,
                        maxDatabases: newPlanMaxDatabases,
                        maxDomains: newPlanMaxDomains,
                        maxSubdomains: newPlanMaxSubdomains,
                        monthlyPriceThb: newPlanMonthlyPrice,
                        annualPriceThb: newPlanAnnualPrice,
                      }),
                    });
                    setNewPlanName('');
                    setNewPlanSlug('');
                    setNewPlanDiskMb(1024);
                    setNewPlanBandwidthMb(10240);
                    setNewPlanMonthlyPrice(0);
                    setNewPlanAnnualPrice(0);
                    setNewPlanMaxWebsites(1);
                    setNewPlanMaxDatabases(1);
                    setNewPlanMaxDomains(1);
                    setNewPlanMaxSubdomains(2);
                    setEditingPlanId(null);
                    onNotify('success', tr(lang, editingPlanId ? 'บันทึกแพ็กเกจแล้ว' : 'สร้างแพ็กเกจแล้ว', editingPlanId ? 'Hosting plan updated' : 'Hosting plan created'));
                    await loadTab('plans');
                  } catch (err) {
                    onNotify('error', tr(lang, 'สร้างแพ็กเกจไม่สำเร็จ', 'Could not create plan'), err instanceof Error ? err.message : 'Error');
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4"
              >
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'ชื่อแพ็กเกจ', 'Plan name')}</label>
                  <input required value={newPlanName} onChange={(e) => setNewPlanName(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Slug</label>
                  <input required pattern="[a-zA-Z0-9-]+" value={newPlanSlug} onChange={(e) => setNewPlanSlug(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'ประเภท', 'Tier')}</label>
                  <select value={newPlanTier} onChange={(e) => setNewPlanTier(e.target.value as 'free' | 'premium')} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs">
                    <option value="free">Free</option><option value="premium">Premium</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'พื้นที่ดิสก์ (MB)', 'Disk quota (MB)')}</label>
                  <input type="number" min={1} required value={newPlanDiskMb} onChange={(e) => setNewPlanDiskMb(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'แบนด์วิดท์ (MB)', 'Bandwidth (MB)')}</label>
                  <input type="number" min={1} required value={newPlanBandwidthMb} onChange={(e) => setNewPlanBandwidthMb(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'ราคาต่อเดือน (THB)', 'Monthly price (THB)')}</label>
                  <input type="number" min={0} required value={newPlanMonthlyPrice} onChange={(e) => setNewPlanMonthlyPrice(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'ราคารายปี (THB)', 'Annual price (THB)')}</label>
                  <input type="number" min={0} required value={newPlanAnnualPrice} onChange={(e) => setNewPlanAnnualPrice(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
                </div>
                {[
                  { label: tr(lang, 'จำนวนเว็บไซต์สูงสุด', 'Maximum websites'), value: newPlanMaxWebsites, set: setNewPlanMaxWebsites },
                  { label: tr(lang, 'จำนวนฐานข้อมูลสูงสุด', 'Maximum databases'), value: newPlanMaxDatabases, set: setNewPlanMaxDatabases },
                  { label: tr(lang, 'จำนวนโดเมนสูงสุด', 'Maximum domains'), value: newPlanMaxDomains, set: setNewPlanMaxDomains },
                  { label: tr(lang, 'จำนวน Subdomains สูงสุด', 'Maximum subdomains'), value: newPlanMaxSubdomains, set: setNewPlanMaxSubdomains },
                ].map((field) => (
                  <div key={field.label}>
                    <label className="block text-xs text-slate-500 mb-1">{field.label}</label>
                    <input type="number" min={1} required value={field.value} onChange={(e) => field.set(Math.max(1, Number(e.target.value)))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
                  </div>
                ))}
                <div className="sm:col-span-2 xl:col-span-3 flex justify-end">
                  {editingPlanId && <button type="button" onClick={() => { setEditingPlanId(null); setNewPlanName(''); setNewPlanSlug(''); setNewPlanTier('premium'); setNewPlanDiskMb(1024); setNewPlanBandwidthMb(10240); setNewPlanMonthlyPrice(0); setNewPlanAnnualPrice(0); setNewPlanMaxWebsites(1); setNewPlanMaxDatabases(1); setNewPlanMaxDomains(1); setNewPlanMaxSubdomains(2); }} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs">{tr(lang, 'ยกเลิกแก้ไข', 'Cancel edit')}</button>}
                  <button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white"><Plus className="h-3.5 w-3.5" />{tr(lang, editingPlanId ? 'บันทึกแพ็กเกจ' : 'เพิ่มแพ็กเกจ', editingPlanId ? 'Save plan' : 'Add plan')}</button>
                </div>
              </form>
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500"><tr>
                    <th className="px-4 py-3">{tr(lang, 'แพ็กเกจ', 'Plan')}</th><th className="px-4 py-3">{tr(lang, 'ประเภท', 'Tier')}</th><th className="px-4 py-3">{tr(lang, 'ดิสก์', 'Disk')}</th><th className="px-4 py-3">{tr(lang, 'แบนด์วิดท์', 'Bandwidth')}</th><th className="px-4 py-3">{tr(lang, 'เว็บไซต์ / DB / โดเมน / Subdomains', 'Sites / DBs / Domains / Subdomains')}</th><th className="px-4 py-3">{tr(lang, 'ราคารายเดือน / ปี', 'Monthly / Annual price')}</th><th className="px-4 py-3">{tr(lang, 'สถานะ', 'Status')}</th><th className="px-4 py-3">{tr(lang, 'จัดการ', 'Actions')}</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {plansList.map((plan) => <tr key={String(plan.id)}>
                      <td className="px-4 py-3"><p className="font-semibold">{String(plan.name || '')}</p><p className="font-mono text-slate-500">{String(plan.slug || '')}</p></td>
                      <td className="px-4 py-3">{String(plan.tier_type || '')}</td><td className="px-4 py-3 tabular-nums">{Number(plan.disk_mb || 0).toLocaleString()} MB</td><td className="px-4 py-3 tabular-nums">{Number(plan.bandwidth_mb || 0).toLocaleString()} MB</td><td className="px-4 py-3 tabular-nums">{Number(plan.max_websites || 0)} / {Number(plan.max_databases || 0)} / {Number(plan.max_domains || 0)} / {Number(plan.max_subdomains || 0)}</td><td className="px-4 py-3 tabular-nums">฿{Number(plan.monthly_price_thb || 0).toLocaleString()} / ฿{Number(plan.annual_price_thb || 0).toLocaleString()}</td><td className="px-4 py-3">{Number(plan.is_active) === 1 ? tr(lang, 'เปิดใช้งาน', 'Active') : tr(lang, 'ปิดใช้งาน', 'Inactive')}</td><td className="px-4 py-3"><button type="button" className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5" onClick={() => { setEditingPlanId(Number(plan.id)); setNewPlanName(String(plan.name || '')); setNewPlanSlug(String(plan.slug || '')); setNewPlanTier(String(plan.tier_type) === 'free' ? 'free' : 'premium'); setNewPlanDiskMb(Number(plan.disk_mb || 1024)); setNewPlanBandwidthMb(Number(plan.bandwidth_mb || 10240)); setNewPlanMonthlyPrice(Number(plan.monthly_price_thb || 0)); setNewPlanAnnualPrice(Number(plan.annual_price_thb || 0)); setNewPlanMaxWebsites(Number(plan.max_websites || 1)); setNewPlanMaxDatabases(Number(plan.max_databases || 1)); setNewPlanMaxDomains(Number(plan.max_domains || 1)); setNewPlanMaxSubdomains(Number(plan.max_subdomains || 2)); }}>{tr(lang, 'แก้ไข', 'Edit')}</button></td>
                    </tr>)}
                    {plansList.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">{tr(lang, 'ยังไม่มีแพ็กเกจ', 'No hosting plans found')}</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3-5, 14-15: HOSTING / WEBSITES / DOMAINS / SSL / BACKUPS */}
          {tab === 'hosting' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between gap-3">
                <input
                  type="text"
                  value={hostingSearch}
                  onChange={(e) => setHostingSearch(e.target.value)}
                  placeholder={tr(lang, 'ค้นหาตามรหัสบัญชี โดเมน เจ้าของ หรือโหนด...', 'Filter by account code, domain, owner, or node...')}
                  aria-label={tr(lang, 'กรองบัญชีโฮสติ้ง', 'Filter hosting accounts')}
                  className="max-w-sm w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs"
                />
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-3 px-4">{tr(lang, 'รหัส / โดเมน', 'Code / Domain')}</th>
                        <th className="py-3 px-4">{tr(lang, 'เจ้าของบัญชี', 'Owner')}</th>
                        <th className="py-3 px-4">{tr(lang, 'โหนด / การใช้ดิสก์', 'Node / Disk')}</th>
                        <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                        <th className="py-3 px-4 text-right">{tr(lang, 'ควบคุมและย้ายโหนด', 'Control & Reassign')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {hostingData.accounts
                        .filter((a) => {
                          const q = hostingSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            String(a.account_code).toLowerCase().includes(q) ||
                            String(a.primary_domain).toLowerCase().includes(q) ||
                            String(a.owner_email).toLowerCase().includes(q) ||
                            String(a.node_code).toLowerCase().includes(q)
                          );
                        })
                        .map((a) => {
                          const acctId = Number(a.id);
                          const currentNodeId = Number(a.node_id);
                          const selectedTarget = reassignTargets[acctId] || currentNodeId;
                          return (
                            <tr key={String(a.id)}>
                              <td className="py-3 px-4 font-mono">
                                {String(a.account_code)} · {String(a.primary_domain)}
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-500">{String(a.owner_email)}</td>
                              <td className="py-3 px-4 font-mono">
                                {String(a.node_code)} · {Number(a.disk_used_mb || 0)} MB
                              </td>
                              <td className="py-3 px-4 font-mono">{String(a.status)}</td>
                              <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                                <select
                                  aria-label={`Target node for ${String(a.account_code)}`}
                                  value={selectedTarget}
                                  onChange={(e) =>
                                    setReassignTargets({ ...reassignTargets, [acctId]: Number(e.target.value) })
                                  }
                                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                                >
                                  {nodes.map((n) => (
                                    <option key={n.id} value={n.id}>
                                      {n.node_code} ({n.status})
                                    </option>
                                  ))}
                                </select>
                                {selectedTarget !== currentNodeId && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmDialog({
                                        title: tr(lang, 'ย้ายโหนดบัญชีโฮสติ้ง', 'Reassign Node'),
                                        message: tr(
                                          lang,
                                          `ต้องการย้าย ${String(a.account_code)} ไปยังโหนดที่เลือกและอัปเดตระเบียน A ที่ตรงกันหรือไม่?`,
                                          `Migrate ${String(a.account_code)} to selected node and update matching A records?`
                                        ),
                                        onConfirm: async () => {
                                          const res = await apiRequest<{ targetNode: string }>(
                                            `/admin/hosting/${acctId}/reassign-node`,
                                            {
                                              method: 'POST',
                                              body: JSON.stringify({ targetNodeId: selectedTarget }),
                                            }
                                          );
                                          onNotify('success', tr(lang, 'ย้ายโหนดเรียบร้อย', 'Node Reassigned'), `${tr(lang, 'ย้ายไปยัง', 'Moved to')} ${res.targetNode}`);
                                          loadTab('hosting');
                                        },
                                      })
                                    }
                                    className="px-2.5 py-1 rounded bg-blue-600 text-white font-semibold"
                                  >
                                    {tr(lang, 'ย้ายโหนด', 'Migrate')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/portal/hosting/${a.id}/status`, {
                                      method: 'POST',
                                      body: JSON.stringify({ action: a.status === 'active' ? 'suspend' : 'activate' }),
                                    });
                                    loadTab('hosting');
                                  }}
                                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                                >
                                  {a.status === 'active' ? tr(lang, 'ระงับ', 'Suspend') : tr(lang, 'เปิดใช้งาน', 'Activate')}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <h3 className="text-xs font-semibold p-4 border-b border-slate-200 dark:border-slate-800">
                  {tr(lang, 'ฐานข้อมูลผู้เช่าทั้งหมดในคลัสเตอร์', 'Tenant Databases Across Cluster')} ({adminDatabases.length})
                </h3>
                <table className="w-full text-left text-xs font-mono">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4">{tr(lang, 'ฐานข้อมูล', 'Database')}</th>
                      <th className="py-2.5 px-4">{tr(lang, 'รหัสบัญชี', 'Account')}</th>
                      <th className="py-2.5 px-4">{tr(lang, 'เจ้าของ', 'Owner')}</th>
                      <th className="py-2.5 px-4">{tr(lang, 'ผู้ใช้ / ขนาด', 'Users / Size')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {adminDatabases.map((d) => (
                      <tr key={String(d.id)}>
                        <td className="py-2.5 px-4">{String(d.db_name)}</td>
                        <td className="py-2.5 px-4">{String(d.account_code)}</td>
                        <td className="py-2.5 px-4 text-slate-500">{String(d.owner_email)}</td>
                        <td className="py-2.5 px-4">
                          {String(d.user_count)} user(s) · {String(d.size_mb)} MB
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'websites' && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">{tr(lang, 'เว็บไซต์', 'Website')}</th>
                    <th className="py-3 px-4">{tr(lang, 'รหัสบัญชี', 'Account')}</th>
                    <th className="py-3 px-4">{tr(lang, 'เจ้าของ', 'Owner')}</th>
                    <th className="py-3 px-4">PHP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                  {hostingData.websites.map((w) => (
                    <tr key={String(w.id)}>
                      <td className="py-3 px-4">{String(w.domain_name)}</td>
                      <td className="py-3 px-4">{String(w.account_code)}</td>
                      <td className="py-3 px-4 text-slate-500">{String(w.owner_email)}</td>
                      <td className="py-3 px-4">PHP {String(w.php_version)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'domains' && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">{tr(lang, 'โดเมน', 'Domain')}</th>
                    <th className="py-3 px-4">{tr(lang, 'เจ้าของ', 'Owner')}</th>
                    <th className="py-3 px-4">{tr(lang, 'ประเภท / บทบาท', 'Type / Role')}</th>
                    <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                  {hostingData.domains.map((d) => (
                    <tr key={String(d.id)}>
                      <td className="py-3 px-4">{String(d.domain_name)}</td>
                      <td className="py-3 px-4 text-slate-500">{String(d.owner_email)}</td>
                      <td className="py-3 px-4">
                        {String(d.domain_type)} / {String(d.role)}
                      </td>
                      <td className="py-3 px-4">{String(d.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 6. CLOUDFLARE DNS CONFIGURATION & ALL RECORDS */}
          {tab === 'dns' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const res = await apiRequest<{ ok: boolean; message: string }>('/admin/cloudflare/config', {
                      method: 'POST',
                      body: JSON.stringify({
                        apiToken: cfToken,
                        defaultZoneId: cfZoneId,
                        defaultZoneName: cfZoneName,
                      }),
                    });
                    onNotify(res.ok ? 'success' : 'error', tr(lang, 'ผลการตรวจสอบ Cloudflare', 'Cloudflare Verification'), res.message);
                    setCfToken('');
                    loadTab('dns');
                  } catch (err) {
                    onNotify('error', tr(lang, 'อัปเดต Cloudflare ไม่สำเร็จ', 'Cloudflare update failed'), err instanceof Error ? err.message : 'Error');
                  }
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-6 bg-white dark:bg-[#111622] space-y-4 max-w-2xl"
              >
                <h2 className="text-sm font-semibold">{tr(lang, 'การเชื่อมต่อ Cloudflare API v4', 'Cloudflare API v4 Integration')}</h2>
                <p className="text-xs text-slate-500">
                  {tr(lang, 'โทเคนจะถูกเข้ารหัสด้วย AES-256-GCM และไม่ส่งกลับมายังฝั่งหน้าเว็บ สถานะปัจจุบัน:', 'Tokens are encrypted with AES-256-GCM at rest and never returned to the frontend. Current status:')}{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {cfProvider?.is_configured
                      ? tr(lang, 'ตั้งค่าและเปิดใช้งานแล้ว', 'Configured & Active')
                      : tr(lang, 'ยังไม่ตั้งค่า (ใช้ Local Zone Store)', 'Not Configured (Using Local Zone Store)')}
                  </strong>
                </p>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    {tr(lang, 'Cloudflare API Token (สิทธิ์ Zone:Read, DNS:Edit)', 'Scoped Cloudflare API Token (Zone:Read, DNS:Edit)')}
                  </label>
                  <input
                    type="password"
                    required
                    value={cfToken}
                    onChange={(e) => setCfToken(e.target.value)}
                    placeholder={tr(lang, 'กรอกโทเคนใหม่เพื่อตรวจสอบและเข้ารหัส', 'Enter new token to verify & encrypt')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'Default Zone ID', 'Default Zone ID')}</label>
                    <input
                      type="text"
                      value={cfZoneId}
                      onChange={(e) => setCfZoneId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'Default Zone Domain', 'Default Zone Domain')}</label>
                    <input
                      type="text"
                      value={cfZoneName}
                      onChange={(e) => setCfZoneName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                  {tr(lang, 'ตรวจสอบและบันทึกโทเคนแบบเข้ารหัส', 'Verify & Save Encrypted Token')}
                </button>
              </form>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">{tr(lang, 'ระเบียน DNS ทั้งหมดในระบบ', 'All Platform DNS Records')} ({adminDnsData.records.length})</span>
                  <span className="font-mono text-slate-500">
                    CF Zones: {adminDnsData.cloudflareZones?.ok ? `${(adminDnsData.cloudflareZones.zones || []).length} live` : adminDnsData.cloudflareZones?.message || 'Local store'}
                  </span>
                </div>
                <table className="w-full text-left text-xs font-mono">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4">{tr(lang, 'โดเมน', 'Domain')}</th>
                      <th className="py-2.5 px-4">{tr(lang, 'ประเภท', 'Type')}</th>
                      <th className="py-2.5 px-4">{tr(lang, 'ชื่อ', 'Name')}</th>
                      <th className="py-2.5 px-4">{tr(lang, 'ค่าปลายทาง', 'Content')}</th>
                      <th className="py-2.5 px-4">{tr(lang, 'เจ้าของ', 'Owner')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {adminDnsData.records.map((r) => (
                      <tr key={String(r.id)}>
                        <td className="py-2.5 px-4">{String(r.domain_name)}</td>
                        <td className="py-2.5 px-4 text-blue-600 dark:text-blue-400">{String(r.record_type)}</td>
                        <td className="py-2.5 px-4">{String(r.name)}</td>
                        <td className="py-2.5 px-4 break-all">{String(r.content)}</td>
                        <td className="py-2.5 px-4 text-slate-500">{String(r.owner_email)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 8-11: ORDERS / PAYMENTS / SUBSCRIPTIONS / INVOICES */}
          {tab === 'orders' && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
              <table className="w-full text-left text-xs font-mono">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">{tr(lang, 'เลขคำสั่งซื้อ', 'Order #')}</th>
                    <th className="py-3 px-4">{tr(lang, 'ลูกค้า', 'Customer')}</th>
                    <th className="py-3 px-4">{tr(lang, 'รอบบิล', 'Cycle')}</th>
                    <th className="py-3 px-4">{tr(lang, 'ยอดรวม', 'Total')}</th>
                    <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {billingData.orders.map((o) => (
                    <tr key={String(o.id)}>
                      <td className="py-3 px-4">{String(o.order_number)}</td>
                      <td className="py-3 px-4">{String(o.customer_email)}</td>
                      <td className="py-3 px-4">{String(o.billing_cycle || 'unified')}</td>
                      <td className="py-3 px-4 tabular-nums">THB {Number(o.total_thb).toFixed(2)}</td>
                      <td className="py-3 px-4">{String(o.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'payments' && (
            <div className="space-y-6">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4">{tr(lang, 'รหัสธุรกรรม', 'Transaction ID')}</th>
                      <th className="py-3 px-4">{tr(lang, 'ลูกค้า', 'Customer')}</th>
                      <th className="py-3 px-4">{tr(lang, 'ช่องทาง', 'Gateway')}</th>
                      <th className="py-3 px-4">{tr(lang, 'จำนวนเงิน', 'Amount')}</th>
                      <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                      <th className="py-3 px-4 text-right">{tr(lang, 'จัดการ', 'Action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {billingData.payments.map((p) => (
                      <tr key={String(p.id)}>
                        <td className="py-3 px-4">{String(p.transaction_id)}</td>
                        <td className="py-3 px-4">{String(p.customer_email)}</td>
                        <td className="py-3 px-4">{String(p.gateway)}</td>
                        <td className="py-3 px-4 tabular-nums">THB {Number(p.amount_thb).toFixed(2)}</td>
                        <td className="py-3 px-4">{String(p.status)}</td>
                        <td className="py-3 px-4 text-right">
                          {p.status === 'paid' && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDialog({
                                  title: tr(lang, 'ยืนยันการคืนเงิน (Refund)', 'Confirm Payment Refund'),
                                  message: tr(
                                    lang,
                                    `ต้องการคืนเงินจำนวน THB ${Number(p.amount_thb).toFixed(2)} สำหรับรายการ ${String(p.transaction_id)} หรือไม่?`,
                                    `Refund THB ${Number(p.amount_thb).toFixed(2)} for transaction ${String(p.transaction_id)}?`
                                  ),
                                  onConfirm: async () => {
                                    await apiRequest(`/admin/payments/${p.id}/refund`, { method: 'POST' });
                                    onNotify('info', tr(lang, 'คืนเงินรายการนี้แล้ว', 'Payment refunded'));
                                    loadTab('payments');
                                  },
                                })
                              }
                              className="text-amber-500 hover:underline"
                            >
                              {tr(lang, 'คืนเงิน', 'Refund')}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(billingData.webhookEvents || []).length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                  <h3 className="text-xs font-semibold p-4 border-b border-slate-200 dark:border-slate-800">
                    {tr(lang, 'เหตุการณ์ Webhook การชำระเงินที่ผ่านการตรวจสอบ', 'Verified Payment Webhook Events')}
                  </h3>
                  <table className="w-full text-left text-xs font-mono">
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(billingData.webhookEvents || []).map((ev) => (
                        <tr key={String(ev.id)}>
                          <td className="py-2 px-4">{String(ev.event_id)}</td>
                          <td className="py-2 px-4">{String(ev.gateway)}</td>
                          <td className="py-2 px-4 text-blue-500">{String(ev.event_type)}</td>
                          <td className="py-2 px-4 text-slate-500">{String(ev.processed_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'subscriptions' && (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await apiRequest<{ renewed: number; expired: number }>('/admin/billing/run-renewals', {
                      method: 'POST',
                    });
                    onNotify('success', tr(lang, 'ประมวลผลรอบต่ออายุเสร็จสิ้น', 'Renewal Sweep Complete'), `${tr(lang, 'ต่ออายุ', 'Renewed')}: ${res.renewed}, ${tr(lang, 'หมดอายุ', 'Expired')}: ${res.expired}`);
                    loadTab('subscriptions');
                  }}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                >
                  {tr(lang, 'รันรอบต่ออายุสมาชิกอัตโนมัติ', 'Run Subscription Renewal Sweep')}
                </button>
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4">{tr(lang, 'ลูกค้า', 'Customer')}</th>
                      <th className="py-3 px-4">{tr(lang, 'บัญชี', 'Account')}</th>
                      <th className="py-3 px-4">{tr(lang, 'รอบบิล', 'Cycle')}</th>
                      <th className="py-3 px-4">{tr(lang, 'วันสิ้นสุดรอบ', 'Period End')}</th>
                      <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {billingData.subscriptions.map((s) => (
                      <tr key={String(s.id)}>
                        <td className="py-3 px-4">{String(s.customer_email)}</td>
                        <td className="py-3 px-4">{String(s.account_code || s.id)}</td>
                        <td className="py-3 px-4">{String(s.billing_cycle)}</td>
                        <td className="py-3 px-4">{String(s.current_period_end).slice(0, 10)}</td>
                        <td className="py-3 px-4">{String(s.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'invoices' && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
              <table className="w-full text-left text-xs font-mono">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">{tr(lang, 'เลขใบแจ้งหนี้', 'Invoice #')}</th>
                    <th className="py-3 px-4">{tr(lang, 'ลูกค้า', 'Customer')}</th>
                    <th className="py-3 px-4">{tr(lang, 'ยอดเงิน', 'Amount')}</th>
                    <th className="py-3 px-4">{tr(lang, 'วันที่ออก', 'Issued')}</th>
                    <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {billingData.invoices.map((i) => (
                    <tr key={String(i.id)}>
                      <td className="py-3 px-4">{String(i.invoice_number)}</td>
                      <td className="py-3 px-4">{String(i.customer_email)}</td>
                      <td className="py-3 px-4 tabular-nums">THB {Number(i.amount_thb).toFixed(2)}</td>
                      <td className="py-3 px-4">{String(i.issued_at).slice(0, 10)}</td>
                      <td className="py-3 px-4">{String(i.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 12. SERVER NODES */}
          {tab === 'nodes' && (
            <div className="space-y-6">
              <form
                onSubmit={handleAddNode}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-4"
              >
                <h2 className="text-sm font-semibold">{tr(lang, 'ลงทะเบียนโหนดเซิร์ฟเวอร์ใหม่', 'Register New Hosting Node')}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <input
                    type="text"
                    required
                    value={newNodeCode}
                    onChange={(e) => setNewNodeCode(e.target.value)}
                    placeholder={tr(lang, 'รหัสโหนด (เช่น node-04)', 'Node Code (e.g. node-04)')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  />
                  <input
                    type="text"
                    required
                    value={newNodeName}
                    onChange={(e) => setNewNodeName(e.target.value)}
                    placeholder={tr(lang, 'ชื่อโหนด', 'Display Name')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                  />
                  <input
                    type="text"
                    required
                    value={newNodeHostname}
                    onChange={(e) => setNewNodeHostname(e.target.value)}
                    placeholder="Hostname (sg3.novahost.cloud)"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  />
                  <input
                    type="text"
                    required
                    value={newNodeIp}
                    onChange={(e) => setNewNodeIp(e.target.value)}
                    placeholder={tr(lang, 'IP สาธารณะ (เช่น 203.0.113.45)', 'Public IP (e.g. 203.0.113.45)')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  />
                  <input
                    type="text"
                    value={newNodeRegion}
                    onChange={(e) => setNewNodeRegion(e.target.value)}
                    placeholder={tr(lang, 'ภูมิภาค (Region)', 'Region')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  />
                  <input
                    type="number"
                    value={newNodeDisk}
                    onChange={(e) => setNewNodeDisk(Number(e.target.value))}
                    placeholder="Disk MB"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  />
                  <input
                    type="number"
                    value={newNodeRam}
                    onChange={(e) => setNewNodeRam(Number(e.target.value))}
                    placeholder="RAM MB"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700"
                  >
                    <Plus className="w-4 h-4" />
                    {tr(lang, 'ลงทะเบียนโหนด', 'Register Node')}
                  </button>
                </div>
                {issuedAgentToken && (
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 font-mono text-xs">
                    {tr(lang, 'รหัสลับ Node Agent (แสดงครั้งเดียว):', 'One-time Node Agent Secret:')} <strong>{issuedAgentToken}</strong>
                  </div>
                )}
              </form>

              <div className="space-y-3">
                {nodes.map((n) => (
                  <div
                    key={n.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                        <span className="font-mono">{n.node_code}</span>
                        <span>·</span>
                        <span>{n.name}</span>
                        <span>·</span>
                        <span className={n.status === 'online' ? 'text-emerald-500 text-xs' : 'text-amber-500 text-xs'}>
                          {n.status.toUpperCase()} {n.maintenance_mode ? '(MAINTENANCE)' : ''}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-slate-500">
                        {n.hostname} ({n.ip_address}) · {n.region} · {n.os_name} · {n.is_local_host ? tr(lang, 'ข้อมูล OS จริงบนเครื่อง', 'Live Host OS Telemetry') : tr(lang, 'Heartbeat จาก Agent', 'Agent Heartbeat')}
                      </p>
                      <p className="font-mono text-xs text-slate-500 tabular-nums">
                        CPU {n.cpu_usage_pct}% · RAM {n.used_ram_mb}/{n.total_ram_mb} MB · vRAM {n.used_vram_mb ?? 0}/{n.vram_mb ?? 0} MB · Disk {Math.round(n.used_disk_mb / 1024)}/{Math.round(n.total_disk_mb / 1024)} GB · {tr(lang, 'บัญชี', 'Accounts')} {n.active_accounts}/{n.max_accounts}
                      </p>
                      <p className="text-xs text-slate-500">
                        {tr(lang, 'ข้อมูลรับรอง Agent:', 'Agent credential:')}{' '}
                        {n.agent_credential_configured
                          ? tr(lang, 'กำหนดแล้ว', 'configured')
                          : tr(lang, 'ยังไม่กำหนด', 'not configured')}
                        {n.agent_credential_rotation_pending
                          ? ` · ${tr(lang, 'รอเปิดใช้งานหลัง heartbeat แรก', 'rotation pending activation')}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <div className="inline-flex items-center gap-1 border border-slate-300 dark:border-slate-700 rounded-lg p-1 bg-slate-50 dark:bg-[#090B10]">
                        <span className="px-1.5 font-mono text-[11px] text-slate-500">vRAM:</span>
                        {[16, 32, 64, 128].map((gb) => {
                          const targetMb = gb * 1024;
                          const isCurrent = Math.round(Number(n.vram_mb || 0) / 1024) === gb;
                          return (
                            <button
                              key={gb}
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/admin/nodes/${n.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ vramMb: targetMb }),
                                });
                                onNotify('success', tr(lang, 'อัปเดต vRAM สำเร็จ', 'vRAM Updated'), `${n.node_code}: ${gb} GB vRAM`);
                                loadTab('nodes');
                              }}
                              className={`px-2 py-0.5 rounded font-mono text-[11px] transition-colors ${
                                isCurrent ? 'bg-blue-600 text-white font-semibold' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                              }`}
                            >
                              {gb}G
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const result = await apiRequest<{ oneTimeAgentToken: string }>(
                              `/admin/nodes/${n.id}/agent-credential/rotate`,
                              { method: 'POST' },
                            );
                            setIssuedAgentToken(result.oneTimeAgentToken);
                            onNotify(
                              'success',
                              tr(lang, 'สร้าง Credential ใหม่แล้ว', 'New credential staged'),
                              tr(
                                lang,
                                'ติดตั้งรหัสใหม่บน Agent; Credential เดิมยังใช้ได้จนกว่า heartbeat ใหม่จะเปิดใช้งานรหัสนี้',
                                'Install the new token on the agent. The existing token stays active until the new credential sends its first heartbeat.',
                              ),
                            );
                            loadTab('nodes');
                          } catch (err) {
                            onNotify('error', tr(lang, 'หมุนเวียน Credential ไม่สำเร็จ', 'Credential rotation failed'), err instanceof Error ? err.message : 'Error');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                      >
                        {tr(lang, 'หมุนเวียน Agent Key', 'Rotate Agent Key')}
                      </button>
                      {(n.agent_credential_configured || n.agent_credential_rotation_pending) && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDialog({
                              title: tr(lang, 'เพิกถอน Credential ของ Agent', 'Revoke Agent Credential'),
                              message: tr(
                                lang,
                                `โหนด ${n.node_code} จะส่ง heartbeat ไม่ได้จนกว่าจะลงทะเบียน Credential ใหม่`,
                                `${n.node_code} will stop authenticating until a new credential is installed.`,
                              ),
                              onConfirm: async () => {
                                await apiRequest(`/admin/nodes/${n.id}/agent-credential`, { method: 'DELETE' });
                                onNotify('success', tr(lang, 'เพิกถอน Credential แล้ว', 'Credential revoked'));
                                loadTab('nodes');
                              },
                            })
                          }
                          className="px-3 py-1.5 rounded-lg border border-red-300 text-red-600 dark:border-red-900"
                        >
                          {tr(lang, 'เพิกถอน Key', 'Revoke Key')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/nodes/${n.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({
                              maintenanceMode: !n.maintenance_mode,
                              status: n.maintenance_mode ? 'online' : 'maintenance',
                            }),
                          });
                          loadTab('nodes');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                      >
                        {n.maintenance_mode ? tr(lang, 'ออกจากโหมดบำรุงรักษา', 'Exit Maintenance') : tr(lang, 'โหมดบำรุงรักษา', 'Maintenance')}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await apiRequest<{ message: string }>(`/admin/nodes/${n.id}/service-restart`, {
                            method: 'POST',
                            body: JSON.stringify({ service: 'php-fpm' }),
                          });
                          onNotify('success', tr(lang, 'สั่งงาน Agent สำเร็จ', 'Agent Action Executed'), res.message);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                      >
                        {tr(lang, 'รีโหลด PHP-FPM', 'Reload PHP-FPM')}
                      </button>
                      {n.active_accounts === 0 && !n.is_local_host && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDialog({
                              title: tr(lang, 'ลบโหนดเซิร์ฟเวอร์', 'Remove Server Node'),
                              message: tr(lang, `ต้องการปลดระวางและลบโหนด ${n.node_code} หรือไม่?`, `Decommission and delete node ${n.node_code}?`),
                              onConfirm: async () => {
                                await apiRequest(`/admin/nodes/${n.id}`, { method: 'DELETE' });
                                loadTab('nodes');
                              },
                            })
                          }
                          className="px-3 py-1.5 rounded-lg text-red-500 hover:bg-red-500/10"
                        >
                          {tr(lang, 'ลบโหนด', 'Remove')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Multi-Node Scheduler Dry-Run Simulator */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await apiRequest<typeof simResult>('/admin/scheduler/simulate', {
                    method: 'POST',
                    body: JSON.stringify({ requiredDiskMb: simDiskMb, preferredRegion: simRegion || undefined }),
                  });
                  setSimResult(res);
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-4 text-xs"
              >
                <h2 className="text-sm font-semibold">{tr(lang, 'จำลองการจัดวางโหนดของ Node Scheduler', 'Node Scheduler Dry-Run Simulator')}</h2>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2">
                    <span>{tr(lang, 'พื้นที่ดิสก์ที่ต้องการ (MB):', 'Required Disk (MB):')}</span>
                    <input
                      type="number"
                      min={100}
                      value={simDiskMb}
                      onChange={(e) => setSimDiskMb(Number(e.target.value))}
                      className="w-28 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                    />
                  </label>
                  <input
                    type="text"
                    value={simRegion}
                    onChange={(e) => setSimRegion(e.target.value)}
                    placeholder={tr(lang, 'ภูมิภาคที่ต้องการ (ไม่บังคับ)', 'Preferred region (optional)')}
                    className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  />
                  <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">
                    {tr(lang, 'จำลองการจัดสรรโหนด', 'Simulate Placement')}
                  </button>
                </div>
                {simResult && (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#090B10] font-mono space-y-1.5">
                    <p className="font-semibold">
                      {tr(lang, 'โหนดที่ถูกเลือก:', 'Winner:')}{' '}
                      {simResult.selected
                        ? `${simResult.selected.node_code} (Score ${simResult.selected.score}, Free Disk ${simResult.selected.freeDiskMb} MB)`
                        : tr(lang, 'ไม่พบโหนดที่รองรับได้', 'No eligible node found')}
                    </p>
                    {simResult.candidates.map((c) => (
                      <p key={c.node_code} className="text-slate-500">
                        Candidate {c.node_code} [{c.region}]: score={c.score} · freeDisk={c.freeDiskMb}MB · slots={c.availableSlots}
                      </p>
                    ))}
                    {simResult.rejectedReasons.map((r, i) => (
                      <p key={i} className="text-amber-500">
                        Rejected {r.nodeCode}: {r.reason}
                      </p>
                    ))}
                  </div>
                )}
              </form>
            </div>
          )}

          {/* 13. NODE MONITORING */}
          {tab === 'monitoring' && (
            <div className="space-y-6">
              <NodeHealthVisualizer
                nodes={nodes}
                isDark={isDark}
                lang={lang}
                pollIntervalMs={pollIntervalMs}
                isRefreshing={isMonitoringRefreshing}
                lastUpdatedAt={monitoringLastUpdated}
                onChangePollInterval={setPollIntervalMs}
                onRefresh={() => void refreshMonitoringNodes(false)}
              />

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <h3 className="text-xs font-semibold p-4 border-b border-slate-200 dark:border-slate-800">
                  {tr(lang, 'คิวงานจัดสรรทรัพยากร (Provisioning Jobs)', 'Provisioning Jobs Queue')} ({adminJobs.length})
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-4">{tr(lang, 'บัญชี', 'Account')}</th>
                        <th className="py-2.5 px-4">{tr(lang, 'โหนด', 'Node')}</th>
                        <th className="py-2.5 px-4">{tr(lang, 'คำสั่ง', 'Action')}</th>
                        <th className="py-2.5 px-4">{tr(lang, 'สถานะ / ลองซ้ำ', 'Status / Retries')}</th>
                        <th className="py-2.5 px-4 text-right">{tr(lang, 'ควบคุม', 'Control')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {adminJobs.map((j) => (
                        <tr key={String(j.id)}>
                          <td className="py-2.5 px-4">{String(j.account_code)} ({String(j.primary_domain)})</td>
                          <td className="py-2.5 px-4">{String(j.node_code)}</td>
                          <td className="py-2.5 px-4">{String(j.action)}</td>
                          <td className="py-2.5 px-4">
                            {String(j.status)} (retries: {String(j.retry_count ?? 0)})
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/admin/jobs/${j.id}/retry`, { method: 'POST' });
                                onNotify('success', tr(lang, 'สั่งรันงานจัดสรรใหม่แล้ว', 'Provisioning job retried'));
                                loadTab('monitoring');
                              }}
                              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                            >
                              {tr(lang, 'รันใหม่', 'Retry Job')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 14-15: SSL & BACKUPS */}
          {tab === 'ssl' && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
              <table className="w-full text-left text-xs font-mono">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">{tr(lang, 'โดเมน', 'Domain')}</th>
                    <th className="py-3 px-4">{tr(lang, 'เจ้าของ', 'Owner')}</th>
                    <th className="py-3 px-4">{tr(lang, 'วิธีตรวจสอบ', 'Challenge')}</th>
                    <th className="py-3 px-4">{tr(lang, 'วันหมดอายุ', 'Expires')}</th>
                    <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {hostingData.sslCerts.map((c) => (
                    <tr key={String(c.id)}>
                      <td className="py-3 px-4">{String(c.domain_name)}</td>
                      <td className="py-3 px-4">{String(c.owner_email)}</td>
                      <td className="py-3 px-4">{String(c.challenge_type)}</td>
                      <td className="py-3 px-4">{String(c.expires_at).slice(0, 10)}</td>
                      <td className="py-3 px-4 text-emerald-500">{String(c.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'backups' && (
            <div className="space-y-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!triggerBackupAcctId) return;
                  const res = await apiRequest<{ filename: string }>('/admin/backups/trigger', {
                    method: 'POST',
                    body: JSON.stringify({ accountId: triggerBackupAcctId, backupType: triggerBackupType }),
                  });
                  onNotify('success', tr(lang, 'สั่งสำรองข้อมูลโดยแอดมินสำเร็จ', 'Admin Backup Triggered'), res.filename);
                  loadTab('backups');
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={triggerBackupAcctId}
                    onChange={(e) => setTriggerBackupAcctId(Number(e.target.value))}
                    aria-label={tr(lang, 'เลือกบัญชีที่จะสำรองข้อมูล', 'Select account to backup')}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                  >
                    {hostingData.accounts.map((a) => (
                      <option key={String(a.id)} value={Number(a.id)}>
                        {String(a.account_code)} ({String(a.primary_domain)})
                      </option>
                    ))}
                  </select>
                  <select
                    value={triggerBackupType}
                    onChange={(e) => setTriggerBackupType(e.target.value as 'full' | 'website' | 'database')}
                    aria-label={tr(lang, 'ขอบเขตการสำรองข้อมูล', 'Backup scope')}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                  >
                    <option value="full">{tr(lang, 'สำรองข้อมูลทั้งหมด (Full)', 'Full Backup')}</option>
                    <option value="website">{tr(lang, 'เฉพาะไฟล์เว็บไซต์', 'Website Files')}</option>
                    <option value="database">{tr(lang, 'เฉพาะฐานข้อมูล SQL', 'Database Snapshot')}</option>
                  </select>
                </div>
                <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">
                  {tr(lang, 'สั่งสำรองข้อมูลทันที', 'Trigger Snapshot')}
                </button>
              </form>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4">{tr(lang, 'ไฟล์สำรอง', 'Archive')}</th>
                      <th className="py-3 px-4">{tr(lang, 'รหัสบัญชี', 'Account')}</th>
                      <th className="py-3 px-4">{tr(lang, 'เจ้าของ', 'Owner')}</th>
                      <th className="py-3 px-4">{tr(lang, 'ขนาด', 'Size')}</th>
                      <th className="py-3 px-4">{tr(lang, 'สถานะ', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {hostingData.backups.map((b) => (
                      <tr key={String(b.id)}>
                        <td className="py-3 px-4">{String(b.filename)}</td>
                        <td className="py-3 px-4">{String(b.account_code)}</td>
                        <td className="py-3 px-4">{String(b.owner_email)}</td>
                        <td className="py-3 px-4 tabular-nums">{String(b.size_bytes)} B</td>
                        <td className="py-3 px-4">{String(b.status || 'completed')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 16. SUPPORT TICKETS */}
          {tab === 'tickets' && (
            <div className="space-y-4">
              {adminTickets.map((t) => (
                <div key={String(t.id)} className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <p className="font-semibold text-sm">
                      <span className="font-mono text-blue-600 dark:text-blue-400 mr-2">{String(t.ticket_number)}</span>
                      {String(t.subject)} · <span className="text-slate-500">{String(t.customer_email)}</span>
                    </p>
                    <span className="font-mono">{String(t.status)}</span>
                  </div>
                  <div className="space-y-2">
                    {((t.messages as Array<Record<string, unknown>>) || []).map((m) => (
                      <div
                        key={String(m.id)}
                        className={`p-3 rounded-lg text-xs ${
                          Number(m.is_internal_note) === 1
                            ? 'bg-amber-500/10 border border-amber-500/30'
                            : 'bg-slate-50 dark:bg-[#090B10]'
                        }`}
                      >
                        <p className="font-semibold">
                          {String(m.sender_name)} {Number(m.is_internal_note) === 1 ? tr(lang, '(บันทึกภายในทีม)', '(Internal Note)') : ''}
                        </p>
                        <p className="mt-1">{String(m.message)}</p>
                      </div>
                    ))}
                  </div>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const msg = ticketReplies[Number(t.id)] || '';
                      if (!msg.trim()) return;
                      await apiRequest(`/admin/tickets/${t.id}/reply`, {
                        method: 'POST',
                        body: JSON.stringify({
                          message: msg,
                          isInternalNote: Boolean(ticketInternal[Number(t.id)]),
                        }),
                      });
                      setTicketReplies({ ...ticketReplies, [Number(t.id)]: '' });
                      loadTab('tickets');
                    }}
                    className="flex flex-wrap gap-2 items-center"
                  >
                    <input
                      type="text"
                      value={ticketReplies[Number(t.id)] || ''}
                      onChange={(e) => setTicketReplies({ ...ticketReplies, [Number(t.id)]: e.target.value })}
                      placeholder={tr(lang, 'ตอบกลับลูกค้าหรือเพิ่มบันทึกภายใน...', 'Reply to customer or add internal note...')}
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                    />
                    <label className="inline-flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={Boolean(ticketInternal[Number(t.id)])}
                        onChange={(e) => setTicketInternal({ ...ticketInternal, [Number(t.id)]: e.target.checked })}
                      />
                      {tr(lang, 'บันทึกภายใน', 'Internal Note')}
                    </label>
                    <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                      {tr(lang, 'ส่งข้อความ', 'Send')}
                    </button>
                  </form>
                </div>
              ))}
            </div>
          )}

          {/* 17-18. ACTIVITY LOGS & SECURITY */}
          {tab === 'logs' && (() => {
            const filteredLogs = logsData.logs.filter((l) => {
              const q = logsSearch.trim().toLowerCase();
              if (!q) return true;
              return (
                String(l.actor_email).toLowerCase().includes(q) ||
                String(l.action).toLowerCase().includes(q) ||
                String(l.detail).toLowerCase().includes(q)
              );
            });
            const pageSize = 20;
            const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
            const safePage = Math.min(logsPage, totalPages - 1);
            const slice = filteredLogs.slice(safePage * pageSize, (safePage + 1) * pageSize);

            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <input
                    type="text"
                    value={logsSearch}
                    onChange={(e) => {
                      setLogsSearch(e.target.value);
                      setLogsPage(0);
                    }}
                    placeholder={tr(lang, 'กรองบันทึกตามผู้กระทำ คำสั่ง หรือรายละเอียด...', 'Filter logs by actor, action, or detail...')}
                    aria-label={tr(lang, 'กรองบันทึกกิจกรรม', 'Filter activity logs')}
                    className="max-w-sm w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs"
                  />
                  <div className="flex items-center gap-2 text-xs font-mono">
                    <button
                      type="button"
                      disabled={safePage === 0}
                      onClick={() => setLogsPage((p) => Math.max(0, p - 1))}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
                    >
                      {tr(lang, 'ก่อนหน้า', 'Prev')}
                    </button>
                    <span>
                      {tr(lang, 'หน้า', 'Page')} {safePage + 1} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setLogsPage((p) => Math.min(totalPages - 1, p + 1))}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
                    >
                      {tr(lang, 'ถัดไป', 'Next')}
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-3 px-4">{tr(lang, 'เวลา', 'Timestamp')}</th>
                        <th className="py-3 px-4">{tr(lang, 'ผู้กระทำ', 'Actor')}</th>
                        <th className="py-3 px-4">{tr(lang, 'เหตุการณ์', 'Action')}</th>
                        <th className="py-3 px-4">{tr(lang, 'รายละเอียด', 'Detail')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {slice.map((l) => (
                        <tr key={String(l.id)}>
                          <td className="py-2.5 px-4 text-slate-500">{String(l.created_at)}</td>
                          <td className="py-2.5 px-4">{String(l.actor_email)}</td>
                          <td className="py-2.5 px-4 text-blue-600 dark:text-blue-400">{String(l.action)}</td>
                          <td className="py-2.5 px-4">{String(l.detail)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {tab === 'security' && (
            <div className="space-y-6">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    {tr(lang, 'มาตรการควบคุมความปลอดภัยที่เปิดใช้งาน', 'Active Security Controls')}
                  </h2>
                  <span className="font-mono text-slate-500">
                    {tr(lang, 'เปิดใช้งาน 2FA:', '2FA Enabled:')} {securityData.twoFaStats?.enabled ?? 0} / {securityData.twoFaStats?.total ?? 0} {tr(lang, 'บัญชี', 'users')}
                  </span>
                </div>
                <p>· {tr(lang, 'Parameterized SQL Queries และตรวจสอบ owner_id แยกสิทธิ์ผู้เช่าทุก Endpoint', 'Parameterized SQL queries & strict tenant owner_id verification across all endpoints')}</p>
                <p>· {tr(lang, 'Bearer Session ในหน่วยความจำ, แฮชรหัสผ่านด้วย scrypt + salt และจำกัดความถี่การล็อกอิน (8 ครั้ง / 10 นาที)', 'Memory-held Bearer sessions, per-user salted scrypt password hashes, and login rate limiting (8 attempts / 10m)')}</p>
                <p>· {tr(lang, 'จำกัด Canonical Path + Symlink Confinement, Allowlist นามสกุลไฟล์ และคุมขนาด ZIP Stream', 'Canonical path + symlink confinement, upload extension allowlist, and streaming ZIP size guard')}</p>
                <p>· {tr(lang, 'ตรวจลายเซ็น HMAC-SHA256 กัน Replay สำหรับ Node Agent/Webhook และเข้ารหัสโทเคน Cloudflare ด้วย AES-256-GCM', 'HMAC-SHA256 replay-protected Node Agent & payment webhooks + AES-256-GCM encrypted Cloudflare tokens')}</p>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <h3 className="text-xs font-semibold p-4 border-b border-slate-200 dark:border-slate-800">
                  {tr(lang, 'เซสชันที่ใช้งานอยู่ทั้งหมด', 'Live Active Sessions')} ({securityData.activeSessions.length})
                </h3>
                <table className="w-full text-left text-xs font-mono">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4">{tr(lang, 'อีเมลผู้ใช้', 'User Email')}</th>
                      <th className="py-2.5 px-4">IP</th>
                      <th className="py-2.5 px-4">{tr(lang, 'ใช้งานล่าสุด', 'Last Seen')}</th>
                      <th className="py-2.5 px-4 text-right">{tr(lang, 'จัดการ', 'Action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {securityData.activeSessions.map((s) => (
                      <tr key={String(s.id)}>
                        <td className="py-2.5 px-4">{String(s.email)}</td>
                        <td className="py-2.5 px-4">{String(s.ip_address)}</td>
                        <td className="py-2.5 px-4 text-slate-500">{String(s.last_seen_at)}</td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/admin/security/revoke-session/${s.id}`, { method: 'POST' });
                              onNotify('info', tr(lang, 'เพิกถอนเซสชันแล้ว', 'Session revoked'));
                              loadTab('security');
                            }}
                            className="text-red-500 hover:underline"
                          >
                            {tr(lang, 'เพิกถอน', 'Revoke')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <h3 className="text-xs font-semibold p-4 border-b border-slate-200 dark:border-slate-800">
                  {tr(lang, 'ความพยายามเข้าสู่ระบบล่าสุด', 'Recent Authentication Attempts')}
                </h3>
                <table className="w-full text-left text-xs font-mono">
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {logsData.loginAttempts.map((la, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-4">{String(la.email)}</td>
                        <td className="py-2.5 px-4">{String(la.ip_address)}</td>
                        <td className={`py-2.5 px-4 ${Number(la.success) === 1 ? 'text-emerald-500' : 'text-red-500'}`}>
                          {String(la.reason)}
                        </td>
                        <td className="py-2.5 px-4 text-slate-500">{String(la.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 19. SYSTEM SETTINGS & HEALTH / PHP EXPORT */}
          {tab === 'settings' && (
            <div className="space-y-6">
              {healthInfo && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-2 text-xs font-mono">
                  <h2 className="font-sans text-sm font-semibold mb-2">{tr(lang, 'สถานะสุขภาพระบบและตัวติดตั้ง', 'System Health & Installer Status')}</h2>
                  <p>Status: {String(healthInfo.status)} · Runtime: {String(healthInfo.runtime)}</p>
                  <p>Database: {String(healthInfo.database)} · Storage Writable: {String(healthInfo.storageWritable)}</p>
                  <p>Host: {String(healthInfo.hostname)} · Online Nodes: {String(healthInfo.nodesOnline)}</p>
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/admin/settings', {
                    method: 'POST',
                    body: JSON.stringify({ settings: settingsMap }),
                  });
                  onNotify('success', tr(lang, 'บันทึกการตั้งค่าระบบแล้ว', 'System settings saved'));
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-4"
              >
                <h2 className="text-sm font-semibold">{tr(lang, 'การตั้งค่าแพลตฟอร์มส่วนกลาง', 'Global Platform Configuration')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {Object.entries(settingsMap).map(([k, v]) => (
                    <div key={k}>
                      <label className="block font-mono text-slate-500 mb-1">{k}</label>
                      <input
                        type="text"
                        value={v}
                        onChange={(e) => setSettingsMap({ ...settingsMap, [k]: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                      />
                    </div>
                  ))}
                </div>
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                  {tr(lang, 'บันทึกการตั้งค่าระบบ', 'Save System Settings')}
                </button>
              </form>
            </div>
          )}

          {resetPwdTarget && (
            <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest(`/admin/users/${resetPwdTarget.id}/reset-password`, {
                      method: 'POST',
                      body: JSON.stringify({ newPassword: resetPwdTarget.newPassword }),
                    });
                    onNotify('success', tr(lang, 'รีเซ็ตรหัสผ่านและล้างเซสชันผู้ใช้แล้ว', 'User password reset & sessions cleared'), resetPwdTarget.email);
                    setResetPwdTarget(null);
                  } catch (err) {
                    onNotify('error', tr(lang, 'รีเซ็ตรหัสผ่านไม่สำเร็จ', 'Password reset failed'), err instanceof Error ? err.message : 'Error');
                  }
                }}
                className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4"
              >
                <h3 className="text-sm font-semibold">{tr(lang, 'รีเซ็ตรหัสผ่านสำหรับ', 'Reset Password for')} {resetPwdTarget.email}</h3>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetPwdTarget.newPassword}
                  onChange={(e) => setResetPwdTarget({ ...resetPwdTarget, newPassword: e.target.value })}
                  placeholder={tr(lang, 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)', 'New password (min 8 chars)')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setResetPwdTarget(null)} className="px-3 py-1.5 text-xs">
                    {tr(lang, 'ยกเลิก', 'Cancel')}
                  </button>
                  <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                    {tr(lang, 'รีเซ็ตรหัสผ่าน', 'Reset Password')}
                  </button>
                </div>
              </form>
            </div>
          )}

          {confirmDialog && (
            <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
              <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4">
                <h3 className="text-sm font-semibold text-red-500">{confirmDialog.title}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">{confirmDialog.message}</p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDialog(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    {tr(lang, 'ยกเลิก', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const act = confirmDialog.onConfirm;
                      setConfirmDialog(null);
                      try {
                        await act();
                      } catch (err) {
                        onNotify('error', tr(lang, 'ดำเนินการไม่สำเร็จ', 'Action failed'), err instanceof Error ? err.message : 'Error');
                      }
                    }}
                    className="px-4 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                  >
                    {tr(lang, 'ยืนยัน', 'Confirm')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
