import { useEffect, useState, type FormEvent } from 'react';
import {
  LayoutDashboard,
  Server,
  Globe,
  Network,
  FolderOpen,
  Database,
  Shield,
  Terminal,
  Archive,
  BarChart3,
  CreditCard,
  LifeBuoy,
  Settings,
  LogOut,
  Sun,
  Moon,
  Menu,
  X,
  Plus,
  RefreshCw,
  Download,
  RotateCcw,
  Trash2,
  CheckCircle2,
  Layers,
  Search,
  ChevronRight,
  CircleHelp,
} from 'lucide-react';
import { apiRequest, downloadWithAuth } from '../api/client';
import type {
  User,
  HostingAccount,
  WebsiteItem,
  DomainItem,
  DnsRecordItem,
  StoragePoolSummary,
} from '../types';
import { UsageAreaChart } from './Charts';
import { FileManagerPanel } from './FileManagerPanel';
import { NovaLogo } from './NovaLogo';
import { type Locale, t as tr } from '../i18n/translations';
import { navigateDocument } from '../routing';

type CustomerTab =
  | 'overview'
  | 'hosting'
  | 'websites'
  | 'domains'
  | 'dns'
  | 'files'
  | 'databases'
  | 'ssl'
  | 'sftp'
  | 'backups'
  | 'usage'
  | 'billing'
  | 'tickets'
  | 'settings';

const NAV_ITEMS: Array<{ id: CustomerTab; labelTh: string; labelEn: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', labelTh: 'ภาพรวมระบบ', labelEn: 'Overview', icon: LayoutDashboard },
  { id: 'hosting', labelTh: 'โฮสติ้งของฉัน', labelEn: 'My Hosting', icon: Server },
  { id: 'websites', labelTh: 'เว็บไซต์ของฉัน', labelEn: 'My Websites', icon: Layers },
  { id: 'domains', labelTh: 'โดเมน', labelEn: 'Domains', icon: Globe },
  { id: 'dns', labelTh: 'จัดการ DNS', labelEn: 'DNS Manager', icon: Network },
  { id: 'files', labelTh: 'จัดการไฟล์', labelEn: 'File Manager', icon: FolderOpen },
  { id: 'databases', labelTh: 'จัดการฐานข้อมูล', labelEn: 'Database Manager', icon: Database },
  { id: 'ssl', labelTh: 'จัดการ SSL', labelEn: 'SSL Manager', icon: Shield },
  { id: 'sftp', labelTh: 'FTP / SFTP', labelEn: 'FTP / SFTP', icon: Terminal },
  { id: 'backups', labelTh: 'สำรองข้อมูล', labelEn: 'Backup', icon: Archive },
  { id: 'usage', labelTh: 'สถิติการใช้งาน', labelEn: 'Usage Statistics', icon: BarChart3 },
  { id: 'billing', labelTh: 'การเงินและบิล', labelEn: 'Billing', icon: CreditCard },
  { id: 'tickets', labelTh: 'ตั๋วช่วยเหลือ', labelEn: 'Support Tickets', icon: LifeBuoy },
  { id: 'settings', labelTh: 'ตั้งค่าบัญชี', labelEn: 'Account Settings', icon: Settings },
];

const DASHBOARD_NAV_IDS: CustomerTab[] = ['overview', 'websites', 'hosting', 'usage', 'billing'];

export function CustomerPortal({
  user,
  isDark,
  lang,
  initialTab,
  onToggleTheme,
  onToggleLang,
  onSwitchAdmin,
  onOpenPublic,
  onLogout,
  onNotify,
}: {
  user: User;
  isDark: boolean;
  lang: Locale;
  initialTab?: CustomerTab;
  onToggleTheme: () => void;
  onToggleLang: (next?: Locale) => void;
  onSwitchAdmin?: () => void;
  onOpenPublic: () => void;
  onLogout: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [tab] = useState<CustomerTab>(initialTab || 'overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [moreNavOpen, setMoreNavOpen] = useState(false);
  const [siteSearch, setSiteSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [accounts, setAccounts] = useState<HostingAccount[]>([]);
  const [websites, setWebsites] = useState<WebsiteItem[]>([]);
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [sslCerts, setSslCerts] = useState<Array<Record<string, unknown>>>([]);
  const [activities, setActivities] = useState<Array<Record<string, unknown>>>([]);
  const [usageSeries, setUsageSeries] = useState<Array<{ recorded_date: string; disk_mb: number; bandwidth_mb: number; requests_count: number }>>([]);
  const [provisioningLogs, setProvisioningLogs] = useState<Array<Record<string, unknown>>>([]);
  const [storagePool, setStoragePool] = useState<StoragePoolSummary | null>(null);
  const [storageAvailable, setStorageAvailable] = useState(true);

  // Create Hosting form
  const [newPrimaryDomain, setNewPrimaryDomain] = useState('');
  const [preferredRegion, setPreferredRegion] = useState('ap-southeast-1');
  const [creatingHosting, setCreatingHosting] = useState(false);

  // Add Website form
  const [siteAcctId, setSiteAcctId] = useState<number>(0);
  const [siteDomain, setSiteDomain] = useState('');
  const [sitePhp, setSitePhp] = useState('8.2');

  // Add Domain form
  const [domAcctId, setDomAcctId] = useState<number>(0);
  const [domName, setDomName] = useState('');
  const [domType, setDomType] = useState<'external' | 'subdomain'>('external');
  const [domRole, setDomRole] = useState<'addon' | 'subdomain'>('addon');

  // DNS Manager state
  const [selectedDnsDomainId, setSelectedDnsDomainId] = useState<number>(0);
  const [dnsRecords, setDnsRecords] = useState<DnsRecordItem[]>([]);
  const [cfConfigured, setCfConfigured] = useState(false);
  const [dnsType, setDnsType] = useState('A');
  const [dnsName, setDnsName] = useState('');
  const [dnsContent, setDnsContent] = useState('');
  const [dnsTtl, setDnsTtl] = useState(300);
  const [dnsPriority, setDnsPriority] = useState<number | ''>('');
  const [dnsProxied, setDnsProxied] = useState(true);
  const [propagation, setPropagation] = useState<Record<string, unknown> | null>(null);
  const [editingDnsRecord, setEditingDnsRecord] = useState<DnsRecordItem | null>(null);

  // Databases state
  const [dbAcctId, setDbAcctId] = useState<number>(0);
  const [databases, setDatabases] = useState<Array<Record<string, unknown>>>([]);
  const [dbPrefix, setDbPrefix] = useState('');
  const [dbSuffix, setDbSuffix] = useState('');
  const [dbUsername, setDbUsername] = useState('');
  const [dbPassword, setDbPassword] = useState('');
  const [sqlImportTarget, setSqlImportTarget] = useState<number | null>(null);
  const [sqlImportText, setSqlImportText] = useState('');
  const [addDbUserTarget, setAddDbUserTarget] = useState<{ dbId: number; dbName: string } | null>(null);
  const [extraDbUsername, setExtraDbUsername] = useState('');
  const [extraDbPassword, setExtraDbPassword] = useState('');
  const [extraDbPrivileges, setExtraDbPrivileges] = useState('SELECT,INSERT,UPDATE,DELETE');
  const [editDbUserTarget, setEditDbUserTarget] = useState<{ id: number; db_username: string; privileges: string; password: string } | null>(null);
  const [dbInspectResult, setDbInspectResult] = useState<{ dbName: string; charset: string; sizeMb: number; tables: string[]; insertStatements: number; hasDump: boolean } | null>(null);

  // SSL state
  const [sslDomainId, setSslDomainId] = useState<number>(0);
  const [sslChallengeType, setSslChallengeType] = useState<'HTTP-01' | 'DNS-01'>('HTTP-01');

  // Backups state
  const [backups, setBackups] = useState<Array<Record<string, unknown>>>([]);
  const [backupSchedules, setBackupSchedules] = useState<Array<Record<string, unknown>>>([]);
  const [backupAcctId, setBackupAcctId] = useState<number>(0);
  const [backupType, setBackupType] = useState<'full' | 'website' | 'database'>('full');
  const [schedFrequency, setSchedFrequency] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [schedRetentionDays, setSchedRetentionDays] = useState<number>(30);
  const [schedEnabled, setSchedEnabled] = useState<boolean>(true);
  const [restoreTarget, setRestoreTarget] = useState<Record<string, unknown> | null>(null);

  // Confirmation modal for destructive portal actions
  const [confirmAction, setConfirmAction] = useState<{ title: string; message: string; onConfirm: () => Promise<void> } | null>(null);

  // Billing state
  const [billing, setBilling] = useState<{
    orders: Array<Record<string, unknown>>;
    payments: Array<Record<string, unknown>>;
    subscriptions: Array<Record<string, unknown>>;
    invoices: Array<Record<string, unknown>>;
  }>({ orders: [], payments: [], subscriptions: [], invoices: [] });

  // Tickets state
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [tktSubject, setTktSubject] = useState('');
  const [tktCategory, setTktCategory] = useState('Technical');
  const [tktPriority, setTktPriority] = useState('normal');
  const [tktMessage, setTktMessage] = useState('');
  const [replyTexts, setReplyTexts] = useState<Record<number, string>>({});

  // Account Settings state
  const [profileData, setProfileData] = useState<{
    user: Record<string, unknown> | null;
    profile: Record<string, unknown> | null;
    sessions: Array<Record<string, unknown>>;
    currentSessionId: string;
    loginHistory: Array<Record<string, unknown>>;
  }>({ user: null, profile: null, sessions: [], currentSessionId: '', loginHistory: [] });
  const [editFullName, setEditFullName] = useState(user.full_name);
  const [editCompany, setEditCompany] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoveryCodesModal, setRecoveryCodesModal] = useState<string[] | null>(null);
  const [verifyEmailInput, setVerifyEmailInput] = useState('');
  const [verifyEmailToken, setVerifyEmailToken] = useState('');

  async function refreshOverview() {
    setLoading(true);
    try {
      const data = await apiRequest<{
        accounts: HostingAccount[];
        websites: WebsiteItem[];
        domains: DomainItem[];
        sslCerts: Array<Record<string, unknown>>;
        activities: Array<Record<string, unknown>>;
        usageSeries: Array<{ recorded_date: string; disk_mb: number; bandwidth_mb: number; requests_count: number }>;
        provisioningLogs: Array<Record<string, unknown>>;
        storagePool?: StoragePoolSummary;
        storageAvailable?: boolean;
      }>('/portal/overview');

      setAccounts(data.accounts);
      setWebsites(data.websites);
      setDomains(data.domains);
      setSslCerts(data.sslCerts);
      setActivities(data.activities);
      setUsageSeries(data.usageSeries);
      setProvisioningLogs(data.provisioningLogs);
      if (data.storagePool) setStoragePool(data.storagePool);
      setStorageAvailable(data.storageAvailable !== false);

      if (data.accounts[0]) {
        if (!siteAcctId) setSiteAcctId(data.accounts[0].id);
        if (!domAcctId) setDomAcctId(data.accounts[0].id);
        if (!dbAcctId) setDbAcctId(data.accounts[0].id);
        if (!backupAcctId) setBackupAcctId(data.accounts[0].id);
      }
      if (data.domains[0]) {
        if (!selectedDnsDomainId) setSelectedDnsDomainId(data.domains[0].id);
        if (!sslDomainId) setSslDomainId(data.domains[0].id);
      }
    } catch (err) {
      onNotify('error', 'Failed to load workspace', err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadDnsForDomain(domainId: number) {
    if (!domainId) return;
    try {
      const res = await apiRequest<{ records: DnsRecordItem[]; cloudflareConfigured: boolean }>(
        `/portal/dns/${domainId}`
      );
      setDnsRecords(res.records);
      setCfConfigured(res.cloudflareConfigured);
      setPropagation(null);
    } catch (err) {
      setDnsRecords([]);
      onNotify('error', tr(lang, 'โหลด DNS ไม่สำเร็จ', 'Could not load DNS records'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function loadDatabases(accountId: number) {
    if (!accountId) return;
    try {
      const res = await apiRequest<{ databases: Array<Record<string, unknown>>; prefix: string }>(
        `/portal/databases/${accountId}`
      );
      setDatabases(res.databases);
      setDbPrefix(res.prefix);
    } catch (err) {
      setDatabases([]);
      onNotify('error', tr(lang, 'โหลดฐานข้อมูลไม่สำเร็จ', 'Could not load databases'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function loadBackups() {
    try {
      const res = await apiRequest<{ backups: Array<Record<string, unknown>>; schedules?: Array<Record<string, unknown>> }>('/portal/backups');
      setBackups(res.backups);
      setBackupSchedules(res.schedules || []);
    } catch (err) {
      setBackups([]);
      onNotify('error', tr(lang, 'โหลดข้อมูลสำรองไม่สำเร็จ', 'Could not load backups'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function loadBilling() {
    try {
      const res = await apiRequest<{
        orders: Array<Record<string, unknown>>;
        payments: Array<Record<string, unknown>>;
        subscriptions: Array<Record<string, unknown>>;
        invoices: Array<Record<string, unknown>>;
      }>('/portal/billing');
      setBilling(res);
    } catch (err) {
      onNotify('error', tr(lang, 'โหลดข้อมูลการเงินไม่สำเร็จ', 'Could not load billing'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function loadTickets() {
    try {
      const res = await apiRequest<{ tickets: Array<Record<string, unknown>> }>('/portal/tickets');
      setTickets(res.tickets);
    } catch (err) {
      onNotify('error', tr(lang, 'โหลดตั๋วช่วยเหลือไม่สำเร็จ', 'Could not load support tickets'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function loadSettings() {
    try {
      const res = await apiRequest<{
        user: Record<string, unknown>;
        profile: Record<string, unknown>;
        sessions: Array<Record<string, unknown>>;
        currentSessionId: string;
        loginHistory: Array<Record<string, unknown>>;
      }>('/auth/me');
      setProfileData(res);
      setEditFullName(String(res.user?.full_name || user.full_name));
      setEditCompany(String(res.profile?.company || ''));
      setEditPhone(String(res.profile?.phone || ''));
    } catch (err) {
      onNotify('error', tr(lang, 'โหลดการตั้งค่าบัญชีไม่สำเร็จ', 'Could not load account settings'), err instanceof Error ? err.message : 'Error');
    }
  }

  useEffect(() => {
    if (tab === 'dns' && selectedDnsDomainId) loadDnsForDomain(selectedDnsDomainId);
    if (tab === 'databases' && dbAcctId) loadDatabases(dbAcctId);
    if (tab === 'backups') loadBackups();
    if (tab === 'billing') loadBilling();
    if (tab === 'tickets') loadTickets();
    if (tab === 'settings') loadSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selectedDnsDomainId, dbAcctId]);

  const totalDiskUsedMb = accounts.reduce((acc, a) => acc + Number(a.disk_used_mb || 0), 0);
  const totalDiskQuotaMb = storagePool
    ? storagePool.availableClusterDiskMb + totalDiskUsedMb
    : accounts.reduce((acc, a) => acc + Number(a.quota_disk_mb || 0), 0);
  const totalBwUsedMb = accounts.reduce((acc, a) => acc + Number(a.bandwidth_used_mb || 0), 0);
  const totalBwQuotaMb = accounts.reduce((acc, a) => acc + Number(a.quota_bandwidth_mb || 0), 0);
  const activeWebsiteCount = websites.filter((website) => website.status === 'active').length;
  const visibleWebsites = websites
    .filter((website) => website.domain_name.toLowerCase().includes(siteSearch.trim().toLowerCase()))
    .slice(0, 4);
  const totalNodes = storagePool?.nodes.length ?? 0;
  const onlineNodes = storagePool?.onlineNodesCount ?? 0;

  function formatTraffic(mb: number) {
    if (mb >= 1024 * 1024) return `${(mb / (1024 * 1024)).toFixed(2)} TB`;
    if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
    return `${mb.toFixed(1)} MB`;
  }

  async function handleCreateHosting(e: FormEvent) {
    e.preventDefault();
    setCreatingHosting(true);
    try {
      const res = await apiRequest<{ account: HostingAccount }>('/portal/hosting', {
        method: 'POST',
        body: JSON.stringify({
          primaryDomain: newPrimaryDomain,
          preferredRegion,
        }),
      });
      onNotify(
        'success',
        `Provisioned ${res.account.account_code}`,
        `${res.account.primary_domain} scheduled on ${res.account.node_code}`
      );
      setNewPrimaryDomain('');
      await refreshOverview();
    } catch (err) {
      onNotify('error', 'Provisioning failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setCreatingHosting(false);
    }
  }

  async function handleHostingStatus(accountId: number, action: 'suspend' | 'activate' | 'delete') {
    try {
      await apiRequest(`/portal/hosting/${accountId}/status`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify('success', `Hosting ${action}d`);
      await refreshOverview();
    } catch (err) {
      onNotify('error', 'Action failed', err instanceof Error ? err.message : 'Error');
    }
  }

  const hasAdminRole = user.roles.some((r) => ['admin', 'super_admin', 'support'].includes(r));
  const renderNavItem = (item: (typeof NAV_ITEMS)[number]) => {
    const Icon = item.icon;
    const active = tab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          navigateDocument(`/portal/${item.id}`);
          setMobileNavOpen(false);
        }}
        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border-l-[3px] text-xs font-medium transition-all ${
          active
            ? 'border-cyan-400 bg-cyan-500/10 text-[var(--nova-text)]'
            : 'border-transparent text-[var(--nova-text-muted)] hover:bg-[var(--nova-accent-soft)] hover:text-[var(--nova-text)]'
        }`}
      >
        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-400' : 'text-[var(--nova-text-dim)]'}`} />
        <span className="flex-1 text-left">{lang === 'th' ? item.labelTh : item.labelEn}</span>
        {item.id === 'websites' && websites.length > 0 && (
          <span className="rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-300 font-semibold tabular-nums">
            {String(websites.length).padStart(2, '0')}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="nova-console nova-customer nova-dashboard min-h-screen text-[var(--nova-text)] flex">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[250px] border-r border-[var(--nova-border)] bg-[var(--nova-bg-elevated)] flex flex-col transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-[72px] px-5 border-b border-[var(--nova-border)] flex items-center justify-between">
          <button type="button" onClick={onOpenPublic} className="flex items-center gap-2.5 text-left">
            <NovaLogo dark={true} size={34} />
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-[var(--nova-text-muted)] hover:bg-[var(--nova-accent-soft)] hover:text-[var(--nova-text)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-6 nova-scrollbar" aria-label={tr(lang, 'เมนูพอร์ทัลลูกค้า', 'Customer portal navigation')}>
          <p className="px-3 pb-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--nova-text-dim)]">
            {tr(lang, 'พื้นที่ทำงาน', 'Workspace')}
          </p>
          <div className="space-y-0.5">
            {NAV_ITEMS.filter((item) => DASHBOARD_NAV_IDS.slice(0, 4).includes(item.id)).map(renderNavItem)}
          </div>
          <p className="px-3 pb-2.5 pt-6 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--nova-text-dim)]">
            {tr(lang, 'บัญชี', 'Account')}
          </p>
          <div className="space-y-0.5">
            {NAV_ITEMS.filter((item) => item.id === 'billing').map(renderNavItem)}
            <button
              type="button"
              onClick={() => setMoreNavOpen((open) => !open)}
              aria-expanded={moreNavOpen}
              className="w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-medium text-[var(--nova-text-muted)] transition-colors hover:bg-[var(--nova-accent-soft)] hover:text-[var(--nova-text)]"
            >
              <Layers className="h-4 w-4 text-[var(--nova-text-dim)]" />
              <span className="flex-1 text-left">{tr(lang, 'บริการเพิ่มเติม', 'More services')}</span>
              <ChevronRight className={`h-3.5 w-3.5 transition-transform duration-200 ${moreNavOpen ? 'rotate-90' : ''}`} />
            </button>
            {moreNavOpen && (
              <div className="ml-2 space-y-0.5 border-l border-[var(--nova-border)] pl-2">
                {NAV_ITEMS.filter((item) => !DASHBOARD_NAV_IDS.includes(item.id)).map(renderNavItem)}
              </div>
            )}
          </div>
        </nav>

        <div className="px-4 pb-4">
          <button
            type="button"
            onClick={() => {
              navigateDocument('/portal/tickets');
              setMobileNavOpen(false);
            }}
            className="w-full rounded-xl border border-[#3b4e76] bg-gradient-to-br from-[#23365e] to-[#17243e] p-4 text-left transition hover:border-indigo-400"
          >
            <span className="flex items-center gap-2 text-xs font-semibold text-white">
              <CircleHelp className="h-4 w-4 text-indigo-300" />
              {tr(lang, 'ศูนย์ช่วยเหลือ', 'Help Center')}
            </span>
            <span className="mt-2 block text-[11px] leading-relaxed text-slate-300">
              {tr(lang, 'คู่มือเริ่มต้นใช้งาน DNS, SSL และการจัดการเว็บไซต์', 'Guides for DNS, SSL, and website management')}
            </span>
          </button>
          <p className="px-2 pt-4 text-[9px] font-semibold uppercase tracking-[0.2em] text-slate-500">NOVA CONTROL / DEMO</p>
        </div>
        <div className="px-4 pb-4 border-t border-[#26344e] pt-3 space-y-2">
          {hasAdminRole && onSwitchAdmin && (
            <button
              type="button"
              onClick={onSwitchAdmin}
              className="w-full py-2 px-3 rounded-lg border border-indigo-400/40 text-indigo-300 text-xs font-semibold hover:bg-indigo-400/10 transition-colors"
            >
              {tr(lang, 'สลับไปหน้าผู้ดูแลระบบ', 'Switch to Admin Panel')}
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-[#26344e] text-xs font-medium text-slate-400 hover:text-red-400"
          >
            <LogOut className="w-3.5 h-3.5" />
            {tr(lang, 'ออกจากระบบ', 'Sign Out')}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-[76px] px-4 sm:px-7 border-b border-[#26344e] bg-[#0d1526] flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={tr(lang, 'เปิดเมนูนำทาง', 'Open navigation menu')}
              className="lg:hidden p-1.5 rounded-lg border border-[#26344e] text-slate-300 shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs text-slate-400 whitespace-nowrap truncate">
              <span className="hidden sm:inline">Workspace</span>
              <span className="hidden sm:inline mx-2">/</span>
              <span className="font-semibold text-white">
                {(() => {
                  const found = NAV_ITEMS.find((n) => n.id === tab);
                  if (tab === 'overview') return tr(lang, 'ภาพรวม', 'Overview');
                  return found ? (lang === 'th' ? found.labelTh : found.labelEn) : '';
                })()}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                navigateDocument('/portal/websites');
              }}
              className="relative hidden sm:block"
            >
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                value={siteSearch}
                onChange={(event) => setSiteSearch(event.target.value)}
                placeholder={tr(lang, 'ค้นหาเว็บไซต์...', 'Search websites...')}
                aria-label={tr(lang, 'ค้นหาเว็บไซต์', 'Search websites')}
                className="h-10 w-44 md:w-56 rounded-lg border border-[#30415f] bg-[#141f32] pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
              />
            </form>
            <div className="hidden md:flex items-center gap-1 rounded-lg border border-[#26344e] p-0.5 text-[10px]" role="group" aria-label={tr(lang, 'เลือกภาษา', 'Select language')}>
              <button type="button" onClick={() => onToggleLang('th')} className={`rounded-md px-2 py-1 ${lang === 'th' ? 'bg-[#34466d] text-white' : 'text-slate-400'}`}>ไทย</button>
              <button type="button" onClick={() => onToggleLang('en')} className={`rounded-md px-2 py-1 ${lang === 'en' ? 'bg-[#34466d] text-white' : 'text-slate-400'}`}>EN</button>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? tr(lang, 'โหมดสว่าง', 'Switch to light mode') : tr(lang, 'โหมดมืด', 'Switch to dark mode')}
              className="grid h-10 w-10 place-items-center rounded-lg border border-[#26344e] bg-[#141f32] text-slate-300"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigateDocument('/portal/settings')}
              aria-label={tr(lang, 'ตั้งค่าบัญชี', 'Account settings')}
              className="grid h-10 w-10 place-items-center rounded-lg bg-indigo-100 text-xs font-bold text-[#1b2b4d]"
            >
              {user.full_name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'NV'}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full px-4 py-6 sm:px-7 xl:px-10">
          <div className="mx-auto w-full max-w-[1432px] space-y-4">
          {loading && accounts.length === 0 ? (
            <div className="text-sm text-slate-500 py-12 text-center">
              {tr(lang, 'กำลังโหลดพื้นที่ทำงาน Control Plane...', 'Loading control plane workspace...')}
            </div>
          ) : null}

          {/* 1. OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-4 sm:space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-4 py-1">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-indigo-300">NOVA CONTROL CENTER</p>
                  <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-[30px]">
                    {tr(lang, 'ภาพรวมระบบ', 'System overview')}
                  </h1>
                  <p className="mt-1 text-xs text-slate-400 sm:text-sm">
                    {tr(lang, 'ดูเว็บไซต์และทรัพยากรทั้งหมดของคุณได้ในที่เดียว', 'Manage your websites and infrastructure from one place')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={refreshOverview}
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#34466a] bg-[#17243a] px-3 py-2 text-[11px] font-medium text-indigo-100 transition hover:bg-[#213354] disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  {tr(lang, 'รีเฟรชข้อมูล', 'Refresh data')}
                </button>
              </div>

              {!storageAvailable && (
                <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs text-amber-100">
                  {tr(
                    lang,
                    'Object Storage ยังไม่พร้อมใช้งาน ข้อมูลบัญชีและเว็บไซต์ยังดูได้ แต่ตัวเลขพื้นที่ใช้งานอาจเป็นข้อมูลล่าสุดที่บันทึกไว้ และ File Manager จะใช้งานไม่ได้จนกว่าจะตั้งค่า Storage',
                    'Object Storage is not configured. Account and website data remain available, but storage usage may be stale and File Manager actions will remain unavailable until storage is configured.'
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  {
                    label: tr(lang, 'เว็บไซต์ทั้งหมด', 'Total websites'),
                    value: String(websites.length).padStart(2, '0'),
                    note: `${activeWebsiteCount} ${tr(lang, 'เว็บไซต์ออนไลน์', 'active websites')}`,
                    icon: Globe,
                    color: 'text-indigo-300',
                  },
                  {
                    label: tr(lang, 'โหนดที่พร้อมใช้งาน', 'Available nodes'),
                    value: totalNodes ? `${String(onlineNodes).padStart(2, '0')}/${String(totalNodes).padStart(2, '0')}` : '—',
                    note: tr(lang, 'สถานะจากคลัสเตอร์ของคุณ', 'Current cluster status'),
                    icon: Server,
                    color: 'text-cyan-300',
                  },
                  {
                    label: tr(lang, 'ทราฟฟิกสะสม', 'Total traffic'),
                    value: formatTraffic(totalBwUsedMb),
                    note: `${tr(lang, 'จากโควตา', 'of')} ${formatTraffic(totalBwQuotaMb)}`,
                    icon: Network,
                    color: 'text-emerald-300',
                  },
                  {
                    label: tr(lang, 'โฮสติ้งที่ทำงาน', 'Active hosting'),
                    value: String(accounts.filter((account) => account.status === 'active').length).padStart(2, '0'),
                    note: `${sslCerts.length} ${tr(lang, 'ใบรับรอง SSL', 'SSL certificates')}`,
                    icon: Shield,
                    color: 'text-violet-300',
                  },
                ].map((metric) => {
                  const Icon = metric.icon;
                  return (
                    <div key={metric.label} className="rounded-[15px] border border-[#293852] bg-[#111a2b] p-5">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs text-slate-300">{metric.label}</p>
                        <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#26375b]">
                          <Icon className={`h-4 w-4 ${metric.color}`} />
                        </span>
                      </div>
                      <p className="mt-4 font-display text-[27px] font-bold leading-none tracking-tight text-white tabular-nums">{metric.value}</p>
                      <p className="mt-2 text-[10px] text-slate-400">
                        <span className="text-emerald-300">{metric.note.split(' ')[0]}</span>{' '}
                        {metric.note.split(' ').slice(1).join(' ')}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-4 2xl:grid-cols-12">
                <section className="min-h-[350px] rounded-[15px] border border-[#293852] bg-[#111a2b] p-5 2xl:col-span-8">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-white">{tr(lang, 'การใช้งานทรัพยากร', 'Resource usage')}</h2>
                      <p className="mt-1 text-[10px] text-slate-400">{tr(lang, 'ปริมาณแบนด์วิดท์ย้อนหลัง 7 วัน', 'Bandwidth over the last 7 days')}</p>
                    </div>
                    <div className="inline-flex rounded-lg border border-[#2b3a54] bg-[#18243a] p-1 text-[10px]">
                      <span className="rounded-md bg-[#34466d] px-2.5 py-1 text-white">{tr(lang, '7 วัน', '7 days')}</span>
                      <button type="button" onClick={() => navigateDocument('/portal/usage')} className="px-2.5 py-1 text-slate-400 hover:text-white">{tr(lang, 'ดูสถิติ', 'Details')}</button>
                    </div>
                  </div>
                  <div className="mt-6 min-h-[245px]">
                    <UsageAreaChart data={usageSeries} lang={lang} />
                  </div>
                  <div className="mt-2 flex items-center gap-5 text-[10px] text-slate-300">
                    <span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-indigo-400" />Traffic</span>
                    <span className="text-slate-500">{tr(lang, 'ข้อมูลจากการใช้งานจริง', 'Based on recorded usage')}</span>
                  </div>
                </section>

                <section className="min-h-[350px] rounded-[15px] border border-[#293852] bg-[#111a2b] p-5 2xl:col-span-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-white">{tr(lang, 'สถานะเซิร์ฟเวอร์', 'Server status')}</h2>
                      <p className="mt-1 text-[10px] text-slate-400">{tr(lang, 'โหนดที่ให้บริการเว็บไซต์ของคุณ', 'Nodes serving your websites')}</p>
                    </div>
                    <button type="button" onClick={() => navigateDocument('/portal/hosting')} className="text-[10px] text-indigo-300 hover:text-white">
                      {tr(lang, 'ดูทั้งหมด →', 'View all →')}
                    </button>
                  </div>
                  <div className="mt-5 divide-y divide-[#293852]">
                    {storagePool?.nodes.length ? storagePool.nodes.slice(0, 4).map((node) => {
                      const online = node.status.toLowerCase() === 'online';
                      return (
                        <div key={node.id} className="flex items-center gap-3 py-3.5 first:pt-1">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#22324d]">
                            <Server className="h-4 w-4 text-slate-400" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] font-semibold text-white">{node.name} · {node.node_code}</p>
                            <p className="mt-1 truncate font-mono text-[9px] text-slate-400">{node.region}</p>
                          </div>
                          <span className="text-right text-[10px]">
                            <span className={`flex items-center justify-end gap-1.5 ${online ? 'text-emerald-300' : 'text-amber-300'}`}>
                              <i className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                              {online ? tr(lang, 'ปกติ', 'Online') : node.status}
                            </span>
                            <span className="mt-1 block text-slate-400">{Math.round(node.free_disk_mb / 1024)}/{Math.round(node.total_disk_mb / 1024)} GB</span>
                          </span>
                        </div>
                      );
                    }) : (
                      <p className="py-8 text-xs text-slate-400">{tr(lang, 'ยังไม่มีข้อมูลเซิร์ฟเวอร์', 'No server telemetry available yet.')}</p>
                    )}
                  </div>
                </section>
              </div>

              <div className="grid grid-cols-1 gap-4 2xl:grid-cols-12">
                <section className="rounded-[15px] border border-[#293852] bg-[#111a2b] p-5 2xl:col-span-8">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-white">{tr(lang, 'เว็บไซต์ของคุณ', 'Your websites')}</h2>
                      <p className="mt-1 text-[10px] text-slate-400">{tr(lang, 'ติดตามและจัดการโปรเจกต์ที่โฮสต์', 'Monitor and manage your hosted projects')}</p>
                    </div>
                    <button type="button" onClick={() => navigateDocument('/portal/websites')} className="text-[10px] text-indigo-300 hover:text-white">
                      {tr(lang, 'ทั้งหมด →', 'View all →')}
                    </button>
                  </div>
                  <div className="mt-4 divide-y divide-[#293852]">
                    {visibleWebsites.length ? visibleWebsites.map((website) => (
                      <button
                        key={website.id}
                        type="button"
                        onClick={() => navigateDocument('/portal/websites')}
                        className="flex w-full items-center justify-between gap-3 py-3 text-left"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-white">{website.domain_name}</span>
                          <span className="mt-1 block text-[10px] text-slate-400">PHP {website.php_version} · {website.node_code}</span>
                        </span>
                        <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] ${website.status === 'active' ? 'bg-emerald-400/10 text-emerald-300' : 'bg-amber-400/10 text-amber-300'}`}>
                          {website.status}
                        </span>
                      </button>
                    )) : (
                      <p className="py-8 text-xs text-slate-400">
                        {siteSearch ? tr(lang, 'ไม่พบเว็บไซต์ที่ตรงกับคำค้นหา', 'No websites match your search.') : tr(lang, 'ยังไม่มีเว็บไซต์ เริ่มต้นโดยสร้างโฮสติ้งและเพิ่มเว็บไซต์ของคุณ', 'No websites yet. Create a hosting account to get started.')}
                      </p>
                    )}
                  </div>
                </section>

                <section className="rounded-[15px] border border-[#394d78] bg-gradient-to-br from-[#202f52] to-[#111a2b] p-5 2xl:col-span-4">
                  <span className="inline-flex rounded-md bg-[#344a7d] px-2 py-1 text-[9px] font-semibold text-indigo-100">
                    {tr(lang, 'แพ็กเกจปัจจุบัน', 'CURRENT PLAN')}
                  </span>
                  <h2 className="mt-4 font-display text-xl font-bold text-white">NOVA Hosting</h2>
                  <p className="mt-1 text-[10px] text-indigo-100/70">{tr(lang, 'พื้นที่โฮสติ้งและบริการในบัญชีของคุณ', 'Hosting resources and services on your account')}</p>
                  <div className="my-5 border-t border-white/10" />
                  <p className="text-xs text-slate-200">{accounts.length} {tr(lang, 'บัญชีโฮสติ้ง', 'hosting accounts')}</p>
                  <p className="mt-1 text-xs text-slate-300">{formatTraffic(totalDiskUsedMb)} {tr(lang, 'พื้นที่ใช้งาน', 'storage used')}</p>
                  <button
                    type="button"
                    onClick={() => navigateDocument('/portal/billing')}
                    className="mt-5 w-full rounded-lg border border-indigo-200/20 bg-white/10 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-white/15"
                  >
                    {tr(lang, 'ดูแพ็กเกจและบิล', 'View plan and billing')}
                  </button>
                </section>
              </div>

              {(activities.length > 0 || provisioningLogs.length > 0) && (
                <section className="rounded-[15px] border border-[#293852] bg-[#111a2b] p-5">
                  <h2 className="text-sm font-semibold text-white">{tr(lang, 'กิจกรรมล่าสุด', 'Recent activity')}</h2>
                  <div className="mt-3 grid gap-x-6 sm:grid-cols-2">
                    {activities.slice(0, 4).map((activity, index) => (
                      <div key={`activity-${index}`} className="border-t border-[#293852] py-2.5 text-[10px]">
                        <p className="text-slate-200">{String(activity.detail)}</p>
                        <p className="mt-1 font-mono text-slate-500">{String(activity.action)} · {String(activity.created_at)}</p>
                      </div>
                    ))}
                    {provisioningLogs.slice(0, 2).map((log, index) => (
                      <div key={`provision-${index}`} className="border-t border-[#293852] py-2.5 text-[10px]">
                        <p className="text-slate-200">[{String(log.account_code)}] {String(log.step_name || log.action)}</p>
                        <p className="mt-1 font-mono text-slate-500">{String(log.detail || log.job_status)}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* 2. MY HOSTING */}
          {tab === 'hosting' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateHosting}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">
                    {tr(lang, 'สร้างบัญชีโฮสติ้งใหม่ (จัดสรรพื้นที่รวมสูงสุดผ่าน Node Scheduler)', 'Provision Hosting Workspace (Unified Pooled Storage)')}
                  </h2>
                  {storagePool && (
                    <span className="text-xs font-mono text-emerald-500 tabular-nums">
                      {tr(lang, 'พื้นที่รวมพร้อมใช้', 'Available Pool')}: {Math.round(storagePool.availableClusterDiskMb / 1024)} GB / {Math.round(storagePool.totalClusterDiskMb / 1024)} GB
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'โดเมนหลัก', 'Primary Domain')}</label>
                    <input
                      type="text"
                      required
                      value={newPrimaryDomain}
                      onChange={(e) => setNewPrimaryDomain(e.target.value)}
                      placeholder="app.example.com"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'ภูมิภาคโหนดที่ต้องการ', 'Preferred Region')}</label>
                    <select
                      value={preferredRegion}
                      onChange={(e) => setPreferredRegion(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    >
                      <option value="ap-southeast-1">{tr(lang, 'ap-southeast-1 (Bangkok Primary — node-01)', 'ap-southeast-1 (Bangkok Primary — node-01)')}</option>
                    </select>
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={creatingHosting}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60"
                    >
                      <Plus className="w-4 h-4" />
                      {creatingHosting ? tr(lang, 'กำลังเปิดบัญชี...', 'Provisioning...') : tr(lang, 'สร้างบัญชีโฮสติ้ง', 'Create Hosting')}
                    </button>
                  </div>
                </div>
              </form>

              <div className="space-y-3">
                {accounts.map((acct) => (
                  <div
                    key={acct.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5 text-sm font-semibold">
                        <span className="font-mono">{acct.account_code}</span>
                        <span>·</span>
                        <span>{acct.primary_domain}</span>
                        <span>·</span>
                        <span
                          className={
                            acct.status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400 text-xs'
                              : 'text-amber-600 dark:text-amber-400 text-xs'
                          }
                        >
                          {acct.status.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 font-mono">
                        Node: {acct.node_code} ({acct.node_region}) · IP: {acct.node_ip} · Expires: {acct.expires_at.slice(0, 10)}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        Disk: {acct.disk_used_mb} MB / {(acct.quota_disk_mb / 1024).toFixed(1)} GB ({tr(lang, 'พูลรวม', 'Pooled')}) · BW: {acct.bandwidth_used_mb} MB / {(acct.quota_bandwidth_mb / 1024).toFixed(0)} GB
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                          {acct.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => handleHostingStatus(acct.id, 'suspend')}
                          className="px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-600 dark:text-amber-400 text-xs font-medium hover:bg-amber-500/10"
                        >
                          {tr(lang, 'ระงับชั่วคราว', 'Suspend')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleHostingStatus(acct.id, 'activate')}
                          className="px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-xs font-medium hover:bg-emerald-500/10"
                        >
                          {tr(lang, 'เปิดใช้งาน', 'Activate')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            title: tr(lang, 'ลบบัญชีโฮสติ้ง', 'Delete Hosting Account'),
                            message: tr(
                              lang,
                              `ต้องการลบบัญชี ${acct.account_code} (${acct.primary_domain}) และคืนทรัพยากรโหนดอย่างถาวรหรือไม่?`,
                              `Permanently delete ${acct.account_code} (${acct.primary_domain}) and release node allocation?`
                            ),
                            onConfirm: () => handleHostingStatus(acct.id, 'delete'),
                          })
                        }
                        className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-500 text-xs font-medium hover:bg-red-500/10"
                      >
                        {tr(lang, 'ลบ', 'Delete')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. MY WEBSITES */}
          {tab === 'websites' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/portal/websites', {
                      method: 'POST',
                      body: JSON.stringify({ accountId: siteAcctId, domainName: siteDomain, phpVersion: sitePhp }),
                    });
                    onNotify('success', 'Website added', siteDomain);
                    setSiteDomain('');
                    refreshOverview();
                  } catch (err) {
                    onNotify('error', 'Failed to add website', err instanceof Error ? err.message : 'Quota reached');
                  }
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] grid grid-cols-1 md:grid-cols-4 gap-3"
              >
                <select
                  value={siteAcctId}
                  onChange={(e) => setSiteAcctId(Number(e.target.value))}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.account_code} ({a.primary_domain})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={siteDomain}
                  onChange={(e) => setSiteDomain(e.target.value)}
                  placeholder="shop.example.com"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                />
                <select
                  value={sitePhp}
                  onChange={(e) => setSitePhp(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                >
                  <option value="8.2">PHP 8.2</option>
                  <option value="8.3">PHP 8.3</option>
                </select>
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700">
                  {tr(lang, 'เพิ่มเว็บไซต์', 'Add Website')}
                </button>
              </form>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4">{tr(lang, 'โดเมน', 'Domain')}</th>
                      <th className="py-3 px-4">{tr(lang, 'โฟลเดอร์หลัก', 'Document Root')}</th>
                      <th className="py-3 px-4">{tr(lang, 'โหนด / PHP', 'Node / PHP')}</th>
                      <th className="py-3 px-4 text-right">{tr(lang, 'จัดการ', 'Action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {websites.map((w) => (
                      <tr key={w.id}>
                        <td className="py-3 px-4 font-mono font-semibold">{w.domain_name}</td>
                        <td className="py-3 px-4 font-mono text-slate-500">{w.document_root}</td>
                        <td className="py-3 px-4 font-mono">
                          {w.node_code} · PHP {w.php_version}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/portal/websites/${w.id}`, { method: 'DELETE' });
                              onNotify('success', tr(lang, 'ลบเว็บไซต์แล้ว', 'Website removed'));
                              refreshOverview();
                            }}
                            className="text-red-500 hover:underline"
                          >
                            {tr(lang, 'ลบออก', 'Remove')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. DOMAINS */}
          {tab === 'domains' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/portal/domains', {
                      method: 'POST',
                      body: JSON.stringify({
                        accountId: domAcctId,
                        domainName: domName,
                        domainType: domType,
                        role: domRole,
                      }),
                    });
                    onNotify('success', 'Domain added', domName);
                    setDomName('');
                    refreshOverview();
                  } catch (err) {
                    onNotify('error', 'Domain error', err instanceof Error ? err.message : 'Error');
                  }
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] grid grid-cols-1 md:grid-cols-5 gap-3"
              >
                <select
                  value={domAcctId}
                  onChange={(e) => setDomAcctId(Number(e.target.value))}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.account_code}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={domName}
                  onChange={(e) => setDomName(e.target.value)}
                  placeholder="blog.example.com"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                />
                <select
                  value={domType}
                  onChange={(e) => setDomType(e.target.value as 'external' | 'subdomain')}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                >
                  <option value="external">{tr(lang, 'โดเมนภายนอก', 'External Domain')}</option>
                  <option value="subdomain">{tr(lang, 'ซับโดเมนภายใน', 'Internal Subdomain')}</option>
                </select>
                <select
                  value={domRole}
                  onChange={(e) => setDomRole(e.target.value as 'addon' | 'subdomain')}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                >
                  <option value="addon">{tr(lang, 'โดเมนเสริม (Addon)', 'Addon Domain')}</option>
                  <option value="subdomain">{tr(lang, 'ซับโดเมน (Subdomain)', 'Subdomain')}</option>
                </select>
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700">
                  {tr(lang, 'เพิ่มโดเมน', 'Add Domain')}
                </button>
              </form>

              <div className="space-y-3">
                {domains.map((d) => (
                  <div
                    key={d.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-4"
                  >
                    <div>
                      <p className="font-mono text-sm font-semibold">
                        {d.domain_name}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          · {d.domain_type} · {d.role} · {d.status}
                        </span>
                      </p>
                      {d.txt_host && (
                        <p className="font-mono text-[11px] text-slate-500 mt-1">
                          TXT Verify: {d.txt_host} = {d.txt_value} ({d.txt_verified ? 'Verified' : 'Pending'})
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await apiRequest<{ ok: boolean }>(`/portal/domains/${d.id}/verify`, { method: 'POST' });
                          if (res.ok) onNotify('success', tr(lang, 'ยืนยันโดเมนสำเร็จ', 'Domain verified'), d.domain_name);
                          refreshOverview();
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {tr(lang, 'ยืนยันความเป็นเจ้าของ', 'Verify Ownership')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDnsDomainId(d.id);
                          navigateDocument('/portal/dns');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                      >
                        {tr(lang, 'จัดการ DNS', 'DNS Records')}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/portal/domains/${d.id}`, { method: 'DELETE' });
                          onNotify('success', tr(lang, 'ลบโดเมนแล้ว', 'Domain removed'));
                          refreshOverview();
                        }}
                        className="p-1.5 text-red-500 hover:bg-red-500/10 rounded"
                        aria-label={`Delete ${d.domain_name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. DNS MANAGER (CLOUDFLARE API) */}
          {tab === 'dns' && (
            <div className="space-y-5">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <label className="text-xs font-medium text-slate-500">{tr(lang, 'โซนโดเมน', 'Zone')}</label>
                  <select
                    value={selectedDnsDomainId}
                    onChange={(e) => setSelectedDnsDomainId(Number(e.target.value))}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  >
                    {domains.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.domain_name}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-slate-500">
                    {tr(lang, 'โหมดซิงก์:', 'Sync Mode:')}{' '}
                    {cfConfigured
                      ? tr(lang, 'Cloudflare API v4 สด', 'Cloudflare API v4 Live')
                      : tr(lang, 'โหมด Local Zone (ตั้งค่า CF Token ในหน้า Admin)', 'Local Zone Store (Configure CF Token in Admin)')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!selectedDnsDomainId) return;
                    const res = await apiRequest<Record<string, unknown>>(
                      `/portal/dns/${selectedDnsDomainId}/propagate`
                    );
                    setPropagation(res);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {tr(lang, 'ตรวจสอบ DNS Propagation', 'Check DNS Propagation')}
                </button>
              </div>

              {propagation && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-100 dark:bg-[#0D111A] font-mono text-xs space-y-1">
                  <p className="font-semibold">Live Public DNS Propagation ({String(propagation.domain)})</p>
                  <p>A Records: {JSON.stringify(propagation.aRecords)}</p>
                  <p>NS Records: {JSON.stringify(propagation.nsRecords)}</p>
                  <p>MX Records: {JSON.stringify(propagation.mxRecords)}</p>
                  <p>Verify TXT (_nova-verify): {JSON.stringify(propagation.verifyTxtRecords || [])}</p>
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest(`/portal/dns/${selectedDnsDomainId}`, {
                      method: 'POST',
                      body: JSON.stringify({
                        type: dnsType,
                        name: dnsName,
                        content: dnsContent,
                        ttl: dnsTtl,
                        priority: dnsPriority === '' ? undefined : Number(dnsPriority),
                        proxied: dnsProxied,
                      }),
                    });
                    onNotify('success', 'DNS record created', `${dnsType} ${dnsName}`);
                    setDnsName('');
                    setDnsContent('');
                    loadDnsForDomain(selectedDnsDomainId);
                  } catch (err) {
                    onNotify('error', 'DNS validation error', err instanceof Error ? err.message : 'Invalid');
                  }
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] grid grid-cols-2 md:grid-cols-7 gap-2.5 items-end"
              >
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">{tr(lang, 'ประเภท', 'Type')}</label>
                  <select
                    value={dnsType}
                    onChange={(e) => setDnsType(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  >
                    {['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA'].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">{tr(lang, 'ชื่อระเบียน', 'Name')}</label>
                  <input
                    type="text"
                    required
                    value={dnsName}
                    onChange={(e) => setDnsName(e.target.value)}
                    placeholder="@ or sub"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] text-slate-500 mb-1">{tr(lang, 'ค่าปลายทาง / Target', 'Content / Target')}</label>
                  <input
                    type="text"
                    required
                    value={dnsContent}
                    onChange={(e) => setDnsContent(e.target.value)}
                    placeholder="103.214.112.14"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">TTL</label>
                  <input
                    type="number"
                    value={dnsTtl}
                    onChange={(e) => setDnsTtl(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">{tr(lang, 'Proxy / ลำดับ', 'Proxy / Prio')}</label>
                  {dnsType === 'MX' || dnsType === 'SRV' ? (
                    <input
                      type="number"
                      value={dnsPriority}
                      onChange={(e) => setDnsPriority(e.target.value ? Number(e.target.value) : '')}
                      placeholder="10"
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    />
                  ) : (
                    <label className="flex items-center gap-1.5 text-xs py-2">
                      <input
                        type="checkbox"
                        checked={dnsProxied}
                        onChange={(e) => setDnsProxied(e.target.checked)}
                      />
                      CF Proxy
                    </label>
                  )}
                </div>
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700">
                  {tr(lang, 'เพิ่มระเบียน', 'Add Record')}
                </button>
              </form>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4">{tr(lang, 'ประเภท', 'Type')}</th>
                      <th className="py-3 px-4">{tr(lang, 'ชื่อ', 'Name')}</th>
                      <th className="py-3 px-4">{tr(lang, 'ค่าปลายทาง', 'Content')}</th>
                      <th className="py-3 px-4">TTL</th>
                      <th className="py-3 px-4">Proxy</th>
                      <th className="py-3 px-4 text-right">{tr(lang, 'จัดการ', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                    {dnsRecords.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-4 font-semibold text-blue-600 dark:text-blue-400">{r.record_type}</td>
                        <td className="py-2.5 px-4">{r.name}</td>
                        <td className="py-2.5 px-4 break-all">{r.content}</td>
                        <td className="py-2.5 px-4 tabular-nums">{r.ttl}</td>
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/portal/dns/record/${r.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ proxied: !r.proxied }),
                              });
                              loadDnsForDomain(selectedDnsDomainId);
                            }}
                            className="text-xs underline"
                          >
                            {r.proxied ? 'Proxied' : 'DNS Only'}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-3">
                          <button
                            type="button"
                            onClick={() => setEditingDnsRecord({ ...r })}
                            className="text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {tr(lang, 'แก้ไข', 'Edit')}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/portal/dns/record/${r.id}`, { method: 'DELETE' });
                              loadDnsForDomain(selectedDnsDomainId);
                            }}
                            className="text-red-500 hover:underline"
                          >
                            {tr(lang, 'ลบ', 'Delete')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {editingDnsRecord && (
                <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiRequest(`/portal/dns/record/${editingDnsRecord.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            content: editingDnsRecord.content,
                            ttl: Number(editingDnsRecord.ttl),
                            priority: editingDnsRecord.priority,
                            proxied: Boolean(editingDnsRecord.proxied),
                          }),
                        });
                        onNotify('success', tr(lang, 'อัปเดตระเบียน DNS แล้ว', 'DNS record updated'));
                        setEditingDnsRecord(null);
                        loadDnsForDomain(selectedDnsDomainId);
                      } catch (err) {
                        onNotify('error', tr(lang, 'อัปเดต DNS ไม่สำเร็จ', 'DNS update failed'), err instanceof Error ? err.message : 'Invalid DNS record');
                      }
                    }}
                    className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4"
                  >
                    <h3 className="text-sm font-semibold">
                      {tr(lang, `แก้ไขระเบียน ${editingDnsRecord.record_type} (${editingDnsRecord.name})`, `Edit ${editingDnsRecord.record_type} Record (${editingDnsRecord.name})`)}
                    </h3>
                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-slate-500 mb-1">{tr(lang, 'ค่าปลายทาง / Target', 'Content / Target')}</label>
                        <input
                          type="text"
                          required
                          value={editingDnsRecord.content}
                          onChange={(e) => setEditingDnsRecord({ ...editingDnsRecord, content: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-slate-500 mb-1">{tr(lang, 'TTL (วินาที)', 'TTL (seconds)')}</label>
                          <input
                            type="number"
                            value={editingDnsRecord.ttl}
                            onChange={(e) => setEditingDnsRecord({ ...editingDnsRecord, ttl: Number(e.target.value) })}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-500 mb-1">Cloudflare Proxy</label>
                          <label className="flex items-center gap-2 py-2">
                            <input
                              type="checkbox"
                              checked={Boolean(editingDnsRecord.proxied)}
                              onChange={(e) => setEditingDnsRecord({ ...editingDnsRecord, proxied: e.target.checked ? 1 : 0 })}
                            />
                            Proxied (CDN/WAF)
                          </label>
                        </div>
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditingDnsRecord(null)} className="px-3 py-1.5 text-xs">
                        {tr(lang, 'ยกเลิก', 'Cancel')}
                      </button>
                      <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                        {tr(lang, 'บันทึกระเบียน', 'Save Record')}
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {/* 6. FILE MANAGER */}
          {tab === 'files' && <FileManagerPanel accounts={accounts} lang={lang} storageAvailable={storageAvailable} onNotify={onNotify} />}

          {/* 7. DATABASE MANAGER */}
          {tab === 'databases' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const res = await apiRequest<{ dbName: string }>(`/portal/databases/${dbAcctId}`, {
                      method: 'POST',
                      body: JSON.stringify({
                        suffixName: dbSuffix,
                        dbUsername,
                        dbPassword,
                      }),
                    });
                    onNotify('success', 'Database provisioned', res.dbName);
                    setDbSuffix('');
                    setDbUsername('');
                    setDbPassword('');
                    loadDatabases(dbAcctId);
                  } catch (err) {
                    onNotify('error', 'Database creation failed', err instanceof Error ? err.message : 'Error');
                  }
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold">{tr(lang, 'สร้างฐานข้อมูล MySQL ใหม่', 'Create Tenant MySQL Database')}</h2>
                  <select
                    value={dbAcctId}
                    onChange={(e) => setDbAcctId(Number(e.target.value))}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.account_code} ({a.primary_domain})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">{tr(lang, 'ชื่อฐานข้อมูล', 'DB Name')} ({dbPrefix}...)</label>
                    <input
                      type="text"
                      required
                      value={dbSuffix}
                      onChange={(e) => setDbSuffix(e.target.value)}
                      placeholder="wp_prod"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">{tr(lang, 'ชื่อผู้ใช้ฐานข้อมูล (Suffix)', 'DB User Suffix')}</label>
                    <input
                      type="text"
                      required
                      value={dbUsername}
                      onChange={(e) => setDbUsername(e.target.value)}
                      placeholder="appuser"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">{tr(lang, 'รหัสผ่าน (อย่างน้อย 8 ตัว)', 'Password (min 8 chars)')}</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={dbPassword}
                      onChange={(e) => setDbPassword(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                    />
                  </div>
                  <div className="flex items-end">
                    <button type="submit" className="w-full py-2 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700">
                      {tr(lang, 'สร้างฐานข้อมูล', 'Create Database')}
                    </button>
                  </div>
                </div>
              </form>

              <div className="space-y-3">
                {databases.map((d) => {
                  const dbUsers = (d.users as Array<{ id: number; db_username: string; privileges: string }>) || [];
                  return (
                    <div key={String(d.id)} className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <p className="font-mono text-sm font-semibold">{String(d.db_name)}</p>
                          <p className="text-xs text-slate-500 font-mono">
                            Charset: {String(d.charset)} · Size: {String(d.size_mb)} MB · {dbUsers.length} user(s)
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              const info = await apiRequest<{
                                dbName: string;
                                charset: string;
                                sizeMb: number;
                                tables: string[];
                                insertStatements: number;
                                hasDump: boolean;
                              }>(`/portal/databases/db/${d.id}/inspect`);
                              setDbInspectResult(info);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                          >
                            {tr(lang, 'ตรวจดูตาราง', 'Inspect Tables')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddDbUserTarget({ dbId: Number(d.id), dbName: String(d.db_name) })}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                          >
                            {tr(lang, '+ เพิ่มผู้ใช้', '+ Add User')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSqlImportTarget(Number(d.id))}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                          >
                            {tr(lang, 'นำเข้า SQL', 'Import SQL')}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadWithAuth(`/portal/databases/db/${d.id}/export`, `${d.db_name}.sql`)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                          >
                            {tr(lang, 'ส่งออก SQL', 'Export SQL')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({
                                title: tr(lang, 'ลบฐานข้อมูล', 'Delete Database'),
                                message: tr(
                                  lang,
                                  `ต้องการลบฐานข้อมูล ${String(d.db_name)} และไฟล์ SQL ดัมพ์ทั้งหมดหรือไม่?`,
                                  `Delete database ${String(d.db_name)} and its SQL dump?`
                                ),
                                onConfirm: async () => {
                                  await apiRequest(`/portal/databases/db/${d.id}`, { method: 'DELETE' });
                                  onNotify('success', tr(lang, 'ลบฐานข้อมูลแล้ว', 'Database deleted'));
                                  loadDatabases(dbAcctId);
                                },
                              })
                            }
                            className="px-3 py-1.5 rounded-lg text-red-500 text-xs hover:bg-red-500/10"
                          >
                            {tr(lang, 'ลบ', 'Delete')}
                          </button>
                        </div>
                      </div>

                      {dbUsers.length > 0 && (
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                          {dbUsers.map((u) => (
                            <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                              <span>
                                {u.db_username} <span className="text-slate-500">({u.privileges})</span>
                              </span>
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditDbUserTarget({
                                      id: u.id,
                                      db_username: u.db_username,
                                      privileges: u.privileges,
                                      password: '',
                                    })
                                  }
                                  className="text-blue-600 dark:text-blue-400 hover:underline"
                                >
                                  {tr(lang, 'แก้สิทธิ์ / รหัสผ่าน', 'Edit Privileges / Password')}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/portal/databases/user/${u.id}`, { method: 'DELETE' });
                                    onNotify('success', tr(lang, 'ลบผู้ใช้ฐานข้อมูลแล้ว', 'Database user removed'));
                                    loadDatabases(dbAcctId);
                                  }}
                                  className="text-red-500 hover:underline"
                                >
                                  {tr(lang, 'ลบออก', 'Remove')}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {dbInspectResult && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-2 text-xs font-mono">
                  <div className="flex items-center justify-between">
                    <h3 className="font-sans text-sm font-semibold">{tr(lang, 'ตรวจโครงสร้างฐานข้อมูล:', 'Schema Inspection:')} {dbInspectResult.dbName}</h3>
                    <button type="button" onClick={() => setDbInspectResult(null)} className="text-slate-500 hover:underline">
                      {tr(lang, 'ปิด', 'Close')}
                    </button>
                  </div>
                  <p>
                    Charset: {dbInspectResult.charset} · {tr(lang, 'ขนาด', 'Size')}: {dbInspectResult.sizeMb} MB · {tr(lang, 'มีไฟล์ Dump', 'SQL Dump Present')}:{' '}
                    {dbInspectResult.hasDump ? tr(lang, 'มี', 'Yes') : tr(lang, 'ไม่มี', 'No')} · INSERT: {dbInspectResult.insertStatements}
                  </p>
                  <p>
                    {tr(lang, 'ตารางที่พบ', 'Detected Tables')} ({dbInspectResult.tables.length}):{' '}
                    {dbInspectResult.tables.length > 0 ? dbInspectResult.tables.join(', ') : tr(lang, 'ยังไม่พบตาราง (นำเข้าสคริปต์ CREATE TABLE ก่อน)', 'None (import a CREATE TABLE script first)')}
                  </p>
                </div>
              )}

              {addDbUserTarget && (
                <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const res = await apiRequest<{ dbUsername: string }>(`/portal/databases/db/${addDbUserTarget.dbId}/users`, {
                          method: 'POST',
                          body: JSON.stringify({
                            dbUsername: extraDbUsername,
                            dbPassword: extraDbPassword,
                            privileges: extraDbPrivileges,
                          }),
                        });
                        onNotify('success', tr(lang, 'เพิ่มผู้ใช้ฐานข้อมูลแล้ว', 'Database user added'), res.dbUsername);
                        setAddDbUserTarget(null);
                        setExtraDbUsername('');
                        setExtraDbPassword('');
                        loadDatabases(dbAcctId);
                      } catch (err) {
                        onNotify('error', tr(lang, 'เพิ่มผู้ใช้ไม่สำเร็จ', 'Failed to add DB user'), err instanceof Error ? err.message : 'Error');
                      }
                    }}
                    className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4"
                  >
                    <h3 className="text-sm font-semibold">{tr(lang, 'เพิ่มผู้ใช้เข้าฐานข้อมูล', 'Add User to')} {addDbUserTarget.dbName}</h3>
                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-slate-500 mb-1">{tr(lang, 'ชื่อผู้ใช้ (ต่อท้าย)', 'Username Suffix')} ({dbPrefix}...)</label>
                        <input
                          type="text"
                          required
                          value={extraDbUsername}
                          onChange={(e) => setExtraDbUsername(e.target.value)}
                          placeholder="readonly"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-500 mb-1">{tr(lang, 'รหัสผ่าน (อย่างน้อย 8 ตัว)', 'Password (min 8 chars)')}</label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={extraDbPassword}
                          onChange={(e) => setExtraDbPassword(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-500 mb-1">{tr(lang, 'สิทธิ์ SQL', 'SQL Privileges')}</label>
                        <input
                          type="text"
                          required
                          value={extraDbPrivileges}
                          onChange={(e) => setExtraDbPrivileges(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setAddDbUserTarget(null)} className="px-3 py-1.5 text-xs">
                        {tr(lang, 'ยกเลิก', 'Cancel')}
                      </button>
                      <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                        {tr(lang, 'สร้างผู้ใช้', 'Create User')}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {editDbUserTarget && (
                <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiRequest(`/portal/databases/user/${editDbUserTarget.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            privileges: editDbUserTarget.privileges,
                            dbPassword: editDbUserTarget.password || undefined,
                          }),
                        });
                        onNotify('success', tr(lang, 'อัปเดตผู้ใช้ฐานข้อมูลแล้ว', 'Database user updated'));
                        setEditDbUserTarget(null);
                        loadDatabases(dbAcctId);
                      } catch (err) {
                        onNotify('error', tr(lang, 'อัปเดตไม่สำเร็จ', 'Update failed'), err instanceof Error ? err.message : 'Error');
                      }
                    }}
                    className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4"
                  >
                    <h3 className="text-sm font-semibold">{tr(lang, 'อัปเดตผู้ใช้:', 'Update User:')} {editDbUserTarget.db_username}</h3>
                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-slate-500 mb-1">{tr(lang, 'สิทธิ์ SQL', 'Privileges')}</label>
                        <input
                          type="text"
                          required
                          value={editDbUserTarget.privileges}
                          onChange={(e) => setEditDbUserTarget({ ...editDbUserTarget, privileges: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-500 mb-1">{tr(lang, 'เปลี่ยนรหัสผ่าน (ไม่บังคับ, อย่างน้อย 8 ตัว)', 'Rotate Password (optional, min 8 chars)')}</label>
                        <input
                          type="password"
                          minLength={8}
                          value={editDbUserTarget.password}
                          onChange={(e) => setEditDbUserTarget({ ...editDbUserTarget, password: e.target.value })}
                          placeholder={tr(lang, 'เว้นว่างหากไม่ต้องการเปลี่ยน', 'Leave blank to keep unchanged')}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditDbUserTarget(null)} className="px-3 py-1.5 text-xs">
                        {tr(lang, 'ยกเลิก', 'Cancel')}
                      </button>
                      <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                        {tr(lang, 'บันทึกการเปลี่ยนแปลง', 'Save Changes')}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {sqlImportTarget && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest(`/portal/databases/db/${sqlImportTarget}/import`, {
                        method: 'POST',
                        body: JSON.stringify({ sqlContent: sqlImportText }),
                      });
                      onNotify('success', tr(lang, 'นำเข้าและตรวจสอบ SQL สำเร็จ', 'SQL imported & validated'));
                      setSqlImportTarget(null);
                      setSqlImportText('');
                      loadDatabases(dbAcctId);
                    } catch (err) {
                      onNotify('error', tr(lang, 'ปฏิเสธการนำเข้า SQL', 'SQL import rejected'), err instanceof Error ? err.message : 'Blocked');
                    }
                  }}
                  className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3"
                >
                  <h3 className="text-sm font-semibold">{tr(lang, 'นำเข้าสคริปต์ SQL', 'Import SQL Script')}</h3>
                  <textarea
                    rows={6}
                    required
                    value={sqlImportText}
                    onChange={(e) => setSqlImportText(e.target.value)}
                    placeholder="CREATE TABLE items (id INT PRIMARY KEY, title VARCHAR(120));"
                    className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setSqlImportTarget(null)} className="px-3 py-1.5 text-xs">
                      {tr(lang, 'ยกเลิก', 'Cancel')}
                    </button>
                    <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                      {tr(lang, 'รันการนำเข้า', 'Execute Import')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* 8. SSL MANAGER */}
          {tab === 'ssl' && (
            <div className="space-y-5">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold">{tr(lang, 'ใบรับรอง Let’s Encrypt ACME SSL', 'Let’s Encrypt ACME Certificates')}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {tr(lang, 'ออกใบรับรอง ต่ออายุอัตโนมัติ เพิกถอน และบังคับใช้ HTTPS สำหรับโดเมนที่ยืนยันแล้ว', 'Issue, auto-renew, revoke, and enforce HTTPS for verified domains.')}
                  </p>
                </div>
                {domains.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={tr(lang, 'เลือกโดเมนสำหรับใบรับรอง SSL', 'Select domain for SSL certificate')}
                      value={sslDomainId || domains[0].id}
                      onChange={(e) => setSslDomainId(Number(e.target.value))}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    >
                      {domains.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.domain_name} ({d.status})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={tr(lang, 'เลือกวิธีตรวจสอบ ACME', 'Select ACME challenge type')}
                      value={sslChallengeType}
                      onChange={(e) => setSslChallengeType(e.target.value as 'HTTP-01' | 'DNS-01')}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                    >
                      <option value="HTTP-01">HTTP-01</option>
                      <option value="DNS-01">DNS-01</option>
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        const targetId = sslDomainId || domains[0].id;
                        try {
                          await apiRequest('/portal/ssl/issue', {
                            method: 'POST',
                            body: JSON.stringify({ domainId: targetId, challengeType: sslChallengeType }),
                          });
                          onNotify('success', tr(lang, 'ออกใบรับรอง SSL สำเร็จ', 'SSL certificate issued'));
                          refreshOverview();
                        } catch (err) {
                          onNotify('error', tr(lang, 'ออกใบรับรอง SSL ไม่สำเร็จ', 'SSL issue failed'), err instanceof Error ? err.message : 'Error');
                        }
                      }}
                      className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                    >
                      {tr(lang, 'ออกใบรับรอง SSL', 'Issue Certificate')}
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                {sslCerts.map((c) => {
                  const eff = String(c.effective_status || c.status);
                  const statusTone =
                    eff === 'active' ? 'text-emerald-500' : eff === 'expiring' ? 'text-amber-500' : 'text-red-500';
                  return (
                    <div
                      key={String(c.id)}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-4"
                    >
                      <div>
                        <p className="font-mono text-sm font-semibold">
                          {String(c.domain_name)} · <span className={statusTone}>{eff.toUpperCase()}</span>
                        </p>
                        <p className="text-xs text-slate-500 font-mono">
                          Provider: {String(c.provider)} ({String(c.challenge_type)}) · Expires: {String(c.expires_at).slice(0, 10)}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/portal/ssl/${c.id}/toggle-https`, { method: 'POST' });
                            refreshOverview();
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                        >
                          {tr(lang, 'บังคับ HTTPS', 'Force HTTPS')}: {Number(c.force_https) === 1 ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/portal/ssl/${c.id}/toggle-auto-renew`, { method: 'POST' });
                            refreshOverview();
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                        >
                          {tr(lang, 'ต่ออายุอัตโนมัติ', 'Auto-Renew')}: {Number(c.auto_renew ?? 1) === 1 ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/portal/ssl/${c.id}/renew`, { method: 'POST' });
                            onNotify('success', tr(lang, 'ต่ออายุใบรับรอง SSL อีก 90 วันแล้ว', 'SSL Certificate renewed for 90 days'));
                            refreshOverview();
                          }}
                          className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                        >
                          {tr(lang, 'ต่ออายุ', 'Renew')}
                        </button>
                        {eff !== 'revoked' && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({
                                title: tr(lang, 'เพิกถอนใบรับรอง SSL', 'Revoke SSL Certificate'),
                                message: tr(
                                  lang,
                                  `ต้องการเพิกถอนใบรับรอง TLS สำหรับ ${String(c.domain_name)} และปิด Force HTTPS หรือไม่?`,
                                  `Revoke active TLS certificate for ${String(c.domain_name)} and disable Force HTTPS?`
                                ),
                                onConfirm: async () => {
                                  await apiRequest(`/portal/ssl/${c.id}/revoke`, { method: 'POST' });
                                  onNotify('info', tr(lang, 'เพิกถอนใบรับรองแล้ว', 'Certificate revoked'));
                                  refreshOverview();
                                },
                              })
                            }
                            className="px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-600 dark:text-amber-400 text-xs"
                          >
                            {tr(lang, 'เพิกถอน', 'Revoke')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              title: tr(lang, 'ลบรายการใบรับรอง', 'Delete Certificate Record'),
                              message: tr(lang, `ต้องการลบรายการ SSL ของ ${String(c.domain_name)} หรือไม่?`, `Remove SSL record for ${String(c.domain_name)}?`),
                              onConfirm: async () => {
                                await apiRequest(`/portal/ssl/${c.id}`, { method: 'DELETE' });
                                onNotify('success', tr(lang, 'ลบรายการใบรับรองแล้ว', 'Certificate record removed'));
                                refreshOverview();
                              },
                            })
                          }
                          className="p-1.5 text-red-500 hover:bg-red-500/10 rounded"
                          aria-label={`Delete certificate for ${String(c.domain_name)}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 9. FTP / SFTP */}
          {tab === 'sftp' && (
            <div className="space-y-4">
              {accounts.map((a) => (
                <div key={a.id} className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-2">
                  <h3 className="font-mono text-sm font-semibold">
                    {a.account_code} · {a.primary_domain}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs font-mono pt-2">
                    <div>
                      <p className="text-slate-500">{tr(lang, 'โฮสต์ SFTP', 'SFTP Host')}</p>
                      <p className="mt-0.5">{a.ftp_host}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">{tr(lang, 'พอร์ต', 'Port')}</p>
                      <p className="mt-0.5">{a.ftp_port}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">{tr(lang, 'ชื่อผู้ใช้แบบแยกสิทธิ์', 'Isolated Username')}</p>
                      <p className="mt-0.5">{a.ftp_username}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">{tr(lang, 'โฟลเดอร์หลัก (Chroot)', 'Chroot Path')}</p>
                      <p className="mt-0.5">/home/{a.system_username}/public_html</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 10. BACKUP */}
          {tab === 'backups' && (
            <div className="space-y-6">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={backupAcctId}
                    onChange={(e) => setBackupAcctId(Number(e.target.value))}
                    aria-label={tr(lang, 'เลือกบัญชีโฮสติ้งสำหรับสำรองข้อมูล', 'Select hosting account for backup')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.account_code} ({a.primary_domain})
                      </option>
                    ))}
                  </select>
                  <select
                    value={backupType}
                    onChange={(e) => setBackupType(e.target.value as 'full' | 'website' | 'database')}
                    aria-label={tr(lang, 'ประเภทการสำรองข้อมูล', 'Backup type')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                  >
                    <option value="full">{tr(lang, 'สำรองข้อมูลทั้งบัญชี (Full)', 'Full Account Backup')}</option>
                    <option value="website">{tr(lang, 'เฉพาะไฟล์เว็บไซต์', 'Website Files Only')}</option>
                    <option value="database">{tr(lang, 'เฉพาะฐานข้อมูล SQL', 'Database Snapshot Only')}</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!backupAcctId) return;
                    const res = await apiRequest<{ filename: string }>('/portal/backups', {
                      method: 'POST',
                      body: JSON.stringify({ accountId: backupAcctId, backupType }),
                    });
                    onNotify('success', tr(lang, 'สร้างไฟล์สำรองข้อมูลสำเร็จ', 'Backup created'), res.filename);
                    loadBackups();
                  }}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  {tr(lang, 'สร้างไฟล์สำรองข้อมูล Off-Node', 'Create Off-Node Backup')}
                </button>
              </div>

              {/* Automated Backup Schedule & Retention */}
              {backupAcctId > 0 && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const res = await apiRequest<{ frequency: string; retentionDays: number }>(
                      `/portal/backups/schedule/${backupAcctId}`,
                      {
                        method: 'POST',
                        body: JSON.stringify({
                          frequency: schedFrequency,
                          retentionDays: schedRetentionDays,
                          enabled: schedEnabled,
                        }),
                      }
                    );
                    onNotify('success', tr(lang, 'บันทึกตารางสำรองอัตโนมัติแล้ว', 'Backup schedule saved'), `${res.frequency} · ${tr(lang, 'เก็บไว้', 'retain')} ${res.retentionDays} ${tr(lang, 'วัน', 'days')}`);
                    loadBackups();
                  }}
                  className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold">{tr(lang, 'ตารางสำรองอัตโนมัติ:', 'Automated Schedule:')}</span>
                    <select
                      value={schedFrequency}
                      onChange={(e) => setSchedFrequency(e.target.value as 'daily' | 'weekly' | 'monthly')}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                    >
                      <option value="daily">{tr(lang, 'รายวัน', 'Daily')}</option>
                      <option value="weekly">{tr(lang, 'รายสัปดาห์', 'Weekly')}</option>
                      <option value="monthly">{tr(lang, 'รายเดือน', 'Monthly')}</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5">
                      <span>{tr(lang, 'ระยะเวลาเก็บ (วัน):', 'Retention (days):')}</span>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={schedRetentionDays}
                        onChange={(e) => setSchedRetentionDays(Number(e.target.value))}
                        className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={schedEnabled}
                        onChange={(e) => setSchedEnabled(e.target.checked)}
                      />
                      {tr(lang, 'เปิดใช้งาน', 'Enabled')}
                    </label>
                  </div>
                  <button type="submit" className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold">
                    {tr(lang, 'บันทึกตารางเวลา', 'Save Schedule')}
                  </button>
                </form>
              )}

              {backupSchedules.length > 0 && (
                <div className="text-xs font-mono text-slate-500 flex flex-wrap gap-4">
                  {backupSchedules.map((s) => (
                    <span key={String(s.id)}>
                      [{String(s.account_code)}] {String(s.frequency)} · keep {String(s.retention_days)}d · next {String(s.next_run_at).slice(0, 10)}
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                {backups.length === 0 && (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center text-xs text-slate-500">
                    {tr(lang, 'ยังไม่มีไฟล์สำรองข้อมูลที่สร้างไว้', 'No off-node backups created yet.')}
                  </div>
                )}
                {backups.map((b) => (
                  <div
                    key={String(b.id)}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-4"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold">
                        {String(b.filename)}{' '}
                        <span className={b.status === 'failed' ? 'text-red-500' : 'text-emerald-500'}>
                          · {String(b.status || 'completed').toUpperCase()}
                        </span>
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 mt-1">
                        {tr(lang, 'ประเภท', 'Type')}: {String(b.backup_type)} · {tr(lang, 'ขนาด', 'Size')}: {String(b.size_bytes)} B · SHA-256: {String(b.checksum_sha256).slice(0, 16)}...
                      </p>
                      {b.error_log ? <p className="text-[11px] text-red-500 mt-0.5">{String(b.error_log)}</p> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => downloadWithAuth(`/portal/backups/${b.id}/download`, String(b.filename))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {tr(lang, 'ดาวน์โหลด', 'Download')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestoreTarget(b)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {tr(lang, 'กู้คืน', 'Restore')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            title: tr(lang, 'ลบไฟล์สำรองข้อมูล', 'Delete Backup Archive'),
                            message: tr(lang, `ต้องการลบไฟล์สำรอง ${String(b.filename)} อย่างถาวรหรือไม่?`, `Permanently delete backup ${String(b.filename)}?`),
                            onConfirm: async () => {
                              await apiRequest(`/portal/backups/${b.id}`, { method: 'DELETE' });
                              loadBackups();
                            },
                          })
                        }
                        className="p-1.5 text-red-500"
                        aria-label={`Delete backup ${String(b.filename)}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {restoreTarget && (
                <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
                  <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4">
                    <h3 className="text-sm font-semibold">{tr(lang, 'ตรวจสอบ Checksum และกู้คืนข้อมูล', 'Verify Checksum & Restore Backup')}</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {tr(
                        lang,
                        `การกู้คืน ${String(restoreTarget.filename)} จะตรวจสอบค่า SHA-256 และเขียนทับไฟล์เว็บไซต์พร้อมไฟล์ SQL ของบัญชี ${String(restoreTarget.account_code)}`,
                        `Restoring ${String(restoreTarget.filename)} will verify its SHA-256 checksum and overwrite tenant files and SQL dumps for ${String(restoreTarget.account_code)}.`
                      )}
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setRestoreTarget(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        {tr(lang, 'ยกเลิก', 'Cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const target = restoreTarget;
                          setRestoreTarget(null);
                          try {
                            const res = await apiRequest<{ restoredFiles: number; restoredDatabases?: number; checksumVerified?: boolean }>(
                              `/portal/backups/${target.id}/restore`,
                              { method: 'POST' }
                            );
                            onNotify(
                              'success',
                              tr(lang, 'กู้คืนข้อมูลพร้อมตรวจ Checksum สำเร็จ', 'Checksum-Verified Restore Complete'),
                              `${res.restoredFiles} file(s) & ${res.restoredDatabases ?? 0} SQL dump(s)`
                            );
                          } catch (err) {
                            onNotify('error', tr(lang, 'กู้คืนข้อมูลไม่สำเร็จ', 'Restore rejected'), err instanceof Error ? err.message : 'Checksum mismatch');
                          }
                        }}
                        className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                      >
                        {tr(lang, 'ตรวจสอบและกู้คืน', 'Verify & Restore')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 11. USAGE STATISTICS */}
          {tab === 'usage' && (
            <div className="space-y-6">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622]">
                <h2 className="text-sm font-semibold mb-4">{tr(lang, 'สถิติการใช้แบนด์วิดท์และสตอเรจ', 'Bandwidth & Storage Consumption')}</h2>
                <UsageAreaChart data={usageSeries} lang={lang} />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {accounts.map((a) => {
                  const diskPct = Math.min(100, Math.round((a.disk_used_mb / Math.max(1, a.quota_disk_mb)) * 100));
                  const bwPct = Math.min(100, Math.round((a.bandwidth_used_mb / Math.max(1, a.quota_bandwidth_mb)) * 100));
                  return (
                    <div key={a.id} className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3">
                      <p className="font-mono text-sm font-semibold">
                        {a.account_code} · {a.primary_domain}
                      </p>
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span>{tr(lang, 'ดิสก์', 'Disk')} ({a.disk_used_mb} / {a.quota_disk_mb} MB)</span>
                          <span className="font-mono">{diskPct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="h-full bg-blue-600" style={{ width: `${diskPct}%` }} />
                        </div>
                      </div>
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span>{tr(lang, 'แบนด์วิดท์', 'Bandwidth')} ({a.bandwidth_used_mb} / {a.quota_bandwidth_mb} MB)</span>
                          <span className="font-mono">{bwPct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="h-full bg-emerald-600" style={{ width: `${bwPct}%` }} />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 12. BILLING */}
          {tab === 'billing' && (
            <div className="space-y-4">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold">{tr(lang, 'ยอดเครดิตและรายการบิลรวม', 'Account Credit & Unified Billing')}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {tr(lang, 'ระบบรวมพื้นที่โฮสติ้งโดยไม่แบ่งแพ็กเกจ รายการใบแจ้งหนี้และการต่ออายุแสดงอยู่ด้านล่าง', 'Unified storage workspace without package tiers—active renewals and invoices are tracked below.')}
                  </p>
                </div>
                <div className="font-mono text-sm font-bold tabular-nums">
                  {tr(lang, 'เครดิตคงเหลือ', 'Credit Balance')}: THB {Number(user.credit_balance_thb ?? 0).toFixed(2)}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] space-y-3">
                  <h3 className="text-sm font-semibold">{tr(lang, 'บัญชีที่ต่ออายุอัตโนมัติ', 'Active Recurring Accounts')}</h3>
                  {billing.subscriptions.length === 0 ? (
                    <p className="text-xs text-slate-500">{tr(lang, 'ไม่มีรายการต่ออายุค้างอยู่', 'No recurring subscriptions recorded.')}</p>
                  ) : (
                    billing.subscriptions.map((s) => (
                      <div key={String(s.id)} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-2.5">
                        <div>
                          <p className="font-semibold">
                            {String(s.primary_domain || s.account_code)}
                          </p>
                          <p className="font-mono text-slate-500">
                            {tr(lang, 'สถานะ', 'Status')}: {String(s.status)} · {tr(lang, 'ต่ออายุ', 'Renews')}: {String(s.current_period_end).slice(0, 10)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/portal/billing/subscriptions/${s.id}/toggle-renew`, { method: 'POST' });
                              loadBilling();
                            }}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                          >
                            {tr(lang, 'ต่ออายุอัตโนมัติ', 'Auto-Renew')}: {Number(s.auto_renew) === 1 ? 'ON' : 'OFF'}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622] space-y-3">
                  <h3 className="text-sm font-semibold">{tr(lang, 'ใบแจ้งหนี้และประวัติการชำระเงิน', 'Invoices & Payment History')}</h3>
                  {billing.invoices.length === 0 ? (
                    <p className="text-xs text-slate-500">{tr(lang, 'ยังไม่มีใบแจ้งหนี้', 'No invoices yet.')}</p>
                  ) : (
                    billing.invoices.map((inv) => (
                      <div key={String(inv.id)} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-2.5 font-mono">
                        <span>{String(inv.invoice_number)}</span>
                        <span>THB {Number(inv.amount_thb).toFixed(2)}</span>
                        <span className="text-emerald-500">{String(inv.status)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 13. SUPPORT TICKETS */}
          {tab === 'tickets' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await apiRequest<{ ticketNumber: string }>('/portal/tickets', {
                    method: 'POST',
                    body: JSON.stringify({
                      subject: tktSubject,
                      category: tktCategory,
                      priority: tktPriority,
                      message: tktMessage,
                    }),
                  });
                  onNotify('success', tr(lang, `เปิดตั๋ว ${res.ticketNumber} แล้ว`, `Ticket ${res.ticketNumber} opened`));
                  setTktSubject('');
                  setTktMessage('');
                  loadTickets();
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3"
              >
                <h2 className="text-sm font-semibold">{tr(lang, 'เปิดตั๋วแจ้งปัญหา / ขอความช่วยเหลือ', 'Open Support Ticket')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={tktSubject}
                    onChange={(e) => setTktSubject(e.target.value)}
                    placeholder={tr(lang, 'หัวข้อเรื่อง', 'Subject')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                  />
                  <select
                    value={tktCategory}
                    onChange={(e) => setTktCategory(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                  >
                    <option value="Technical">{tr(lang, 'ด้านเทคนิค', 'Technical')}</option>
                    <option value="Billing">{tr(lang, 'การเงินและบิล', 'Billing')}</option>
                    <option value="DNS & SSL">DNS &amp; SSL</option>
                  </select>
                  <select
                    value={tktPriority}
                    onChange={(e) => setTktPriority(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                  >
                    <option value="normal">{tr(lang, 'ความสำคัญปกติ', 'Normal')}</option>
                    <option value="high">{tr(lang, 'ความสำคัญสูง', 'High')}</option>
                    <option value="urgent">{tr(lang, 'ด่วนที่สุด', 'Urgent')}</option>
                  </select>
                </div>
                <textarea
                  rows={3}
                  required
                  value={tktMessage}
                  onChange={(e) => setTktMessage(e.target.value)}
                  placeholder={tr(lang, 'อธิบายรายละเอียดปัญหาที่พบ...', 'Describe your issue...')}
                  className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                  {tr(lang, 'ส่งตั๋วช่วยเหลือ', 'Submit Ticket')}
                </button>
              </form>

              <div className="space-y-4">
                {tickets.map((t) => (
                  <div key={String(t.id)} className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold">
                        <span className="font-mono text-blue-600 dark:text-blue-400 mr-2">{String(t.ticket_number)}</span>
                        {String(t.subject)}
                      </p>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-slate-500">{String(t.status)}</span>
                        {t.status !== 'closed' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/portal/tickets/${t.id}/close`, { method: 'POST' });
                              loadTickets();
                            }}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                          >
                            {tr(lang, 'ปิดตั๋ว', 'Close Ticket')}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                      {((t.messages as Array<Record<string, unknown>>) || []).map((m) => (
                        <div key={String(m.id)} className="text-xs bg-slate-50 dark:bg-[#090B10] p-3 rounded-lg">
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            {String(m.sender_name)} · <span className="font-mono text-slate-500">{String(m.created_at)}</span>
                          </p>
                          <p className="mt-1 text-slate-600 dark:text-slate-300">{String(m.message)}</p>
                        </div>
                      ))}
                    </div>
                    {t.status !== 'closed' && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const msg = replyTexts[Number(t.id)] || '';
                          if (!msg.trim()) return;
                          await apiRequest(`/portal/tickets/${t.id}/reply`, {
                            method: 'POST',
                            body: JSON.stringify({ message: msg }),
                          });
                          setReplyTexts({ ...replyTexts, [Number(t.id)]: '' });
                          loadTickets();
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={replyTexts[Number(t.id)] || ''}
                          onChange={(e) => setReplyTexts({ ...replyTexts, [Number(t.id)]: e.target.value })}
                          placeholder={tr(lang, 'เขียนข้อความตอบกลับ...', 'Write reply...')}
                          className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                        />
                        <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                          {tr(lang, 'ตอบกลับ', 'Reply')}
                        </button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 14. ACCOUNT SETTINGS */}
          {tab === 'settings' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/auth/profile', {
                      method: 'POST',
                      body: JSON.stringify({
                        fullName: editFullName,
                        company: editCompany,
                        phone: editPhone,
                        currentPassword: currentPassword || undefined,
                        newPassword: newPassword || undefined,
                      }),
                    });
                    onNotify('success', tr(lang, 'อัปเดตการตั้งค่าบัญชีแล้ว', 'Account settings updated'));
                    setCurrentPassword('');
                    setNewPassword('');
                    loadSettings();
                  } catch (err) {
                    onNotify('error', tr(lang, 'อัปเดตไม่สำเร็จ', 'Update failed'), err instanceof Error ? err.message : 'Error');
                  }
                }}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-4"
              >
                <h2 className="text-sm font-semibold">{tr(lang, 'ข้อมูลโปรไฟล์และความปลอดภัยรหัสผ่าน', 'Profile & Password Security')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'ชื่อ - นามสกุล', 'Full Name')}</label>
                    <input
                      type="text"
                      value={editFullName}
                      onChange={(e) => setEditFullName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'บริษัท / องค์กร', 'Company')}</label>
                    <input
                      type="text"
                      value={editCompany}
                      onChange={(e) => setEditCompany(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{tr(lang, 'เบอร์โทรศัพท์', 'Phone')}</label>
                    <input
                      type="text"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder={tr(lang, 'รหัสผ่านปัจจุบัน (กรอกเมื่อเปลี่ยนรหัสผ่าน)', 'Current password (only if changing password)')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                  />
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={tr(lang, 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)', 'New password (min 8 chars)')}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                    {tr(lang, 'บันทึกข้อมูลโปรไฟล์', 'Save Profile Changes')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const currentlyEnabled = Number(profileData.user?.two_factor_enabled) === 1;
                      const res = await apiRequest<{ enabled: boolean; recoveryCodes?: string[] }>('/auth/2fa/toggle', {
                        method: 'POST',
                        body: JSON.stringify({ enable: !currentlyEnabled }),
                      });
                      if (res.enabled && res.recoveryCodes && res.recoveryCodes.length > 0) {
                        setRecoveryCodesModal(res.recoveryCodes);
                      }
                      onNotify(
                        'success',
                        res.enabled ? tr(lang, 'เปิดใช้งาน 2FA สำเร็จ', 'Two-Factor Auth Enabled') : tr(lang, 'ปิดใช้งาน 2FA แล้ว', 'Two-Factor Auth Disabled')
                      );
                      loadSettings();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    2FA: {Number(profileData.user?.two_factor_enabled) === 1 ? tr(lang, 'เปิดใช้งานอยู่ (คลิกเพื่อปิด)', 'Enabled (Click to Disable)') : tr(lang, 'ปิดอยู่ (คลิกเพื่อเปิด)', 'Disabled (Click to Enable)')}
                  </button>
                </div>
              </form>

              {/* Email Verification */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{tr(lang, 'การยืนยันอีเมล', 'Email Verification')}</h3>
                  <span className={Number(profileData.user?.email_verified) === 1 ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>
                    {Number(profileData.user?.email_verified) === 1 ? tr(lang, 'ยืนยันแล้ว', 'Verified') : tr(lang, 'ยังไม่ยืนยัน', 'Unverified')}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const res = await apiRequest<{ message: string }>('/auth/request-email-verification', {
                          method: 'POST',
                          body: JSON.stringify({ newEmail: verifyEmailInput || undefined }),
                        });
                        onNotify('info', tr(lang, 'ส่งโทเคนยืนยันแล้ว', 'Verification Issued'), res.message);
                      } catch (err) {
                        onNotify('error', tr(lang, 'ส่งคำขอไม่สำเร็จ', 'Request failed'), err instanceof Error ? err.message : 'Error');
                      }
                    }}
                    className="flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="email"
                      value={verifyEmailInput}
                      onChange={(e) => setVerifyEmailInput(e.target.value)}
                      placeholder={String(profileData.user?.email || user.email)}
                      className="min-w-0 flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10]"
                    />
                    <button type="submit" className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold whitespace-nowrap shrink-0">
                      {tr(lang, 'ขอรหัสยืนยัน', 'Request Verification')}
                    </button>
                  </form>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const res = await apiRequest<{ email: string }>('/auth/verify-email', {
                          method: 'POST',
                          body: JSON.stringify({ token: verifyEmailToken }),
                        });
                        onNotify('success', tr(lang, 'ยืนยันอีเมลสำเร็จ', 'Email Verified'), res.email);
                        setVerifyEmailToken('');
                        loadSettings();
                      } catch (err) {
                        onNotify('error', tr(lang, 'ยืนยันอีเมลไม่สำเร็จ', 'Verification failed'), err instanceof Error ? err.message : 'Invalid token');
                      }
                    }}
                    className="flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="text"
                      required
                      value={verifyEmailToken}
                      onChange={(e) => setVerifyEmailToken(e.target.value)}
                      placeholder={tr(lang, 'วางโทเคนยืนยันอีเมล', 'Paste verification token')}
                      className="min-w-0 flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono"
                    />
                    <button type="submit" className="px-3 py-2 rounded-lg bg-blue-600 text-white font-semibold whitespace-nowrap shrink-0">
                      {tr(lang, 'ยืนยันอีเมล', 'Verify Email')}
                    </button>
                  </form>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{tr(lang, 'เซสชันที่กำลังล็อกอิน', 'Active Sessions')}</h3>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest('/auth/sessions/revoke-all', { method: 'POST' });
                        onNotify('success', tr(lang, 'ยกเลิกเซสชันอุปกรณ์อื่นทั้งหมดแล้ว', 'All other device sessions revoked'));
                        loadSettings();
                      }}
                      className="text-xs text-red-500 hover:underline shrink-0"
                    >
                      {tr(lang, 'ออกจากอุปกรณ์อื่นทั้งหมด', 'Revoke All Others')}
                    </button>
                  </div>
                  {profileData.sessions.map((s) => (
                    <div key={String(s.id)} className="flex items-center justify-between gap-3 text-xs border-b border-slate-100 dark:border-slate-800 pb-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-mono">{String(s.ip_address)}</p>
                        <p className="text-slate-500 truncate">{String(s.user_agent)}</p>
                      </div>
                      {s.id === profileData.currentSessionId ? (
                        <span className="text-emerald-500 font-medium shrink-0">{tr(lang, 'อุปกรณ์นี้', 'Current')}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/auth/sessions/${s.id}`, { method: 'DELETE' });
                            loadSettings();
                          }}
                          className="text-red-500 hover:underline shrink-0"
                        >
                          {tr(lang, 'ยกเลิก', 'Revoke')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-2">
                  <h3 className="text-sm font-semibold">{tr(lang, 'ประวัติการเข้าสู่ระบบล่าสุด', 'Recent Login History')}</h3>
                  {profileData.loginHistory.map((h, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs font-mono border-b border-slate-100 dark:border-slate-800 pb-1.5">
                      <span>{String(h.ip_address)}</span>
                      <span className={Number(h.success) === 1 ? 'text-emerald-500' : 'text-red-500'}>
                        {String(h.reason)}
                      </span>
                      <span className="text-slate-500">{String(h.created_at).slice(0, 16)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {recoveryCodesModal && (
            <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
              <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4">
                <h3 className="text-sm font-semibold">{tr(lang, 'บันทึกรหัสกู้คืน 2FA แบบใช้ครั้งเดียว', 'Save Your Single-Use 2FA Recovery Codes')}</h3>
                <p className="text-xs text-slate-500">
                  {tr(lang, 'รหัสแต่ละชุดใช้ได้ครั้งเดียวหากไม่สามารถเข้าถึงแอปยืนยันตัวตน ระบบจะไม่แสดงรหัสเหล่านี้อีกครั้ง', 'Each code can be used once if you lose access to your authenticator. They will not be shown again.')}
                </p>
                <div className="grid grid-cols-2 gap-2 p-3 rounded-lg bg-slate-100 dark:bg-[#090B10] font-mono text-xs">
                  {recoveryCodesModal.map((code) => (
                    <span key={code} className="px-2 py-1 rounded bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 text-center">
                      {code}
                    </span>
                  ))}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setRecoveryCodesModal(null)}
                    className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                  >
                    {tr(lang, 'บันทึกรหัสเรียบร้อยแล้ว', 'I Saved These Codes')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {confirmAction && (
            <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
              <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4">
                <h3 className="text-sm font-semibold text-red-500">{confirmAction.title}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">{confirmAction.message}</p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    {tr(lang, 'ยกเลิก', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const act = confirmAction.onConfirm;
                      setConfirmAction(null);
                      try {
                        await act();
                      } catch (err) {
                        onNotify('error', tr(lang, 'ดำเนินการไม่สำเร็จ', 'Action failed'), err instanceof Error ? err.message : 'Error');
                      }
                    }}
                    className="px-4 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                  >
                    {tr(lang, 'ยืนยัน', 'Confirm')}
                  </button>
                </div>
              </div>
            </div>
          )}
          </div>
        </main>
      </div>
    </div>
  );
}
