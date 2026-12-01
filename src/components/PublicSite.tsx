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
  { th: 'จัดการพื้นที่ 652 GB', en: 'Manage your 652 GB space' },
];

const FAQS = [
  {
    qTh: 'พื้นที่ 652 GB ใช้งานอย่างไร?',
    qEn: 'How does the 652 GB space work?',
    aTh: 'ทุกบัญชีใช้พื้นที่ NVMe รวมบนโหนดเดียว ไม่แบ่งแพ็กเกจ',
    aEn: 'All accounts share one NVMe pool on a single node, no tiers.',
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

  return (
    <div className="nova-console nova-home min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-[76px] flex items-center justify-between gap-6">
          <a href="#top" className="flex items-center shrink-0">
            <NovaLogo />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#domains" className="hover:text-slate-950 transition-colors whitespace-nowrap">
              {t(lang, 'โดเมน', 'Domains')}
            </a>
            <a href="#infrastructure" className="hover:text-slate-950 transition-colors whitespace-nowrap">
              {t(lang, 'โครงสร้างพื้นฐาน', 'Infrastructure')}
            </a>
            <a href="#docs" className="hover:text-slate-950 transition-colors whitespace-nowrap">
              {t(lang, 'คู่มือ', 'Docs')}
            </a>
            <a href="#support" className="hover:text-slate-950 transition-colors whitespace-nowrap">
              {t(lang, 'ติดต่อ', 'Contact')}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? t(lang, 'สลับเป็นโหมดสว่าง', 'Switch to light theme') : t(lang, 'สลับเป็นโหมดมืด', 'Switch to dark theme')}
              className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-950 transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <div className="inline-flex items-center p-1 rounded-lg border border-slate-200 bg-white text-xs" role="group" aria-label={t(lang, 'เลือกภาษา', 'Select language')}>
              <Languages className="w-3.5 h-3.5 text-slate-400 mx-1.5 shrink-0" />
              {(['th', 'en'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => onToggleLang(l)}
                  className={`px-2.5 py-1.5 rounded-md font-medium transition-colors ${
                    lang === l ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {l === 'th' ? 'ไทย' : 'EN'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={user ? onOpenPortal : () => onOpenAuth('login')}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              {user ? t(lang, 'เปิดพอร์ทัล', 'Open Portal') : t(lang, 'เข้าสู่ระบบ', 'Sign in')}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="max-w-7xl mx-auto px-6 pt-10 pb-8 lg:pt-16 lg:pb-12">
          <div className="relative isolate overflow-hidden rounded-3xl border border-[#E5EBF5] bg-gradient-to-b from-white to-[#F0F4FF] px-6 py-14 sm:px-12 lg:py-20 text-center shadow-[0_24px_60px_rgba(59,91,255,0.12)]">
            <div className="pointer-events-none absolute -right-24 -top-32 h-72 w-72 rounded-full bg-indigo-500/10 blur-3xl" />
            <div className="relative mx-auto max-w-3xl">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-indigo-700">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" aria-hidden="true" />
                {storagePool && storagePool.onlineNodesCount > 0
                  ? t(lang, `${storagePool.onlineNodesCount} โหนดออนไลน์`, `${storagePool.onlineNodesCount} ${storagePool.onlineNodesCount === 1 ? 'node' : 'nodes'} online`)
                  : 'Cloudflare DNS · NVMe'}
              </div>

              <h1
                className="font-display font-bold tracking-tight text-slate-950 leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4.7vw, 4rem)', textWrap: 'balance' }}
              >
                {t(lang, 'เว็บโฮสติ้ง NVMe 652 GB', 'NVMe web hosting, 652 GB')}
              </h1>

              <p className="mt-4 text-base sm:text-lg text-slate-600">
                {t(lang, 'เปิดเว็บได้ทันที พร้อม File Manager, MySQL และ SSL', 'Launch in minutes with File Manager, MySQL and SSL.')}
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onLaunchHosting}
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-blue-600 text-white text-sm font-semibold shadow-lg shadow-indigo-950/20 hover:bg-blue-700 transition-colors whitespace-nowrap"
                >
                  {t(lang, 'เริ่มใช้งาน', 'Get started')}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#domains"
                  className="px-6 py-3.5 rounded-xl border border-slate-300 text-sm font-medium text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap"
                >
                  {t(lang, 'ค้นหาโดเมน', 'Search domains')}
                </a>
              </div>
            </div>
          </div>

          <div id="storage-pool" className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                v: storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB` : '652 GB',
                l: t(lang, 'พื้นที่ NVMe ว่าง', 'Free NVMe'),
              },
              {
                v: storagePool ? `${Math.round(storagePool.totalClusterRamMb / 1024)} GB` : '12 GB',
                l: 'RAM',
              },
              { v: storagePool ? `${storagePool.onlineNodesCount} Node` : '1 Node', l: t(lang, 'พื้นที่รวม', 'Unified pool') },
              { v: 'PHP 8.3', l: t(lang, 'รองรับ 8.2 / 8.3', '8.2 / 8.3 supported') },
            ].map((s) => (
              <div key={s.l} className="min-w-0 rounded-xl border border-slate-200 border-t-2 border-t-indigo-500 bg-white p-4 shadow-sm">
                <p className="font-mono text-xl sm:text-2xl font-semibold text-slate-950 tabular-nums">{s.v}</p>
                <p className="text-xs text-slate-500 mt-1">{s.l}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Domains */}
        <section id="domains" className="border-y border-slate-200 bg-white py-10">
          <div className="max-w-7xl mx-auto px-6">
            <h2 className="font-display text-2xl lg:text-3xl font-bold text-slate-950">
              {t(lang, 'ค้นหาโดเมน', 'Find a domain')}
            </h2>

            <form onSubmit={handleDomainSearch} className="mt-5 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={domainQuery}
                  onChange={(e) => setDomainQuery(e.target.value)}
                  placeholder={t(lang, 'เช่น myproject.com', 'e.g. myproject.com')}
                  aria-label={t(lang, 'ช่องค้นหาโดเมน', 'Domain search input')}
                  className="w-full pl-10 pr-4 py-3 rounded-lg border border-slate-300 bg-slate-50 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={searchingDomain}
                className="px-6 py-3 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {searchingDomain ? t(lang, 'กำลังตรวจสอบ...', 'Checking...') : t(lang, 'ค้นหา', 'Search')}
              </button>
            </form>

            {domainResults && (
              <div className="mt-5 border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                <div className="divide-y divide-slate-200">
                  {domainResults.map((r) => (
                    <div key={r.domain} className="px-4 py-3 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="font-mono text-sm font-semibold text-slate-900">{r.domain}</p>
                        <p className="text-xs text-slate-500">{translateDomainReason(r.reason, r.available, lang)}</p>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className={`text-xs font-medium ${r.available ? 'text-emerald-600' : 'text-amber-600'}`}>
                          {r.available ? t(lang, 'ว่าง', 'Available') : t(lang, 'ไม่ว่าง', 'Taken')}
                        </span>
                        {r.priceThb > 0 && (
                          <span className="font-mono text-xs text-slate-600 tabular-nums">
                            {t(lang, `${r.priceThb} บาท/ปี`, `THB ${r.priceThb}/yr`)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenAuth('register')}
                          className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium hover:bg-white transition-colors whitespace-nowrap"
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

        {/* Infrastructure */}
        <section id="infrastructure" className="border-b border-slate-200 bg-slate-50 py-12">
          <div className="max-w-7xl mx-auto px-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { Icon: Server, th: 'จัดสรรอัตโนมัติ', en: 'Auto provisioning', dth: 'ระบบเลือกโหนดและสร้างเว็บให้เอง', den: 'We pick the node and set up your site.' },
                { Icon: Globe, th: 'Cloudflare DNS', en: 'Cloudflare DNS', dth: 'ซิงก์ Record อัตโนมัติ', den: 'Records sync automatically.' },
                { Icon: ShieldCheck, th: 'แยกบัญชีปลอดภัย', en: 'Isolated accounts', dth: 'ทุกบัญชีแยกขาด พร้อม Rollback อัตโนมัติ', den: 'Every account is isolated, with auto rollback.' },
              ].map(({ Icon, th, en, dth, den }) => (
                <div key={en} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <Icon className="w-5 h-5 text-blue-600 mb-3" />
                  <h3 className="text-base font-semibold text-slate-950">{t(lang, th, en)}</h3>
                  <p className="text-sm text-slate-500 mt-1">{t(lang, dth, den)}</p>
                </div>
              ))}
            </div>
            <div className="mt-6">
              <a
                href="/api/public/php-bundle"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 hover:bg-slate-100 transition-colors"
              >
                <Download className="w-4 h-4" />
                {t(lang, 'ดาวน์โหลดชุดติดตั้ง (.zip)', 'Download install bundle (.zip)')}
              </a>
            </div>
          </div>
        </section>

        {/* Docs + FAQ */}
        <section id="docs" className="bg-white py-10">
          <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-5">
              <h2 className="font-display text-2xl font-bold text-slate-950">{t(lang, 'คู่มือ', 'Guides')}</h2>
              <ul className="mt-5 space-y-2">
                {DOCS.map((d) => (
                  <li key={d.en} className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-900">
                    {t(lang, d.th, d.en)}
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-7">
              <h2 className="font-display text-2xl font-bold text-slate-950">FAQ</h2>
              <div className="mt-5 divide-y divide-slate-200 border border-slate-200 rounded-xl bg-slate-50">
                {FAQS.map((item, idx) => (
                  <div key={item.qEn} className="p-4">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                      aria-expanded={openFaq === idx}
                      className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold text-slate-950"
                    >
                      <span>{lang === 'th' ? item.qTh : item.qEn}</span>
                      <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${openFaq === idx ? 'rotate-180' : ''}`} />
                    </button>
                    {openFaq === idx && (
                      <p className="mt-2 text-sm text-slate-600">{lang === 'th' ? item.aTh : item.aEn}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Contact */}
        <section id="support" className="max-w-7xl mx-auto px-6 py-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5">
              <h2 className="font-display text-2xl font-bold text-slate-950">{t(lang, 'ติดต่อเรา', 'Contact')}</h2>
              <p className="mt-3 text-sm text-slate-600">
                {t(lang, 'โฮสติ้งสำหรับนักพัฒนาและเอเจนซี่', 'Hosting for developers and agencies.')}
              </p>
              <p className="mt-2 font-mono text-xs text-slate-500">noc@novahost.cloud</p>
            </div>

            <form onSubmit={handleContactSubmit} className="lg:col-span-7 border border-slate-200 rounded-xl p-6 bg-white space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <input
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder={t(lang, 'ชื่อ', 'Name')}
                  aria-label={t(lang, 'ชื่อ', 'Name')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-sm"
                />
                <input
                  type="email"
                  required
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder={t(lang, 'อีเมล', 'Email')}
                  aria-label={t(lang, 'อีเมล', 'Email')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-sm"
                />
              </div>
              <textarea
                rows={3}
                required
                value={contactMessage}
                onChange={(e) => setContactMessage(e.target.value)}
                placeholder={t(lang, 'ข้อความ', 'Message')}
                aria-label={t(lang, 'ข้อความ', 'Message')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-sm"
              />
              <button
                type="submit"
                disabled={sendingContact}
                className="px-5 py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                {sendingContact ? t(lang, 'กำลังส่ง...', 'Sending...') : t(lang, 'ส่ง', 'Send')}
              </button>
            </form>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 py-8 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p>© {new Date().getFullYear()} NOVA Hosting</p>
          <div className="flex flex-wrap items-center gap-5">
            <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-slate-900">
              {t(lang, 'ข้อกำหนด', 'Terms')}
            </button>
            <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-slate-900">
              {t(lang, 'ความเป็นส่วนตัว', 'Privacy')}
            </button>
            <button type="button" onClick={() => onOpenAuth('admin')} className="hover:text-slate-900">
              {t(lang, 'ผู้ดูแลระบบ', 'Admin')}
            </button>
          </div>
        </div>
      </footer>

      {legalModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-950">
              {legalModal === 'terms' ? t(lang, 'ข้อกำหนดการใช้งาน', 'Terms of Service') : t(lang, 'นโยบายความเป็นส่วนตัว', 'Privacy Policy')}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {legalModal === 'terms'
                ? t(
                    lang,
                    'NOVA Hosting บังคับใช้โควตาทรัพยากรอย่างเคร่งครัด ห้ามเผยแพร่มัลแวร์ ฟิชชิง การโจมตีเครือข่าย หรือการเข้าถึงข้อมูลข้ามบัญชีผู้เช่า บัญชีอาจถูกระงับอัตโนมัติหากละเมิดนโยบาย',
                    'NOVA Hosting enforces strict tenant resource quotas, prohibits malware distribution, phishing, outbound abuse, and unauthorized cross-tenant access. Accounts may be suspended automatically on policy violation.'
                  )
                : t(
                    lang,
                    'ข้อมูลรับรองบัญชีถูกแฮชและใส่ Salt ฝั่งเซิร์ฟเวอร์ โทเค็น DNS API ถูกเข้ารหัสด้วย AES-256-GCM และจะไม่ถูกส่งมายังเบราว์เซอร์ของผู้ใช้ บันทึกการเข้าถึงและการล็อกอินจะจัดเก็บเพื่อตรวจสอบความปลอดภัยและจำกัดอัตราการเข้าถึงเท่านั้น',
                    'Account credentials are salted and hashed server-side. DNS API tokens are encrypted at rest with AES-256-GCM and never transmitted to client browsers. Access logs and login attempts are retained solely for security auditing and rate limiting.'
                  )}
            </p>
            <div className="flex justify-end">
              <button type="button" onClick={() => setLegalModal(null)} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                {t(lang, 'ปิด', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
