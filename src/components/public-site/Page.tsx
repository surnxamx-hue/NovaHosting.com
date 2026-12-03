import { useState, type FormEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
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
  HardDrive,
  Cpu,
  CheckCircle2,
  Sparkles,
  Check,
} from 'lucide-react';
import type { StoragePoolSummary, User } from '../../types';
import { apiRequest } from '../../api/client';
import { type Locale, t, translateDomainReason } from '../../i18n/translations';
import { NovaLogo } from '../NovaLogo';
import { DOCS, FAQS, FEATURES, PLANS, fadeUp, stagger } from './data';

interface DomainResult {
  domain: string;
  available: boolean;
  reason: string;
  priceThb: number;
}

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
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [sendingContact, setSendingContact] = useState(false);

  async function handleDomainSearch(e: FormEvent) {
    e.preventDefault();
    if (!domainQuery.trim()) return;
    setSearchingDomain(true);
    try {
      const res = await apiRequest<{ results: DomainResult[] }>(`/domains/search?q=${encodeURIComponent(domainQuery.trim())}`);
      setDomainResults(res.results);
    } catch (err) {
      onNotify('error', t(lang, 'ตรวจสอบโดเมนไม่สำเร็จ', 'Domain check failed'), err instanceof Error ? err.message : t(lang, 'ไม่สามารถคิวรี DNS ได้', 'Unable to query DNS'));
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
        body: JSON.stringify({ name: contactName, email: contactEmail, subject: 'Platform Inquiry', message: contactMessage }),
      });
      onNotify('success', t(lang, 'ส่งข้อความถึงทีมวิศวกรแล้ว', 'Message received'), res.message);
      setContactName(''); setContactEmail(''); setContactMessage('');
    } catch (err) {
      onNotify('error', t(lang, 'ส่งข้อความไม่สำเร็จ', 'Submission failed'), err instanceof Error ? err.message : t(lang, 'ข้อมูลไม่ถูกต้อง', 'Invalid input'));
    } finally {
      setSendingContact(false);
    }
  }

  const stats = [
    { v: storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB` : '652 GB', l: t(lang, 'พื้นที่ NVMe ว่าง', 'Free NVMe'), icon: HardDrive },
    { v: storagePool ? `${Math.round(storagePool.totalClusterRamMb / 1024)} GB` : '12 GB', l: 'RAM', icon: Cpu },
    { v: storagePool ? `${storagePool.onlineNodesCount}` : '1', l: t(lang, 'โหนดออนไลน์', 'Nodes Online'), icon: Server },
    { v: 'PHP 8.3', l: t(lang, 'รองรับ 8.2 / 8.3', '8.2 / 8.3 Ready'), icon: Sparkles },
  ];

  return (
    <div className="nova-console nova-home min-h-screen">
      <header className="sticky top-0 z-40 border-b">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 h-[72px] flex items-center justify-between gap-4">
          <a href="#top" className="flex items-center shrink-0"><NovaLogo dark={isDark} /></a>
          <nav className="hidden lg:flex items-center gap-7 text-[13px] font-medium text-[var(--nova-text-muted)]">
            <a href="#features" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'ฟีเจอร์', 'Features')}</a>
            <a href="#pricing" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'ราคา', 'Pricing')}</a>
            <a href="#domains" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'โดเมน', 'Domains')}</a>
            <a href="#infrastructure" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'โครงสร้าง', 'Infrastructure')}</a>
            <a href="#docs" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'คู่มือ', 'Docs')}</a>
            <a href="#support" className="hover:text-[var(--nova-text)] transition-colors">{t(lang, 'ติดต่อ', 'Contact')}</a>
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={onToggleTheme} className="p-2 rounded-lg border border-[var(--nova-border)] text-[var(--nova-text-muted)] hover:text-[var(--nova-text)] transition-all">
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <div className="inline-flex items-center p-0.5 rounded-lg border border-[var(--nova-border)] bg-[var(--nova-surface)] text-xs">
              <Languages className="w-3.5 h-3.5 text-[var(--nova-text-dim)] mx-1.5" />
              {(['th', 'en'] as const).map((l) => (
                <button key={l} type="button" onClick={() => onToggleLang(l)} className={`px-2.5 py-1.5 rounded-md font-medium ${lang === l ? 'bg-cyan-500/20 text-cyan-400' : 'text-[var(--nova-text-muted)]'}`}>
                  {l === 'th' ? 'ไทย' : 'EN'}
                </button>
              ))}
            </div>
            <button type="button" onClick={user ? onOpenPortal : () => onOpenAuth('login')} className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-500 text-slate-950 hover:bg-cyan-400 shadow-lg shadow-cyan-500/20">
              {user ? t(lang, 'เปิดพอร์ทัล', 'Open Portal') : t(lang, 'เข้าสู่ระบบ', 'Sign in')}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 nova-mesh opacity-60 pointer-events-none" />
          <div className="relative max-w-7xl mx-auto px-5 sm:px-6 pt-16 pb-12 lg:pt-24 lg:pb-16">
            <motion.div className="text-center max-w-3xl mx-auto" initial="hidden" animate="visible" variants={stagger}>
              <motion.div variants={fadeUp} custom={0} className="mb-6 inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-4 py-1.5 text-[11px] font-semibold text-cyan-400">
                <span className="relative flex h-2 w-2"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-60" /><span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-400" /></span>
                {storagePool && storagePool.onlineNodesCount > 0
                  ? t(lang, `${storagePool.onlineNodesCount} โหนดออนไลน์ · NVMe พร้อมใช้`, `${storagePool.onlineNodesCount} nodes online · NVMe ready`)
                  : t(lang, 'Cloudflare DNS · NVMe Cluster', 'Cloudflare DNS · NVMe Cluster')}
              </motion.div>
              <motion.h1 variants={fadeUp} custom={1} className="font-display font-extrabold tracking-tight leading-[1.1] text-[var(--nova-text)]" style={{ fontSize: 'clamp(2.4rem, 5.5vw, 4.25rem)' }}>
                {t(lang, 'เว็บโฮสติ้ง', 'Web Hosting')}{' '}<span className="nova-gradient-text">{t(lang, 'NVMe 652 GB', 'NVMe 652 GB')}</span>
              </motion.h1>
              <motion.p variants={fadeUp} custom={2} className="mt-5 text-base sm:text-lg text-[var(--nova-text-muted)] max-w-xl mx-auto">
                {t(lang, 'เปิดเว็บได้ทันที พร้อม File Manager, MySQL, SSL และระบบจัดสรรโหนดอัตโนมัติ', 'Launch instantly with File Manager, MySQL, SSL and automatic node scheduling.')}
              </motion.p>
              <motion.div variants={fadeUp} custom={3} className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <button type="button" onClick={onLaunchHosting} className="group inline-flex items-center gap-2 px-7 py-3.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 hover:bg-cyan-400">
                  {t(lang, 'เริ่มใช้งานเลย', 'Get started free')}<ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                </button>
                <a href="#pricing" className="px-7 py-3.5 rounded-xl border border-[var(--nova-border)] text-sm font-medium text-[var(--nova-text)] hover:bg-[var(--nova-surface)]">{t(lang, 'ดูราคา', 'View pricing')}</a>
              </motion.div>
            </motion.div>
            <motion.div id="storage-pool" className="mt-14 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" initial="hidden" whileInView="visible" viewport={{ once: true }} variants={stagger}>
              {stats.map((s, i) => (
                <motion.div key={s.l} variants={fadeUp} custom={i} className="rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)]/80 p-5 hover:border-cyan-500/30 transition-all">
                  <s.icon className="w-4 h-4 text-cyan-400 mb-3" />
                  <p className="font-mono text-2xl sm:text-3xl font-bold text-[var(--nova-text)]">{s.v}</p>
                  <p className="text-xs text-[var(--nova-text-muted)] mt-1.5">{s.l}</p>
                </motion.div>
              ))}
            </motion.div>
          </div>
        </section>

        <section id="features" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="text-center max-w-2xl mx-auto mb-12">
              <h2 className="font-display text-3xl lg:text-4xl font-bold text-[var(--nova-text)]">{t(lang, 'สร้างมาเพื่อนักพัฒนา', 'Built for developers')}</h2>
              <p className="mt-3 text-[var(--nova-text-muted)]">{t(lang, 'ทุกอย่างที่คุณต้องการเพื่อรันเว็บไซต์อย่างมั่นใจ บนโครงสร้าง Multi-Node', 'Everything you need on a multi-node architecture.')}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {FEATURES.map(({ icon: Icon, th, en, dth, den }) => (
                <div key={en} className="rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 hover:border-cyan-500/30 transition-all">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center mb-4"><Icon className="w-5 h-5 text-cyan-400" /></div>
                  <h3 className="text-base font-semibold text-[var(--nova-text)] mb-1.5">{t(lang, th, en)}</h3>
                  <p className="text-sm text-[var(--nova-text-muted)]">{t(lang, dth, den)}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="pricing" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="text-center max-w-2xl mx-auto mb-10">
              <h2 className="font-display text-3xl lg:text-4xl font-bold text-[var(--nova-text)]">{t(lang, 'ราคาเรียบง่าย โปร่งใส', 'Simple, transparent pricing')}</h2>
              <div className="mt-6 inline-flex items-center p-1 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-surface)]">
                <button type="button" onClick={() => setBillingCycle('monthly')} className={`px-4 py-2 rounded-lg text-xs font-semibold ${billingCycle === 'monthly' ? 'bg-cyan-500 text-slate-950' : 'text-[var(--nova-text-muted)]'}`}>{t(lang, 'รายเดือน', 'Monthly')}</button>
                <button type="button" onClick={() => setBillingCycle('yearly')} className={`px-4 py-2 rounded-lg text-xs font-semibold ${billingCycle === 'yearly' ? 'bg-cyan-500 text-slate-950' : 'text-[var(--nova-text-muted)]'}`}>{t(lang, 'รายปี', 'Yearly')} <span className="ml-1 text-[10px]">-20%</span></button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {PLANS.map((plan) => {
                const isPaid = plan.id !== 'starter';
                let displayPrice = lang === 'en' ? plan.priceEn : plan.priceTh;
                if (isPaid && billingCycle === 'yearly') displayPrice = String(Math.round(Number(displayPrice) * 0.8));
                return (
                  <div key={plan.id} className={`relative flex flex-col rounded-2xl border p-6 sm:p-7 ${plan.popular ? 'border-cyan-500/50 bg-gradient-to-b from-cyan-500/10 to-[var(--nova-surface)] shadow-xl shadow-cyan-500/10 scale-[1.02]' : 'border-[var(--nova-border)] bg-[var(--nova-surface)]'}`}>
                    {plan.popular && <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-cyan-500 text-slate-950 text-[10px] font-bold uppercase">{t(lang, 'ยอดนิยม', 'Most popular')}</div>}
                    <h3 className="font-display text-lg font-bold text-[var(--nova-text)]">{t(lang, plan.th, plan.en)}</h3>
                    <p className="mt-1 text-sm text-[var(--nova-text-muted)]">{t(lang, plan.descTh, plan.descEn)}</p>
                    <div className="mt-5 mb-6 flex items-baseline gap-1">
                      {isPaid && <span className="text-sm text-[var(--nova-text-muted)]">{lang === 'th' ? '฿' : '$'}</span>}
                      <span className="font-display text-4xl font-extrabold text-[var(--nova-text)]">{displayPrice}</span>
                      {isPaid && <span className="text-sm text-[var(--nova-text-muted)]">/{t(lang, 'ด.', 'mo')}</span>}
                    </div>
                    <ul className="space-y-2.5 mb-8 flex-1">
                      {(lang === 'th' ? plan.featuresTh : plan.featuresEn).map((f) => (
                        <li key={f} className="flex items-start gap-2.5 text-sm text-[var(--nova-text-muted)]"><Check className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" /><span>{f}</span></li>
                      ))}
                    </ul>
                    <button type="button" onClick={onLaunchHosting} className={`w-full py-3 rounded-xl text-sm font-bold ${plan.popular ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400 shadow-lg shadow-cyan-500/25' : 'border border-[var(--nova-border)] text-[var(--nova-text)] hover:bg-[var(--nova-surface-2)]'}`}>{t(lang, plan.ctaTh, plan.ctaEn)}</button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section id="domains" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <h2 className="font-display text-3xl font-bold text-[var(--nova-text)]">{t(lang, 'ค้นหาโดเมน', 'Find your domain')}</h2>
            <form onSubmit={handleDomainSearch} className="mt-8 flex flex-col sm:flex-row gap-3 max-w-2xl">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--nova-text-dim)] absolute left-4 top-1/2 -translate-y-1/2" />
                <input type="text" value={domainQuery} onChange={(e) => setDomainQuery(e.target.value)} placeholder={t(lang, 'เช่น myproject.com', 'e.g. myproject.com')} className="w-full pl-11 pr-4 py-3.5 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-surface)] text-sm" />
              </div>
              <button type="submit" disabled={searchingDomain} className="px-7 py-3.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold hover:bg-cyan-400 disabled:opacity-60">{searchingDomain ? t(lang, 'กำลังตรวจสอบ...', 'Checking...') : t(lang, 'ค้นหา', 'Search')}</button>
            </form>
            {domainResults && (
              <div className="mt-6 max-w-2xl rounded-2xl border border-[var(--nova-border)] overflow-hidden bg-[var(--nova-surface)]">
                <div className="divide-y divide-[var(--nova-border)]">
                  {domainResults.map((r) => (
                    <div key={r.domain} className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="font-mono text-sm font-semibold text-[var(--nova-text)]">{r.domain}</p>
                        <p className="text-xs text-[var(--nova-text-muted)]">{translateDomainReason(r.reason, r.available, lang)}</p>
                      </div>
                      <span className={`text-xs font-semibold ${r.available ? 'text-emerald-400' : 'text-amber-400'}`}>{r.available ? t(lang, 'ว่าง', 'Available') : t(lang, 'ไม่ว่าง', 'Taken')}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        <section id="infrastructure" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6 grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
            <div>
              <h2 className="font-display text-3xl font-bold text-[var(--nova-text)]">{t(lang, 'โครงสร้างพื้นฐานที่คิดมาแล้ว', 'Infrastructure that just works')}</h2>
              <div className="mt-8 space-y-4">
                {[{ Icon: Server, th: 'จัดสรรอัตโนมัติ', en: 'Auto provisioning' }, { Icon: Globe, th: 'Cloudflare DNS', en: 'Cloudflare DNS' }, { Icon: ShieldCheck, th: 'แยกบัญชีปลอดภัย', en: 'Isolated accounts' }].map(({ Icon, th, en }) => (
                  <div key={en} className="flex gap-4">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center"><Icon className="w-5 h-5 text-cyan-400" /></div>
                    <h3 className="text-sm font-semibold text-[var(--nova-text)] self-center">{t(lang, th, en)}</h3>
                  </div>
                ))}
              </div>
              <a href="/api/public/php-bundle" className="mt-8 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[var(--nova-border)] text-sm font-semibold text-[var(--nova-text)]"><Download className="w-4 h-4" />{t(lang, 'ดาวน์โหลดชุดติดตั้ง (.zip)', 'Download install bundle (.zip)')}</a>
            </div>
            <div className="rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 sm:p-8">
              <div className="flex items-center gap-3 mb-6"><div className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" /><span className="text-xs font-mono text-[var(--nova-text-muted)] uppercase">Cluster Status</span></div>
              {[{ label: 'NVMe Pool', value: storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB free` : '652 GB' }, { label: 'Nodes', value: storagePool ? `${storagePool.onlineNodesCount} online` : '1 online' }, { label: 'Scheduler', value: 'Healthy' }, { label: 'PHP Runtime', value: '8.2 / 8.3' }].map((row) => (
                <div key={row.label} className="flex items-center justify-between py-2.5 px-3 rounded-lg bg-[var(--nova-bg)] border border-[var(--nova-border)] mb-2">
                  <span className="text-xs text-[var(--nova-text-muted)]">{row.label}</span>
                  <span className="text-xs font-mono font-medium text-cyan-400">{row.value}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="docs" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-5">
              <h2 className="font-display text-2xl font-bold text-[var(--nova-text)]">{t(lang, 'คู่มือเริ่มต้น', 'Getting started')}</h2>
              <ul className="mt-6 space-y-2">
                {DOCS.map((d, i) => (
                  <li key={d.en} className="flex items-center gap-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-surface)] px-4 py-3.5 text-sm font-medium text-[var(--nova-text)]">
                    <span className="w-6 h-6 rounded-md bg-cyan-500/10 text-cyan-400 text-xs font-bold flex items-center justify-center">{i + 1}</span>
                    {t(lang, d.th, d.en)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="lg:col-span-7">
              <h2 className="font-display text-2xl font-bold text-[var(--nova-text)]">FAQ</h2>
              <div className="mt-6 divide-y divide-[var(--nova-border)] border border-[var(--nova-border)] rounded-2xl bg-[var(--nova-surface)] overflow-hidden">
                {FAQS.map((item, idx) => (
                  <div key={item.qEn}>
                    <button type="button" onClick={() => setOpenFaq(openFaq === idx ? null : idx)} className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-[var(--nova-text)]">
                      <span>{lang === 'th' ? item.qTh : item.qEn}</span>
                      <ChevronDown className={`w-4 h-4 transition-transform ${openFaq === idx ? 'rotate-180' : ''}`} />
                    </button>
                    {openFaq === idx && <p className="px-5 pb-4 text-sm text-[var(--nova-text-muted)]">{lang === 'th' ? item.aTh : item.aEn}</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id="support" className="border-t border-[var(--nova-border)] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-5">
              <h2 className="font-display text-2xl font-bold text-[var(--nova-text)]">{t(lang, 'ติดต่อเรา', 'Get in touch')}</h2>
              <p className="mt-3 text-[var(--nova-text-muted)]">{t(lang, 'โฮสติ้งสำหรับนักพัฒนาและเอเจนซี่', 'Hosting for developers and agencies.')}</p>
              <p className="mt-4 font-mono text-sm text-cyan-400">noc@novahost.cloud</p>
            </div>
            <form onSubmit={handleContactSubmit} className="lg:col-span-7 rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 sm:p-8 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <input type="text" required value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder={t(lang, 'ชื่อ', 'Name')} className="w-full px-4 py-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-bg)] text-sm" />
                <input type="email" required value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder={t(lang, 'อีเมล', 'Email')} className="w-full px-4 py-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-bg)] text-sm" />
              </div>
              <textarea rows={4} required value={contactMessage} onChange={(e) => setContactMessage(e.target.value)} placeholder={t(lang, 'ข้อความ', 'Message')} className="w-full px-4 py-3 rounded-xl border border-[var(--nova-border)] bg-[var(--nova-bg)] text-sm resize-none" />
              <button type="submit" disabled={sendingContact} className="px-6 py-3 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold hover:bg-cyan-400 disabled:opacity-60">{sendingContact ? t(lang, 'กำลังส่ง...', 'Sending...') : t(lang, 'ส่งข้อความ', 'Send message')}</button>
            </form>
          </div>
        </section>

        <section className="border-t border-[var(--nova-border)] py-16">
          <div className="max-w-7xl mx-auto px-5 sm:px-6">
            <div className="rounded-3xl border border-cyan-500/20 bg-gradient-to-br from-cyan-500/10 via-[var(--nova-surface)] to-violet-500/10 px-8 py-14 text-center">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[var(--nova-text)]">{t(lang, 'พร้อมเปิดเว็บแล้วหรือยัง?', 'Ready to launch?')}</h2>
              <button type="button" onClick={onLaunchHosting} className="mt-7 inline-flex items-center gap-2 px-8 py-3.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 hover:bg-cyan-400">
                {t(lang, 'เริ่มใช้งานเลย', 'Get started free')}<ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--nova-border)] py-10">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-5">
          <div className="flex items-center gap-3">
            <NovaLogo size={28} withWordmark={false} dark={isDark} />
            <p className="text-xs text-[var(--nova-text-muted)]">© {new Date().getFullYear()} NOVA Hosting Platform</p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-[var(--nova-text-muted)]">
            <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-[var(--nova-text)]">{t(lang, 'ข้อกำหนด', 'Terms')}</button>
            <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-[var(--nova-text)]">{t(lang, 'ความเป็นส่วนตัว', 'Privacy')}</button>
            <button type="button" onClick={() => onOpenAuth('admin')} className="hover:text-[var(--nova-text)]">{t(lang, 'ผู้ดูแลระบบ', 'Admin')}</button>
          </div>
        </div>
      </footer>

      {legalModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-2xl border border-[var(--nova-border)] bg-[var(--nova-surface)] p-6 sm:p-8 space-y-4">
            <h3 className="font-display text-lg font-bold text-[var(--nova-text)]">{legalModal === 'terms' ? t(lang, 'ข้อกำหนดการใช้งาน', 'Terms of Service') : t(lang, 'นโยบายความเป็นส่วนตัว', 'Privacy Policy')}</h3>
            <p className="text-sm text-[var(--nova-text-muted)]">{t(lang, 'การใช้บริการ NOVA Hosting ถือว่าคุณยอมรับข้อกำหนดเหล่านี้', 'By using NOVA Hosting you accept these terms.')}</p>
            <button type="button" onClick={() => setLegalModal(null)} className="w-full py-2.5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold hover:bg-cyan-400">{t(lang, 'ปิด', 'Close')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
