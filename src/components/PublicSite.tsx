import { useState, type FormEvent } from 'react';
import {
  Search,
  ChevronDown,
  Sun,
  Moon,
  ArrowRight,
  Download,
  ShieldCheck,
  Server,
  Globe,
  Languages,
  Zap,
  HardDrive,
  Cpu,
  Lock,
  Layers,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import type { StoragePoolSummary, User } from '../types';
import { apiRequest } from '../api/client';
import { type Locale, t, translateDomainReason } from '../i18n/translations';
import { NovaLogo } from './NovaLogo';

interface DomainResult {
  domain: string;
  available: boolean;
  reason: string;
  priceThb: number;
}

const DOCS = [
  { th: 'ชี้โดเมนมายัง NOVA', en: 'Point your domain to NOVA' },
  { th: 'ออก SSL ฟรี', en: 'Get a free SSL certificate' },
  { th: 'ย้ายเว็บจาก XAMPP', en: 'Migrate from XAMPP' },
  { th: 'จัดการพื้นที่โฮสติ้ง', en: 'Manage your hosting storage' },
];

const FAQS = [
  {
    qTh: 'พื้นที่จัดเก็บใช้งานอย่างไร?',
    qEn: 'How does shared hosting storage work?',
    aTh: 'ระบบจัดสรรพื้นที่ตามแพ็กเกจและทรัพยากรที่พร้อมใช้งาน โดยดูปริมาณล่าสุดได้ในแดชบอร์ด',
    aEn: 'Storage is allocated according to each plan and available infrastructure; current usage is shown in the dashboard.',
  },
  {
    qTh: 'ระบบเลือกโหนดอย่างไร?',
    qEn: 'How is a node chosen?',
    aTh: 'ระบบเลือกโหนดที่พร้อมที่สุดและจองทรัพยากรให้อัตโนมัติ',
    aEn: 'The scheduler picks the healthiest node and reserves resources automatically.',
  },
  {
    qTh: 'Cloudflare Token ปลอดภัยไหม?',
    qEn: 'Is my Cloudflare token safe?',
    aTh: 'เข้ารหัสฝั่งเซิร์ฟเวอร์ และไม่ถูกส่งมายังเบราว์เซอร์',
    aEn: 'It is encrypted server-side and never sent to the browser.',
  },
  {
    qTh: 'ติดตั้งเองบน XAMPP หรือ VPS ได้ไหม?',
    qEn: 'Can I self-host on XAMPP or a VPS?',
    aTh: 'ได้ ดาวน์โหลดชุดติดตั้งได้จากหน้านี้',
    aEn: 'Yes, download the bundle from this page.',
  },
];

const FEATURES = [
  {
    icon: Zap,
    th: 'เปิดใช้งานทันที',
    en: 'Instant Provisioning',
    dth: 'ระบบช่วยเลือกโหนดและจัดเตรียมพื้นที่เว็บไซต์ พร้อมเครื่องมือจัดการไฟล์และฐานข้อมูล',
    den: 'Automatic node selection with website storage, file management, and database tools.',
  },
  {
    icon: HardDrive,
    th: 'พื้นที่จัดเก็บ NVMe แบบรวม',
    en: 'Unified NVMe Storage',
    dth: 'พื้นที่เก็บข้อมูลรวมบนคลัสเตอร์ ไม่มีแพ็กเกจย่อยให้ปวดหัว',
    den: 'Shared cluster storage pool. No confusing tiers.',
  },
  {
    icon: Globe,
    th: 'Cloudflare DNS',
    en: 'Cloudflare DNS',
    dth: 'ซิงก์ Record อัตโนมัติ พร้อม SSL ฟรี',
    den: 'Automatic DNS record synchronization and SSL management.',
  },
  {
    icon: ShieldCheck,
    th: 'แยกบัญชีปลอดภัย',
    en: 'Isolated Accounts',
    dth: 'ทุกบัญชีแยกขาด พร้อม Rollback อัตโนมัติ',
    den: 'Full isolation with automatic rollback protection.',
  },
  {
    icon: Layers,
    th: 'Multi-Node Ready',
    en: 'Multi-Node Ready',
    dth: 'ขยายโหนดได้ง่าย ระบบจัดสรรทรัพยากรอัตโนมัติ',
    den: 'Scale nodes easily with automatic resource scheduling.',
  },
  {
    icon: Lock,
    th: 'เข้ารหัส Token',
    en: 'Encrypted Tokens',
    dth: 'Cloudflare token เข้ารหัสฝั่งเซิร์ฟเวอร์ ไม่เคยส่งไปเบราว์เซอร์',
    den: 'Cloudflare tokens encrypted server-side, never exposed to browser.',
  },
];

export function PublicSite({
  storagePool,
  user,
  isDark,
  lang,
  onToggleTheme,
  onToggleLang,
  onOpenAuth,
  onLaunchHosting,
  onOpenPortal,
  onNotify,
}: {
  storagePool: StoragePoolSummary | null;
  user: User | null;
  isDark: boolean;
  lang: Locale;
  onToggleTheme: () => void;
  onToggleLang: (next?: Locale) => void;
  onOpenAuth: (mode: 'login' | 'register' | 'admin') => void;
  onLaunchHosting: () => void;
  onOpenPortal: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [domainQuery, setDomainQuery] = useState('');
  const [domainResults, setDomainResults] = useState<DomainResult[] | null>(null);
  const [searchingDomain, setSearchingDomain] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);

  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [sendingContact, setSendingContact] = useState(false);

  async function handleDomainSearch(e: FormEvent) {
    e.preventDefault();
    if (!domainQuery.trim()) return;
    setSearchingDomain(true);
    try {
      const res = await apiRequest<{ results: DomainResult[] }>(
        `/domains/search?q=${encodeURIComponent(domainQuery.trim())}`
      );
      setDomainResults(res.results);
    } catch (err) {
      onNotify(
        'error',
        t(lang, 'ตรวจสอบโดเมนไม่สำเร็จ', 'Domain check failed'),
        err instanceof Error ? err.message : t(lang, 'ไม่สามารถคิวรี DNS ได้', 'Unable to query DNS')
      );
    } finally {
      setSearchingDomain(false);
    }
  }

  async function handleContactSubmit(e: FormEvent) {
    e.preventDefault();
    setSendingContact(true);
    try {
      const res = await apiRequest<{ message: string }>('/contact', {
        method: 'POST',
        body: JSON.stringify({
          name: contactName,
          email: contactEmail,
          subject: 'Platform Inquiry',
          message: contactMessage,
        }),
      });
      onNotify('success', t(lang, 'ส่งข้อความถึงทีมวิศวกรแล้ว', 'Message received'), res.message);
      setContactName('');
      setContactEmail('');
      setContactMessage('');
    } catch (err) {
      onNotify(
        'error',
        t(lang, 'ส่งข้อความไม่สำเร็จ', 'Submission failed'),
        err instanceof Error ? err.message : t(lang, 'ข้อมูลไม่ถูกต้อง', 'Invalid input')
      );
    } finally {
      setSendingContact(false);
    }
  }

  const stats = [
    {
      v: storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB` : '—',
      l: t(lang, 'พื้นที่ NVMe ว่าง', 'Free NVMe'),
      icon: HardDrive,
    },
    {
      v: storagePool ? `${Math.round(storagePool.totalClusterRamMb / 1024)} GB` : '—',
      l: 'RAM',
      icon: Cpu,
    },
    {
      v: storagePool ? `${storagePool.onlineNodesCount}` : '—',
      l: t(lang, 'โหนดออนไลน์', 'Nodes Online'),
      icon: Server,
    },
    {
      v: '8.2 / 8.3',
      l: t(lang, 'เวอร์ชัน PHP', 'PHP Versions'),
      icon: Sparkles,
    },
  ];

  return (
    <div className="nova-console nova-home min-h-screen">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 h-[72px] flex items-center justify-between gap-4">
          <a href="#top" className="flex items-center shrink-0">
            <NovaLogo dark={isDark} />
          </a>

          <nav className="hidden lg:flex items-center gap-8 text-[13px] font-medium text-[var(--nova-text-muted)]">
            <a href="#features" className="hover:text-[var(--nova-text)] transition-colors">
              {t(lang, 'ฟีเจอร์', 'Features')}
            </a>
            <a href="#domains" className="hover:text-[var(--nova-text)] transition-colors">
              {t(lang, 'โดเมน', 'Domains')}
            </a>
            <a href="#infrastructure" className="hover:text-[var(--nova-text)] transition-colors">
              {t(lang, 'โครงสร้าง', 'Infrastructure')}
            </a>
            <a href="#docs" className="hover:text-[var(--nova-text)] transition-colors">
              {t(lang, 'คู่มือ', 'Docs')}
            </a>
            <a href="#support" className="hover:text-[var(--nova-text)] transition-colors">
              {t(lang, 'ติดต่อ', 'Contact')}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? t(lang, 'สลับเป็นโหมดสว่าง', 'Switch to light theme') : t(lang, 'สลับเป็นโหมดมืด', 'Switch to dark theme')}
              className="p-2 rounded-lg border border-[var(--nova-border)] text-[var(--nova-text-muted)] hover:text-[var(--nova-text)] hover:border-[var(--nova-border-hover)] transition-all"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div
              className="inline-flex items-center p-0.5 rounded-lg border border-[var(--nova-border)] bg-[var(--nova-surface)] text-xs"
              role="group"
              aria-label={t(lang, 'เลือกภาษา', 'Select language')}
            >
              <Languages className="w-3.5 h-3.5 text-[var(--nova-text-dim)] mx-1.5 shrink-0" />
              {(['th', 'en'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => onToggleLang(l)}
                  className={`px-2.5 py-1.5 rounded-md font-medium transition-all ${
                    lang === l
                      ? 'bg-cyan-500/20 text-cyan-400 shadow-sm'
                      : 'text-[var(--nova-text-muted)] hover:text-[var(--nova-text)]'
                  }`}
                >
                  {l === 'th' ? 'ไทย' : 'EN'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={user ? onOpenPortal : () => onOpenAuth('login')}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors whitespace-nowrap shadow-lg shadow-cyan-500/20"
            >
              {user ? t(lang, 'เปิดพอร์ทัล', 'Open Portal') : t(lang, 'เข้าสู่ระบบ', 'Sign in')}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* ===== HERO ===== */}
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 nova-mesh opacity-50 pointer-events-none" />
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[900px] h-[420px] bg-cyan-500/10 blur-[130px] rounded-full pointer-events-none" />
          <div className="absolute top-24 right-0 w-[420px] h-[320px] bg-violet-500/8 blur-[110px] rounded-full pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-[300px] h-[200px] bg-sky-500/5 blur-[90px] rounded-full pointer-events-none" />

          <div className="relative max-w-7xl mx-auto px-5 sm:px-6 pt-16 pb-14 lg:pt-28 lg:pb-20">
            <div className="text-center max-w-3xl mx-auto">
              {/* Live status badge */}
              <div className="mb-7 inline-flex items-center gap-2.5 rounded-full border border-cyan-500/25 bg-cyan-500/[0.08] px-4 py-1.5 text-[11px] font-semibold tracking-wide text-cyan-400 backdrop-blur-sm">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-55" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-400" />
                </span>
                {storagePool && storagePool.onlineNodesCount > 0
                  ? t(
                      lang,
                      `${storagePool.onlineNodesCount} โหนดออนไลน์ · NVMe พร้อมใช้`,
                      `${storagePool.onlineNodesCount} ${storagePool.onlineNodesCount === 1 ? 'node' : 'nodes'} online · NVMe ready`
                    )
                  : t(lang, 'Cloudflare DNS · NVMe Cluster', 'Cloudflare DNS · NVMe Cluster')}
              </div>

              <h1
                className="font-display font-extrabold tracking-tight leading-[1.08] text-[var(--nova-text)]"
                style={{ fontSize: 'clamp(2.5rem, 5.8vw, 4.4rem)', textWrap: 'balance' }}
              >
                {t(lang, 'โฮสติ้งระดับ Enterprise', 'Enterprise-grade')}
                <br />
                <span className="nova-gradient-text">
                  {t(lang, 'NVMe Hosting', 'NVMe Hosting')}
                </span>
              </h1>

              <p className="mt-6 text-base sm:text-lg text-[var(--nova-text-muted)] max-w-xl mx-auto leading-relaxed">
                {t(
                  lang,
                  'เริ่มต้นจัดการเว็บไซต์ด้วย File Manager, เครื่องมือฐานข้อมูล, การจัดการ SSL และระบบจัดสรรโหนดอัตโนมัติ',
                  'Manage websites with File Manager, database tools, SSL management, and automatic node scheduling.'
                )}
              </p>

              <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onLaunchHosting}
                  className="group inline-flex items-center gap-2 px-8 py-3.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 hover:bg-cyan-400 hover:shadow-cyan-400/30 transition-all active:scale-[0.98]"
                >
                  {t(lang, 'เริ่มใช้งานเลย', 'Get started free')}
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                </button>
                <a
                  href="#features"
                  className="px-7 py-3.5 rounded-xl border border-[var(--nova-border)] text-sm font-medium text-[var(--nova-text)] hover:bg-[var(--nova-surface)] hover:border-[var(--nova-border-hover)] transition-all"
                >
                  {t(lang, 'ดูฟีเจอร์', 'Explore features')}
                </a>
              </div>
            </div>

            {/* Stats */}
            <div id="storage-pool" className="mt-16 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {stats.map((s) => (
                <div
                  key={s.l}
                  className="nova-stat group"
                >
                  <div className="relative">
                    <s.icon className="w-4 h-4 text-cyan-400 mb-3" />
                    <p className="font-mono text-2xl sm:text-3xl font-bold text-[var(--nova-text)] tabular-nums tracking-tight">
                      {s.v}
                    </p>
                    <p className="text-xs text-[var(--nova-text-muted)] mt-1.5 font-medium">{s.l}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===== FEATURES ===== */}
        <section id="features" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="text-center max-w-2xl mx-auto mb-12">
              <h2 className="font-display text-3xl lg:text-4xl font-bold text-[var(--nova-text)]">
                {t(lang, 'สร้างมาเพื่อนักพัฒนา', 'Built for developers')}
              </h2>
              <p className="mt-3 text-[var(--nova-text-muted)]">
                {t(
                  lang,
                  'ทุกอย่างที่คุณต้องการเพื่อรันเว็บไซต์อย่างมั่นใจ บนโครงสร้าง Multi-Node',
                  'Everything you need to run sites with confidence on a multi-node architecture.'
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {FEATURES.map(({ icon: Icon, th, en, dth, den }) => (
                <div
                  key={en}
                  className="group rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 hover:border-cyan-500/30 hover:shadow-lg hover:shadow-cyan-500/5 transition-all"
                >
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center mb-4 group-hover:bg-cyan-500/15 transition-colors">
                    <Icon className="w-5 h-5 text-cyan-400" />
                  </div>
                  <h3 className="text-base font-semibold text-[var(--nova-text)] mb-1.5">
                    {t(lang, th, en)}
                  </h3>
                  <p className="text-sm text-[var(--nova-text-muted)] leading-relaxed">
                    {t(lang, dth, den)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===== DOMAIN SEARCH ===== */}
        <section id="domains" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl lg:text-4xl font-bold text-[var(--nova-text)]">
                {t(lang, 'ค้นหาโดเมน', 'Find your domain')}
              </h2>
              <p className="mt-3 text-[var(--nova-text-muted)]">
                {t(lang, 'ตรวจสอบความว่างและเชื่อมต่อโดเมนเข้ากับ NOVA ได้ทันที', 'Check availability and connect your domain to NOVA instantly.')}
              </p>
            </div>

            <form onSubmit={handleDomainSearch} className="mt-8 flex flex-col sm:flex-row gap-3 max-w-2xl">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--nova-text-dim)] absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={domainQuery}
                  onChange={(e) => setDomainQuery(e.target.value)}
                  placeholder={t(lang, 'เช่น myproject.com', 'e.g. myproject.com')}
                  aria-label={t(lang, 'ช่องค้นหาโดเมน', 'Domain search input')}
                  className="w-full pl-11 pr-4 py-3.5 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-surface)] text-sm text-[var(--nova-text)] focus:outline-none focus:ring-2 focus:ring-cyan-500/40 focus:border-cyan-500/50"
                />
              </div>
              <button
                type="submit"
                disabled={searchingDomain}
                className="px-7 py-3.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold hover:bg-cyan-400 disabled:opacity-60 transition-colors whitespace-nowrap shadow-lg shadow-cyan-500/20"
              >
                {searchingDomain ? t(lang, 'กำลังตรวจสอบ...', 'Checking...') : t(lang, 'ค้นหา', 'Search')}
              </button>
            </form>

            {domainResults && (
              <div className="mt-6 max-w-2xl rounded-2xl border border-[var(--nova-border)] overflow-hidden bg-[var(--nova-surface)]">
                <div className="divide-y divide-[var(--nova-border)]">
                  {domainResults.map((r) => (
                    <div key={r.domain} className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="font-mono text-sm font-semibold text-[var(--nova-text)]">{r.domain}</p>
                        <p className="text-xs text-[var(--nova-text-muted)] mt-0.5">
                          {translateDomainReason(r.reason, r.available, lang)}
                        </p>
                      </div>
                      <div className="flex items-center gap-4">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            r.available ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {r.available ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {t(lang, 'ว่าง', 'Available')}
                            </>
                          ) : (
                            t(lang, 'ไม่ว่าง', 'Taken')
                          )}
                        </span>
                        {r.priceThb > 0 && (
                          <span className="font-mono text-xs text-[var(--nova-text-muted)] tabular-nums">
                            {t(lang, `${r.priceThb} บาท/ปี`, `THB ${r.priceThb}/yr`)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenAuth('register')}
                          className="px-3.5 py-1.5 rounded-lg border border-[var(--nova-border)] text-xs font-xs font-medium text-[var(--nova-text)] hover:bg-[var(--nova-surface-2)] hover:border-cyan-500/30 transition-all whitespace-nowrap"
                        >
                          {t(lang, 'เชื่อมต่อ', 'Connect')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ===== INFRASTRUCTURE ===== */}
        <section id="infrastructure" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
              <div>
                <h2 className="font-display text-3xl lg:text-4xl font-bold text-[var(--nova-text)]">
                  {t(lang, 'โครงสร้างพื้นฐานที่คิดมาแล้ว', 'Infrastructure that just works')}
                </h2>
                <p className="mt-4 text-[var(--nova-text-muted)] leading-relaxed">
                  {t(
                    lang,
                    'ระบบเลือกโหนดที่สุขภาพดีที่สุด จองทรัพยากร และสร้างเว็บให้อัตโนมัติ คุณแค่โฟกัสกับโค้ด',
                    'We pick the healthiest node, reserve resources, and provision your site automatically. You just focus on code.'
                  )}
                </p>

                <div className="mt-8 space-y-4">
                  {[
                    {
                      Icon: Server,
                      th: 'จัดสรรอัตโนมัติ',
                      en: 'Auto provisioning',
                      dth: 'ระบบเลือกโหนดและสร้างเว็บให้เอง',
                      den: 'We pick the node and set up your site.',
                    },
                    {
                      Icon: Globe,
                      th: 'Cloudflare DNS',
                      en: 'Cloudflare DNS',
                      dth: 'ซิงก์ Record อัตโนมัติ',
                      den: 'Records sync automatically.',
                    },
                    {
                      Icon: ShieldCheck,
                      th: 'แยกบัญชีปลอดภัย',
                      en: 'Isolated accounts',
                      dth: 'ทุกบัญชีแยกขาด พร้อม Rollback อัตโนมัติ',
                      den: 'Every account is isolated, with auto rollback.',
                    },
                  ].map(({ Icon, th, en, dth, den }) => (
                    <div key={en} className="flex gap-4">
                      <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5 text-cyan-400" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-[var(--nova-text)]">{t(lang, th, en)}</h3>
                        <p className="text-sm text-[var(--nova-text-muted)] mt-0.5">{t(lang, dth, den)}</p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-8">
                  <a
                    href="/api/public/php-bundle"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[var(--nova-border)] text-sm font-semibold text-[var(--nova-text)] hover:bg-[var(--nova-surface)] hover:border-cyan-500/30 transition-all"
                  >
                    <Download className="w-4 h-4" />
                    {t(lang, 'ดาวน์โหลดชุดติดตั้ง (.zip)', 'Download install bundle (.zip)')}
                  </a>
                </div>
              </div>

              {/* Visual card */}
              <div className="relative">
                <div className="absolute -inset-4 bg-gradient-to-br from-cyan-500/10 to-violet-500/10 rounded-3xl blur-2xl" />
                <div className="relative rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 sm:p-8">
                  <div className="flex items-center gap-3 mb-6">
                    <div className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-xs font-mono text-[var(--nova-text-muted)] uppercase tracking-wider">
                      Cluster Status
                    </span>
                  </div>
                  <div className="space-y-3">
                    {[
                      { label: 'NVMe Pool', value: storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB free` : '—' },
                      { label: 'Nodes', value: storagePool ? `${storagePool.onlineNodesCount} online` : '—' },
                      { label: 'Scheduler', value: '—' },
                      { label: 'PHP Runtime', value: '8.2 / 8.3' },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between py-2.5 px-3 rounded-lg bg-[var(--nova-bg)] border border-[var(--nova-border)]"
                      >
                        <span className="text-xs text-[var(--nova-text-muted)]">{row.label}</span>
                        <span className="text-xs font-mono font-medium text-cyan-400">{row.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===== DOCS + FAQ ===== */}
        <section id="docs" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16">
            <div className="lg:col-span-5">
              <h2 className="font-display text-2xl lg:text-3xl font-bold text-[var(--nova-text)]">
                {t(lang, 'คู่มือเริ่มต้น', 'Getting started')}
              </h2>
              <p className="mt-2 text-sm text-[var(--nova-text-muted)]">
                {t(lang, 'ขั้นตอนพื้นฐานเพื่อเริ่มใช้งาน NOVA', 'Essential steps to get up and running on NOVA.')}
              </p>
              <ul className="mt-6 space-y-2">
                {DOCS.map((d, i) => (
                  <li
                    key={d.en}
                    className="flex items-center gap-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-surface)] px-4 py-3.5 text-sm font-medium text-[var(--nova-text)] hover:border-cyan-500/30 transition-colors"
                  >
                    <span className="w-6 h-6 rounded-md bg-cyan-500/10 text-cyan-400 text-xs font-bold flex items-center justify-center shrink-0">
                      {i + 1}
                    </span>
                    {t(lang, d.th, d.en)}
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-7">
              <h2 className="font-display text-2xl lg:text-3xl font-bold text-[var(--nova-text)]">FAQ</h2>
              <div className="mt-6 divide-y divide-[var(--nova-border)] border border-[var(--nova-border)] rounded-2xl bg-[var(--nova-surface)] overflow-hidden">
                {FAQS.map((item, idx) => (
                  <div key={item.qEn}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                      aria-expanded={openFaq === idx}
                      className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-[var(--nova-text)] hover:bg-[var(--nova-surface-2)] transition-colors"
                    >
                      <span>{lang === 'th' ? item.qTh : item.qEn}</span>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 text-[var(--nova-text-muted)] transition-transform duration-200 ${
                          openFaq === idx ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {openFaq === idx && (
                      <p className="px-5 pb-4 text-sm text-[var(--nova-text-muted)] leading-relaxed">
                        {lang === 'th' ? item.aTh : item.aEn}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ===== CONTACT ===== */}
        <section id="support" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              <div className="lg:col-span-5">
                <h2 className="font-display text-2xl lg:text-3xl font-bold text-[var(--nova-text)]">
                  {t(lang, 'ติดต่อเรา', 'Get in touch')}
                </h2>
                <p className="mt-3 text-[var(--nova-text-muted)] leading-relaxed">
                  {t(lang, 'โฮสติ้งสำหรับนักพัฒนาและเอเจนซี่ มีคำถามหรือต้องการความช่วยเหลือ? บอกเราได้เลย', 'Hosting for developers and agencies. Questions or need help? Drop us a line.')}
                </p>
                <p className="mt-4 font-mono text-sm text-cyan-400">noc@novahost.cloud</p>
              </div>

              <form
                onSubmit={handleContactSubmit}
                className="lg:col-span-7 rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 sm:p-8 space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder={t(lang, 'ชื่อ', 'Name')}
                    aria-label={t(lang, 'ชื่อ', 'Name')}
                    className="w-full px-4 py-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-bg)] text-sm"
                  />
                  <input
                    type="email"
                    required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder={t(lang, 'อีเมล', 'Email')}
                    aria-label={t(lang, 'อีเมล', 'Email')}
                    className="w-full px-4 py-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-bg)] text-sm"
                  />
                </div>
                <textarea
                  rows={4}
                  required
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  placeholder={t(lang, 'ข้อความ', 'Message')}
                  aria-label={t(lang, 'ข้อความ', 'Message')}
                  className="w-full px-4 py-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-bg)] text-sm resize-none"
                />
                <button
                  type="submit"
                  disabled={sendingContact}
                  className="px-6 py-3 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold hover:bg-cyan-400 disabled:opacity-60 transition-colors shadow-lg shadow-cyan-500/20"
                >
                  {sendingContact ? t(lang, 'กำลังส่ง...', 'Sending...') : t(lang, 'ส่งข้อความ', 'Send message')}
                </button>
              </form>
            </div>
          </div>
        </section>

        {/* ===== FINAL CTA ===== */}
        <section className="border-t border-[var(--nova-border)] py-16">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="relative overflow-hidden rounded-3xl border border-cyan-500/20 bg-gradient-to-br from-cyan-500/10 via-[var(--nova-surface)] to-violet-500/10 px-8 py-14 sm:px-12 text-center">
              <div className="absolute inset-0 nova-mesh opacity-40 pointer-events-none" />
              <div className="relative">
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[var(--nova-text)]">
                  {t(lang, 'พร้อมเปิดเว็บแล้วหรือยัง?', 'Ready to launch?')}
                </h2>
                <p className="mt-3 text-[var(--nova-text-muted)] max-w-md mx-auto">
                  {t(lang, 'สมัครสมาชิกและรับพื้นที่โฮสติ้งรวมได้ในไม่กี่นาที', 'Sign up and get unified hosting space in minutes.')}
                </p>
                <button
                  type="button"
                  onClick={onLaunchHosting}
                  className="mt-7 inline-flex items-center gap-2 px-8 py-3.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 hover:bg-cyan-400 transition-all"
                >
                  {t(lang, 'เริ่มใช้งานเลย', 'Get started free')}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--nova-border)] bg-[var(--nova-bg-elevated)]">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-12">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-10 mb-10">
            <div className="md:col-span-1">
              <NovaLogo size={32} dark={isDark} />
              <p className="mt-4 text-sm text-[var(--nova-text-muted)] leading-relaxed max-w-xs">
                {t(
                  lang,
                  'แพลตฟอร์มโฮสติ้งพร้อมระบบจัดการหลายโหนด Cloudflare DNS และ Control Panel',
                  'Hosting platform with multi-node management, Cloudflare DNS, and a unified control panel.'
                )}
              </p>
            </div>
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--nova-text-dim)] mb-4">
                {t(lang, 'ผลิตภัณฑ์', 'Product')}
              </h4>
              <ul className="space-y-2.5 text-sm text-[var(--nova-text-muted)]">
                <li><a href="#features" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'ฟีเจอร์', 'Features')}</a></li>
                <li><a href="#infrastructure" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'โครงสร้าง', 'Infrastructure')}</a></li>
                <li><a href="#domains" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'โดเมน', 'Domains')}</a></li>
                <li><a href="#docs" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'คู่มือ', 'Docs')}</a></li>
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--nova-text-dim)] mb-4">
                {t(lang, 'บริษัท', 'Company')}
              </h4>
              <ul className="space-y-2.5 text-sm text-[var(--nova-text-muted)]">
                <li><a href="#support" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'ติดต่อ', 'Contact')}</a></li>
                <li>
                  <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-[var(--nova-text)] transition-colors">
                    {t(lang, 'ข้อกำหนด', 'Terms')}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-[var(--nova-text)] transition-colors">
                    {t(lang, 'ความเป็นส่วนตัว', 'Privacy')}
                  </button>
                </li>
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--nova-text-dim)] mb-4">
                {t(lang, 'บัญชี', 'Account')}
              </h4>
              <ul className="space-y-2.5 text-sm text-[var(--nova-text-muted)]">
                <li>
                  <button type="button" onClick={() => onOpenAuth('login')} className="hover:text-[var(--nova-text)] transition-colors">
                    {t(lang, 'เข้าสู่ระบบ', 'Sign in')}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onOpenAuth('register')} className="hover:text-[var(--nova-text)] transition-colors">
                    {t(lang, 'สมัครสมาชิก', 'Register')}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onOpenAuth('admin')} className="hover:text-[var(--nova-text)] transition-colors">
                    {t(lang, 'ผู้ดูแลระบบ', 'Admin')}
                  </button>
                </li>
              </ul>
            </div>
          </div>
          <div className="pt-6 border-t border-[var(--nova-border)] flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-xs text-[var(--nova-text-dim)]">
              © {new Date().getFullYear()} NOVA Hosting Platform. {t(lang, 'สงวนลิขสิทธิ์', 'All rights reserved.')}
            </p>
            <div className="flex items-center gap-2 text-[10px] font-medium text-[var(--nova-text-dim)] uppercase tracking-wider">
              <span className="inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {t(lang, 'ระบบพร้อมใช้งาน', 'Systems operational')}
            </div>
          </div>
        </div>
      </footer>

      {/* Legal Modal */}
      {legalModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 sm:p-8 space-y-4 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[var(--nova-text)]">
              {legalModal === 'terms'
                ? t(lang, 'ข้อกำหนดการใช้งาน', 'Terms of Service')
                : t(lang, 'นโยบายความเป็นส่วนตัว', 'Privacy Policy')}
            </h3>
            <div className="text-sm text-[var(--nova-text-muted)] leading-relaxed space-y-3 max-h-[50vh] overflow-y-auto">
              {legalModal === 'terms' ? (
                <>
                  <p>
                    {t(
                      lang,
                      'การใช้บริการ NOVA Hosting ถือว่าคุณยอมรับข้อกำหนดเหล่านี้ เราสงวนสิทธิ์ในการระงับบัญชีที่ละเมิดนโยบายหรือใช้ทรัพยากรเกินควร',
                      'By using NOVA Hosting you accept these terms. We reserve the right to suspend accounts that violate policy or abuse resources.'
                    )}
                  </p>
                  <p>
                    {t(
                      lang,
                      'ข้อมูลของคุณจะถูกเก็บรักษาอย่างปลอดภัย และใช้เฉพาะเพื่อให้บริการโฮสติ้งเท่านั้น',
                      'Your data is stored securely and used solely to provide hosting services.'
                    )}
                  </p>
                </>
              ) : (
                <>
                  <p>
                    {t(
                      lang,
                      'เราเก็บเฉพาะข้อมูลที่จำเป็นต่อการให้บริการ เช่น อีเมล ชื่อ และข้อมูลการใช้งานโหนด',
                      'We only store data necessary to provide the service, such as email, name, and node usage metrics.'
                    )}
                  </p>
                  <p>
                    {t(
                      lang,
                      'เราไม่ขายข้อมูลส่วนบุคคล และใช้การเข้ารหัสสำหรับข้อมูลที่ละเอียดอ่อน',
                      'We do not sell personal data and encrypt sensitive information.'
                    )}
                  </p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLegalModal(null)}
              className="w-full py-2.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold hover:bg-cyan-400 transition-colors"
            >
              {t(lang, 'ปิด', 'Close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
