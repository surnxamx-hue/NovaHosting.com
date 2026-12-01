import { useState, type FormEvent } from 'react';
import {
  Search,
  Check,
  ChevronDown,
  Sun,
  Moon,
  ArrowRight,
  Download,
  ShieldCheck,
  Server,
  Globe,
  Cpu,
  Languages,
  Network,
} from 'lucide-react';
import type { StoragePoolSummary, User } from '../types';
import { apiRequest } from '../api/client';
import { type Locale, t, translateDomainReason } from '../i18n/translations';
import { SmartImage } from './SmartImage';

interface DomainResult {
  domain: string;
  available: boolean;
  reason: string;
  priceThb: number;
}

const KB_ARTICLES = [
  {
    id: 'kb-dns',
    categoryTh: 'DNS และ Cloudflare',
    categoryEn: 'DNS & Cloudflare',
    titleTh: 'วิธีชี้โดเมนมายัง Nameserver แบบ Multi-Node ของ NOVA',
    titleEn: 'How to point your domain to NOVA Multi-Node Nameservers',
    summaryTh:
      'ตั้งค่า ns1.novahost.cloud และ ns2.novahost.cloud ที่ผู้ให้บริการโดเมน หรือเชื่อมต่อ Cloudflare API Token เพื่อซิงก์ A, CNAME, MX และโหมด Proxy ได้ทันที',
    summaryEn:
      'Set ns1.novahost.cloud and ns2.novahost.cloud at your registrar, or connect a scoped Cloudflare API Token for instant proxied A/CNAME/MX propagation.',
  },
  {
    id: 'kb-ssl',
    categoryTh: 'SSL และ HTTPS',
    categoryEn: 'SSL & HTTPS',
    titleTh: 'การออกใบรับรอง Let’s Encrypt ผ่าน HTTP-01 และ DNS-01',
    titleEn: 'Issuing Let’s Encrypt certificates via HTTP-01 and DNS-01',
    summaryTh:
      'ยืนยันความเป็นเจ้าของโดเมนด้วย _nova-verify TXT Record จากนั้นออกใบรับรอง ACME อายุ 90 วัน และเปิด Force HTTPS ใน SSL Manager ได้ในคลิกเดียว',
    summaryEn:
      'Verify domain ownership with the _nova-verify TXT record first, then issue a 90-day ACME certificate and enable Force HTTPS in SSL Manager.',
  },
  {
    id: 'kb-xampp',
    categoryTh: 'XAMPP และ Production',
    categoryEn: 'XAMPP & Production',
    titleTh: 'การย้ายงานจาก Windows XAMPP สู่เซิร์ฟเวอร์ Ubuntu Node 652 GB',
    titleEn: 'Migrating from Windows XAMPP development to the 652 GB Ubuntu Node',
    summaryTh:
      'ส่งออกไฟล์ SQL จากเครื่องพัฒนา อัปโหลดไฟล์ ZIP ใน File Manager แล้วแตกไฟล์อัตโนมัติ พร้อมดีพลอยขึ้นโหนด PHP 8.2/8.3 อย่างปลอดภัย',
    summaryEn:
      'Export your local SQL dump from Database Manager, upload your compressed archive in File Manager, and deploy using the bundled PHP 8.2 Node Agent.',
  },
  {
    id: 'kb-quota',
    categoryTh: 'พื้นที่จัดเก็บรวม',
    categoryEn: 'Unified 652 GB Storage',
    titleTh: 'การจัดสรรพื้นที่รวมขนาดใหญ่ 652 GB บนโหนดหลักโดยไม่แบ่งแพ็กเกจ',
    titleEn: 'Maximized 652 GB pooled NVMe allocation on the primary node',
    summaryTh:
      'ระบบรวมพื้นที่ดิสก์คงเหลือทั้งหมด 652 GB บนโหนดหลักเข้าเป็นพูลเดียว ทำให้ทุกบัญชีใช้งานพื้นที่ได้เต็มประสิทธิภาพสูงสุดโดยไม่มีข้อจำกัดแพ็กเกจย่อย',
    summaryEn:
      'Full 652 GB NVMe capacity on the primary node is consolidated into a single unified pool so every workspace accesses maximum storage without package tiers.',
  },
];

const FAQS = [
  {
    qTh: 'พื้นที่โฮสติ้ง 652 GB ทำงานอย่างไรเมื่อไม่มีการแบ่งแพ็กเกจ?',
    qEn: 'How does unified 652 GB hosting work without tiered packages?',
    aTh: 'ระบบรวมพื้นที่ดิสก์ NVMe ทั้งหมด 652 GB บนโหนดหลัก (Bangkok node-01) เข้าด้วยกัน และจัดสรรพื้นที่ว่างสูงสุดให้บัญชีของคุณอัตโนมัติพร้อม File Manager, MySQL และ Let’s Encrypt SSL ครบชุด',
    aEn: 'The control plane allocates the full 652 GB NVMe capacity on the primary Bangkok node (node-01) into one unified pool and provisions accounts with File Manager, MySQL, DNS sync, and Let’s Encrypt SSL without package tiers.',
  },
  {
    qTh: 'Node Scheduler จัดสรรทรัพยากรบนโหนดอย่างไร?',
    qEn: 'How does the Node Scheduler manage resource placement?',
    aTh: 'ระบบจะประเมินสถานะออนไลน์ โหมดบำรุงรักษา พื้นที่ดิสก์คงเหลือ หน่วยความจำ RAM คงเหลือ โควตาบัญชี โหลด CPU และค่าน้ำหนักก่อนจองทรัพยากรแบบ Atomic',
    aEn: 'Every provisioning request evaluates node availability, maintenance status, available disk, available RAM, active account capacity, CPU load, and node weight before reserving resources.',
  },
  {
    qTh: 'Cloudflare API Token ถูกส่งมายังเบราว์เซอร์ของลูกค้าหรือไม่?',
    qEn: 'Are Cloudflare API tokens exposed to customer browsers?',
    aTh: 'ไม่เคยถูกส่งออกไปยังฝั่งเบราว์เซอร์ โทเค็นทั้งหมดถูกเข้ารหัสฝั่งเซิร์ฟเวอร์ด้วย AES-256-GCM และการเรียก Cloudflare DNS API v4 ทั้งหมดทำงานผ่าน Backend ที่ยืนยันสิทธิ์แล้วเท่านั้น',
    aEn: 'Never. Cloudflare tokens are encrypted on the server using AES-256-GCM and all DNS API v4 mutations execute exclusively through authenticated server routes.',
  },
  {
    qTh: 'สามารถดาวน์โหลดระบบไปติดตั้งบน XAMPP หรือ Ubuntu VPS ของตัวเองได้ไหม?',
    qEn: 'Can I self-host NOVA on my own XAMPP or Ubuntu VPS server?',
    aTh: 'ได้ครับ คุณสามารถดาวน์โหลดชุด PHP 8.2+ / MySQL Schema, Web Installer, เทมเพลต Nginx/Apache และ Linux Node Agent ได้โดยตรงจากหน้าเว็บนี้',
    aEn: 'Yes. You can download the complete PHP 8.2+ / MySQL schema, Web Installer, Nginx/Apache templates, and Linux Node Agent bundle directly from the platform.',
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
  const [openFaq, setOpenFaq] = useState<number | null>(0);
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
    <div className="nova-console nova-home min-h-screen bg-slate-50 text-slate-900 dark:bg-[#090B10] dark:text-slate-100">
      {/* Strict 3-Zone Top Navigation Contract */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-[#090B10]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-[76px] flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-400 to-indigo-600 text-lg font-bold text-white shadow-lg shadow-indigo-950/40">N</span>
            <span>
              <span className="block leading-4 tracking-wide">NOVA</span>
              <span className="mt-1 block text-[8px] uppercase tracking-[0.2em] text-slate-400">Hosting Platform</span>
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#storage-pool" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'พื้นที่รวม', 'Storage Pool')}
            </a>
            <a href="#domains" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'โดเมน', 'Domains')}
            </a>
            <a href="#infrastructure" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'โครงสร้างพื้นฐาน', 'Infrastructure')}
            </a>
            <a href="#docs" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'คู่มือ', 'Docs')}
            </a>
            <a href="#support" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'ช่วยเหลือ', 'Support')}
            </a>
          </nav>

          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={onOpenPortal}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
              >
                {t(lang, 'เปิดพอร์ทัล', 'Open Portal')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
              >
                {t(lang, 'เข้าสู่ระบบลูกค้า', 'Client Portal')}
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="max-w-7xl mx-auto px-6 pt-8 pb-10 lg:pt-12 lg:pb-14">
          <div className="relative isolate overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-br from-[#111a2b] via-[#0d1525] to-[#090d18] p-5 shadow-2xl shadow-black/20 sm:p-8 lg:p-10">
            <div className="pointer-events-none absolute -right-24 -top-32 h-72 w-72 rounded-full bg-indigo-500/10 blur-3xl" />
            <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <div className="mb-5 inline-flex w-fit flex-wrap items-center gap-2.5 rounded-full border border-indigo-400/20 bg-indigo-400/10 px-3 py-2 text-[11px] font-semibold tracking-wide text-indigo-200">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-300" aria-hidden="true" />
                <span>{t(lang, 'Control Plane หลายโหนด', 'Multi-Node Control Plane')}</span>
                <span aria-hidden="true">·</span>
                <span>Cloudflare DNS API v4</span>
                <span aria-hidden="true">·</span>
                <span>{t(lang, 'พื้นที่รวมทุกโหนดสูงสุด', 'Unified Storage Pool')}</span>
              </div>

              <h1
                className="font-display font-bold tracking-tight text-slate-950 dark:text-white leading-[1.05] max-w-2xl"
                style={{ fontSize: 'clamp(2.35rem, 4.7vw, 4.25rem)', textWrap: 'balance' }}
              >
                {t(
                  lang,
                  'เว็บโฮสติ้งโหนดเดียวพื้นที่เต็มพิกัด 652 GB',
                  'Single-node NVMe hosting with 652 GB unified space.'
                )}
              </h1>

              <p className="mt-5 text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
                {t(
                  lang,
                  'เปิดใช้งานบัญชีโฮสติ้งบนโหนดหลักแยกส่วนอย่างปลอดภัยโดยไม่แบ่งแพ็กเกจ รวมพื้นที่ NVMe ขนาด 652 GB บนโหนดเดียวเต็มประสิทธิภาพ พร้อมระบบจัดสรรอัตโนมัติ File Manager ฐานข้อมูล MySQL ใบรับรอง Let’s Encrypt SSL และ Cloudflare DNS',
                  'Provision isolated hosting workspaces without restrictive package tiers—unlocking a unified 652 GB NVMe pool on a single high-capacity node with automated scheduling, File Manager, MySQL, Let’s Encrypt SSL, and Cloudflare DNS.'
                )}
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onLaunchHosting}
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-blue-600 text-white text-sm font-semibold shadow-lg shadow-indigo-950/30 hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  {t(lang, 'เปิดใช้งานพื้นที่โฮสติ้ง', 'Launch Hosting Workspace')}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#domains"
                  className="px-5 py-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0"
                >
                  {t(lang, 'ค้นหาโดเมน', 'Search Domains')}
                </a>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label={isDark ? t(lang, 'สลับเป็นโหมดสว่าง', 'Switch to light theme') : t(lang, 'สลับเป็นโหมดมืด', 'Switch to dark theme')}
                  className="inline-flex items-center gap-2 px-3.5 py-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  <span>{isDark ? t(lang, 'สว่าง', 'Light') : t(lang, 'มืด', 'Dark')}</span>
                </button>
                <div
                  className="inline-flex items-center p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] text-xs"
                  role="group"
                  aria-label={t(lang, 'เลือกภาษา', 'Select language')}
                >
                  <Languages className="w-3.5 h-3.5 text-slate-400 mx-1.5 shrink-0" />
                  <button
                    type="button"
                    onClick={() => onToggleLang('th')}
                    className={`px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      lang === 'th'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    ไทย
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleLang('en')}
                    className={`px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      lang === 'en'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    EN
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-72 sm:h-80 lg:h-full min-h-[380px] rounded-2xl overflow-hidden border border-slate-700 bg-slate-900 shadow-xl shadow-black/30">
                <SmartImage
                  src="/src/assets/images/hero_nova_datacenter_1795977210707.jpg"
                  alt={t(
                    lang,
                    'ทางเดินตู้แร็คเซิร์ฟเวอร์ดาต้าเซ็นเตอร์ Tier-4 ของ NOVA Hosting',
                    'NOVA Hosting flagship Tier-4 multi-node data center corridor'
                  )}
                  className="w-full h-full object-cover"
                />
                <div className="absolute left-4 top-4 z-10 inline-flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/70 px-3 py-2 text-[11px] font-medium text-white backdrop-blur-md">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      storagePool
                        ? storagePool.onlineNodesCount > 0
                          ? 'bg-emerald-400'
                          : 'bg-amber-400'
                        : 'bg-indigo-300'
                    }`}
                    aria-hidden="true"
                  />
                  {storagePool
                    ? t(
                        lang,
                        `${storagePool.onlineNodesCount} โหนดออนไลน์`,
                        `${storagePool.onlineNodesCount} ${storagePool.onlineNodesCount === 1 ? 'node' : 'nodes'} online`
                      )
                    : t(lang, 'ภาพรวมโครงสร้างพื้นฐาน', 'Infrastructure overview')}
                </div>
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent flex items-end p-6 sm:p-7">
                  <div>
                    <p className="text-xs font-mono text-blue-300">Bangkok · ap-southeast-1 · node-01 (652 GB NVMe)</p>
                    <p className="text-sm sm:text-base font-medium text-white mt-1.5">
                      {t(
                        lang,
                        'คอนเทนเนอร์ผู้เช่าแยกส่วนพร้อม PHP-FPM 8.2/8.3 และสตอเรจ NVMe 652 GB',
                        'Isolated tenant containers with PHP-FPM 8.2/8.3 and unified 652 GB NVMe storage.'
                      )}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column Consolidated Storage, vRAM & Architecture Strip */}
          <div id="storage-pool" className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-indigo-500 bg-white dark:bg-[#111622] p-4 shadow-sm">
              <p className="font-mono text-xl sm:text-2xl font-semibold text-slate-950 dark:text-white tabular-nums">
                {storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} / ${Math.round(storagePool.totalClusterDiskMb / 1024)} GB` : '652 / 652 GB'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t(lang, 'พื้นที่ NVMe ว่างพร้อมใช้บนโหนดหลัก', 'Available Primary Node NVMe Space')}
              </p>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-indigo-500 bg-white dark:bg-[#111622] p-4 shadow-sm">
              <p className="font-mono text-xl sm:text-2xl font-semibold text-slate-950 dark:text-white tabular-nums">
                {storagePool
                  ? `${Math.round((storagePool.totalClusterRamMb + storagePool.totalClusterVramMb) / 1024)} GB`
                  : '76 GB'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {storagePool
                  ? t(
                      lang,
                      `หน่วยความจำรวม (${Math.round(storagePool.totalClusterRamMb / 1024)} GB RAM + ${Math.round(storagePool.totalClusterVramMb / 1024)} GB vRAM)`,
                      `RAM + vRAM (${Math.round(storagePool.totalClusterRamMb / 1024)} GB + ${Math.round(storagePool.totalClusterVramMb / 1024)} GB)`
                    )
                  : t(lang, 'หน่วยความจำรวม (12 GB RAM + 64 GB vRAM)', 'RAM + vRAM (12 GB + 64 GB)')}
              </p>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-indigo-500 bg-white dark:bg-[#111622] p-4 shadow-sm">
              <p className="font-mono text-xl sm:text-2xl font-semibold text-slate-950 dark:text-white tabular-nums">
                {storagePool ? `${storagePool.onlineNodesCount} ${t(lang, 'โหนดหลัก', storagePool.onlineNodesCount === 1 ? 'Node' : 'Nodes')}` : '1 Node'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t(lang, 'รวมพื้นที่เดียว 652 GB ไม่แบ่งแพ็กเกจ', '652 GB Single-Node Unified Pool')}
              </p>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-indigo-500 bg-white dark:bg-[#111622] p-4 shadow-sm">
              <p className="font-mono text-xl sm:text-2xl font-semibold text-slate-950 dark:text-white tabular-nums">PHP 8.2 / 8.3</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t(lang, 'รองรับทั้ง XAMPP และ Ubuntu Production', 'XAMPP & Ubuntu Production Bundle')}
              </p>
            </div>
          </div>

          {storagePool && storagePool.nodes.length > 0 && (
            <div className="mt-6 border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-3">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {t(lang, 'พูลพื้นที่ 652 GB & หน่วยความจำ vRAM บนโหนดหลัก', 'Unified 652 GB NVMe & vRAM Node Pool')}
                </span>
                <span className="font-mono text-slate-500 tabular-nums">
                  NVMe: {Math.round(storagePool.availableClusterDiskMb / 1024)}/{Math.round(storagePool.totalClusterDiskMb / 1024)} GB {t(lang, 'ว่าง', 'Free')} · vRAM: {Math.round(storagePool.availableClusterVramMb / 1024)}/{Math.round(storagePool.totalClusterVramMb / 1024)} GB {t(lang, 'ว่าง', 'Free')}
                </span>
              </div>
              <div className={`grid grid-cols-1 ${storagePool.nodes.length > 1 ? 'md:grid-cols-3' : ''} gap-3`}>
                {storagePool.nodes.map((node) => {
                  const freeGb = Math.round(node.free_disk_mb / 1024);
                  const totalGb = Math.round(node.total_disk_mb / 1024);
                  const usedPct = node.total_disk_mb > 0 ? Math.min(100, Math.round((node.used_disk_mb / node.total_disk_mb) * 100)) : 0;
                  const totalMemGb = Math.round((node.total_ram_mb + node.vram_mb) / 1024);
                  const freeMemGb = Math.round((Math.max(0, node.total_ram_mb - node.used_ram_mb) + Math.max(0, node.vram_mb - node.used_vram_mb)) / 1024);
                  const memUsedPct =
                    node.total_ram_mb + node.vram_mb > 0
                      ? Math.min(100, Math.round(((node.used_ram_mb + node.used_vram_mb) / (node.total_ram_mb + node.vram_mb)) * 100))
                      : 0;
                  return (
                    <div key={node.id} className="border border-slate-200 dark:border-slate-800/80 rounded-lg px-4 py-3 bg-slate-50/70 dark:bg-[#090B10] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                        <span className="font-semibold text-slate-900 dark:text-white">{node.node_code} · {node.name} · {node.region}</span>
                        <span className="text-emerald-500 tabular-nums">NVMe {freeGb}/{totalGb} GB · RAM+vRAM {freeMemGb}/{totalMemGb} GB</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] font-mono text-slate-500">
                        <div>
                          <div className="flex justify-between mb-1">
                            <span>NVMe Storage</span>
                            <span className="tabular-nums">{usedPct}% used</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div className="h-full bg-blue-600 rounded-full" style={{ width: `${usedPct}%` }} />
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between mb-1">
                            <span>RAM ({Math.round(node.total_ram_mb / 1024)} GB) + vRAM ({Math.round(node.vram_mb / 1024)} GB)</span>
                            <span className="tabular-nums">{memUsedPct}% used</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${memUsedPct}%` }} />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </div>
        </section>

        {/* Domain Search Section */}
        <section id="domains" className="border-y border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D111A] py-10">
          <div className="max-w-7xl mx-auto px-6">
            <div className="max-w-3xl">
              <h2 className="font-display text-2xl lg:text-3xl font-bold text-slate-950 dark:text-white">
                {t(lang, 'ตรวจสอบความพร้อมโดเมนผ่าน DNS จริง', 'Check domain availability via live DNS lookup')}
              </h2>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                {t(
                  lang,
                  'ตรวจสอบสถานะโดเมน .com, .net, .org, .xyz, .site, .online และ .io ก่อนเชื่อมต่อเข้ากับโหนดโฮสติ้งของคุณ',
                  'Verify whether a domain is available across .com, .net, .org, .xyz, .site, .online, and .io before connecting it to your hosting node.'
                )}
              </p>
            </div>

            <form onSubmit={handleDomainSearch} className="mt-5 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={domainQuery}
                  onChange={(e) => setDomainQuery(e.target.value)}
                  placeholder={t(lang, 'พิมพ์ชื่อโดเมนหรือแบรนด์ (เช่น myproject.com)', 'Enter domain or brand name (e.g. myproject.com)')}
                  aria-label={t(lang, 'ช่องค้นหาโดเมน', 'Domain search input')}
                  className="w-full pl-10 pr-4 py-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={searchingDomain}
                className="px-6 py-3 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {searchingDomain ? t(lang, 'กำลังตรวจสอบ DNS...', 'Checking DNS...') : t(lang, 'ค้นหาโดเมน', 'Search Domain')}
              </button>
            </form>

            {domainResults && (
              <div className="mt-5 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-50 dark:bg-[#090B10]">
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {domainResults.map((r) => (
                    <div key={r.domain} className="px-4 py-3 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="font-mono text-sm font-semibold text-slate-900 dark:text-white">{r.domain}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {translateDomainReason(r.reason, r.available, lang)}
                        </p>
                      </div>
                      <div className="flex items-center gap-4">
                        <span
                          className={`text-xs font-medium ${
                            r.available ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {r.available
                            ? t(lang, 'ว่างพร้อมใช้', 'Available')
                            : t(lang, 'มีผู้ใช้งาน / ภายนอก', 'In Use / External')}
                        </span>
                        {r.priceThb > 0 && (
                          <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                            {t(lang, `${r.priceThb} บาท/ปี`, `THB ${r.priceThb}/yr`)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenAuth('register')}
                          className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-white dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                        >
                          {t(lang, 'เชื่อมต่อโดเมน', 'Connect Domain')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Infrastructure & Security Showcase */}
        <section id="infrastructure" className="border-b border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-[#090B10] py-12 lg:py-14">
          <div className="max-w-7xl mx-auto px-6 space-y-12">
            {/* Showcase 1: Multi-Node Cluster Mesh */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-6">
                <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950">
                  <SmartImage
                    src="/src/assets/images/cluster_multinode_mesh_1795977210613.jpg"
                    alt={t(
                      lang,
                      'ภาพจำลองสถาปัตยกรรมคลัสเตอร์ประมวลผลหลายโหนดของ NOVA',
                      'Architectural isometric multi-node compute cluster connecting to central control plane'
                    )}
                    className="w-full h-auto object-cover"
                  />
                </div>
              </div>
              <div className="lg:col-span-6 space-y-5">
                <h2 className="font-display text-2xl lg:text-3xl font-bold text-slate-950 dark:text-white">
                  {t(
                    lang,
                    'Control Plane กลางพร้อมระบบจัดสรรงานหลายโหนด',
                    'Central Control Plane with Multi-Node Scheduling'
                  )}
                </h2>
                <p className="text-sm lg:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t(
                    lang,
                    'ฐานข้อมูล Control Plane และระบบบิลลิ่งแยกขาดจากการรันโค้ด PHP ของลูกค้า เมื่อมีการสร้างเว็บไซต์ Node Scheduler จะให้คะแนนโหนดที่ออนไลน์ทั้งหมดจาก 8 ปัจจัย จองพื้นที่ดิสก์และ RAM แบบ Atomic และส่งคำสั่งที่ลงนามแล้วไปยัง Linux Node Agent',
                    'Control Plane databases and billing never execute tenant PHP code. When a customer provisions a site, the Node Scheduler scores every online node across 8 operational factors, reserves disk and RAM atomically, and dispatches signed instructions to the Linux Node Agent.'
                  )}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/70 dark:bg-[#111622]">
                    <Server className="w-4 h-4 text-blue-600 mb-2" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t(lang, '01. รายงานสถานะโหนดสด', '01. Node Heartbeats')}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {t(
                        lang,
                        'ติดตามค่า CPU, RAM, ดิสก์ และสถานะ Nginx/PHP-FPM/MySQL ผ่านการลงนาม HMAC-SHA256',
                        'Live CPU, RAM, disk, and service telemetry via HMAC-SHA256 signed agent heartbeats.'
                      )}
                    </p>
                  </div>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/70 dark:bg-[#111622]">
                    <Globe className="w-4 h-4 text-blue-600 mb-2" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t(lang, '02. ซิงก์ Cloudflare DNS', '02. Cloudflare DNS Sync')}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {t(
                        lang,
                        'จัดการ Record A, AAAA, CNAME, MX, TXT, NS, SRV, CAA พร้อมตรวจการกระจาย DNS จริง',
                        'Manage A, AAAA, CNAME, MX, TXT, NS, SRV, and CAA records with proxy status and propagation checks.'
                      )}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Showcase 2: Edge DNS & Optical Fiber Backbone */}
            <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111622]">
              <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
                <div className="lg:col-span-5 p-7 sm:p-9 flex flex-col justify-center space-y-4">
                  <div className="inline-flex items-center gap-2 text-xs font-mono text-blue-600 dark:text-blue-400">
                    <Network className="w-4 h-4" />
                    <span>CLOUDFLARE API V4 &amp; ANYCAST ROUTING</span>
                  </div>
                  <h3 className="font-display text-xl lg:text-2xl font-bold text-slate-950 dark:text-white">
                    {t(
                      lang,
                      'โครงข่าย Edge DNS และการตรวจสอบค่า DNS อัตโนมัติ',
                      'Optical Edge Backbone & Live DNS Verification'
                    )}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {t(
                      lang,
                      'เมื่อย้ายบัญชีโฮสติ้งข้ามโหนด ระบบ Control Plane สามารถอัปเดต A Record ของโดเมนที่เกี่ยวข้องให้อัตโนมัติ พร้อมตรวจสอบการยืนยัน TXT Record และ Propagation ข้ามเครือข่ายทั่วโลก',
                      'When accounts migrate across nodes, the Control Plane automatically reconciles matching A records, validates _nova-verify TXT records, and checks public DNS propagation.'
                    )}
                  </p>
                </div>
                <div className="lg:col-span-7 relative min-h-[240px]">
                  <SmartImage
                    src="/src/assets/images/edge_dns_backbone_1795977211518.jpg"
                    alt={t(
                      lang,
                      'สวิตช์เครือข่ายความเร็วสูงพร้อมสายไฟเบอร์ออปติกเชื่อมต่อ Edge DNS',
                      'High-density enterprise edge switches with combed fiber-optic patch cables'
                    )}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>

            {/* Showcase 3: Hardened Tenant Isolation & Security */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-6 space-y-5 order-2 lg:order-1">
                <h2 className="font-display text-2xl lg:text-3xl font-bold text-slate-950 dark:text-white">
                  {t(
                    lang,
                    'การแยกขอบเขตผู้เช่าและความปลอดภัยระดับองค์กร',
                    'Hardened Tenant Isolation & Security Boundaries'
                  )}
                </h2>
                <p className="text-sm lg:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t(
                    lang,
                    'ทุกไดเรกทอรีของลูกค้าถูกจำกัดขอบเขตด้วย Canonical Path Resolution ป้องกันการทะลุผ่าน Symlink, ตรวจสอบนามสกุลไฟล์ที่อัปโหลด และป้องกัน ZIP Bomb ส่วน Node Agent จะอนุญาตเฉพาะคำสั่งใน Allowlist ที่กำหนดไว้เท่านั้น',
                    'Every tenant directory is confined via strict canonical path resolution, upload allowlisting, and ZIP bomb checks. Node Agents enforce an explicit action allowlist—never arbitrary shell strings—and prohibit root web execution or 777 permissions.'
                  )}
                </p>
                <div className="space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>
                      {t(
                        lang,
                        'ตรวจสอบสิทธิ์ความเป็นเจ้าของทุกคำขอ Hosting, ไฟล์, ฐานข้อมูล, DNS และ Backup',
                        'Ownership verification on every hosting, file, database, DNS, and backup API call'
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Cpu className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>
                      {t(
                        lang,
                        'Rollback อัตโนมัติทันทีหากขั้นตอนสร้างโฟลเดอร์ Virtual Host หรือ DNS ล้มเหลว',
                        'Atomic provisioning rollback if directory, virtual host, or DNS allocation fails'
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>
                      {t(
                        lang,
                        'ดาวน์โหลดชุดติดตั้ง PHP 8.2+ / MySQL Schema และสคริปต์ Ubuntu ได้ทันที',
                        'Downloadable PHP 8.2+ / MySQL schema & Ubuntu deployment scripts'
                      )}
                    </span>
                  </div>
                </div>
                <div className="pt-2">
                  <a
                    href="/api/public/php-bundle"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    {t(
                      lang,
                      'ดาวน์โหลดชุด PHP 8.2+ / MySQL Control Plane Bundle (.zip)',
                      'Download PHP 8.2+ / MySQL Control Plane Bundle (.zip)'
                    )}
                  </a>
                </div>
              </div>
              <div className="lg:col-span-6 order-1 lg:order-2">
                <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950">
                  <SmartImage
                    src="/src/assets/images/security_vault_isolation_1795977211402.jpg"
                    alt={t(
                      lang,
                      'อุปกรณ์ฮาร์ดแวร์ความปลอดภัยและการจัดเรียงสายไฟเบอร์ออปติกในตู้แร็ค',
                      'Enterprise cryptographic security appliance and braided fiber-optic cables'
                    )}
                    className="w-full h-auto object-cover"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Customer Outcomes */}
        <section className="max-w-7xl mx-auto px-6 py-10">
          <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            {t(lang, 'ประสบการณ์ใช้งานจริงบนระบบโปรดักชันของ NOVA', 'Production Deployments on NOVA')}
          </h2>
          <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622]">
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {t(
                  lang,
                  '“การย้ายเว็บไซต์ WordPress ของลูกค้า 14 เว็บจาก cPanel เดิมมาอยู่บน NOVA 652 GB NVMe ช่วยลดเวลา TTFB จาก 620 ms เหลือเพียง 145 ms และรวมการจัดการ Cloudflare DNS ไว้ในที่เดียว”',
                  '“Moving 14 client WordPress sites from shared cPanel to NOVA 652 GB NVMe cut our TTFB from 620 ms to 145 ms and centralized Cloudflare DNS updates in one portal.”'
                )}
              </p>
              <p className="mt-4 text-xs font-semibold text-slate-900 dark:text-white">
                {t(lang, 'ณัฐพงศ์ ชัยวัฒน์ · หัวหน้าวิศวกร, Siam Digital Craft', 'Nattapong Chaiyawat · Lead Engineer, Siam Digital Craft')}
              </p>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-6 bg-white dark:bg-[#111622]">
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {t(
                  lang,
                  '“ห้องแล็บมหาวิทยาลัยของเราต้องการพื้นที่ PHP 8.2 แยกส่วน 40 บัญชีสำหรับโปรเจกต์นักศึกษา ระบบจัดสรรทรัพยากรอัตโนมัติช่วยเปิดบัญชีทั้งหมดบนโหนด 652 GB ได้โดยไม่ต้องแก้ vhost ด้วยมือ”',
                  '“Our university lab needed 40 isolated PHP 8.2 sandboxes for student projects. Automated provisioning completed the entire batch on the 652 GB node without manual vhost edits.”'
                )}
              </p>
              <p className="mt-4 text-xs font-semibold text-slate-900 dark:text-white">
                {t(lang, 'ดร. พิมพ์ชนก ศรีใส · ผู้ประสานงานระบบ, KMUTT Web Lab', 'Dr. Pimchanok Srisai · Systems Coordinator, KMUTT Web Lab')}
              </p>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-6 bg-white dark:bg-[#111622]">
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {t(
                  lang,
                  '“ทีมของเราพัฒนาบน Windows XAMPP แล้วนำขึ้นโหนด Ubuntu จริงได้อย่างราบรื่น พร้อมระบบสำรองไฟล์ ZIP ที่ตรวจ SHA-256 และออก Let’s Encrypt SSL ให้อัตโนมัติ”',
                  '“We prototype locally on Windows XAMPP and promote releases cleanly to Ubuntu nodes with SHA-256 verified ZIP backups and Let’s Encrypt automation.”'
                )}
              </p>
              <p className="mt-4 text-xs font-semibold text-slate-900 dark:text-white">
                {t(lang, 'อาทิตย์ วงศ์วาณิช · ผู้ก่อตั้ง, KlongCommerce Co., Ltd.', 'Arthit Vongvanich · Founder, KlongCommerce Co., Ltd.')}
              </p>
            </div>
          </div>
        </section>

        {/* Knowledge Base & FAQ */}
        <section id="docs" className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D111A] py-10">
          <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-6">
              <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
                {t(lang, 'คลังความรู้และคู่มือการใช้งาน', 'Knowledge Base')}
              </h2>
              <div className="mt-6 space-y-4">
                {KB_ARTICLES.map((art) => (
                  <article key={art.id} className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50 dark:bg-[#111622]">
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                      {lang === 'th' ? art.categoryTh : art.categoryEn}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-950 dark:text-white mt-1">
                      {lang === 'th' ? art.titleTh : art.titleEn}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                      {lang === 'th' ? art.summaryTh : art.summaryEn}
                    </p>
                  </article>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6">
              <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
                {t(lang, 'คำถามที่พบบ่อย (FAQ)', 'Frequently Asked Questions')}
              </h2>
              <div className="mt-6 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50 dark:bg-[#111622]">
                {FAQS.map((item, idx) => {
                  const qText = lang === 'th' ? item.qTh : item.qEn;
                  const aText = lang === 'th' ? item.aTh : item.aEn;
                  return (
                    <div key={item.qEn} className="p-4">
                      <button
                        type="button"
                        onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                        aria-expanded={openFaq === idx}
                        className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold text-slate-950 dark:text-white"
                      >
                        <span>{qText}</span>
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 transition-transform ${openFaq === idx ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {openFaq === idx && (
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{aText}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* About & Contact */}
        <section id="support" className="max-w-7xl mx-auto px-6 py-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-6">
              <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
                {t(lang, 'เกี่ยวกับ NOVA Hosting', 'About NOVA Hosting')}
              </h2>
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {t(
                  lang,
                  'NOVA Hosting ถูกพัฒนาขึ้นเพื่อให้นักพัฒนา เอเจนซี่ และผู้ให้บริการโฮสติ้งเป็นเจ้าของโครงสร้างพื้นฐานโหนดขนาดใหญ่ 652 GB อย่างเต็มรูปแบบ ผสาน Control Plane ที่ทำงานบน PHP 8.2+ / MySQL เข้ากับคอนเทนเนอร์ Linux แยกส่วน การจัดการ Cloudflare DNS อัตโนมัติ และระบบบิลลิ่งที่โปร่งใส',
                  'NOVA Hosting was engineered to give developers, agencies, and hosting operators full ownership of a unified 652 GB NVMe server node—combining a PHP 8.2+ / MySQL control plane with isolated Linux tenant containers, Cloudflare DNS automation, and transparent billing.'
                )}
              </p>
              <div className="mt-6 grid grid-cols-2 gap-4 text-xs text-slate-600 dark:text-slate-400">
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {t(lang, 'ภูมิภาค Control Plane', 'Control Plane Region')}
                  </p>
                  <p className="mt-1 font-mono">Bangkok · ap-southeast-1</p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {t(lang, 'ทีมวิศวกรรมดูแลระบบ', 'Engineering Desk')}
                  </p>
                  <p className="mt-1 font-mono">noc@novahost.cloud</p>
                </div>
              </div>
            </div>

            <form
              onSubmit={handleContactSubmit}
              className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-xl p-6 bg-white dark:bg-[#111622] space-y-4"
            >
              <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                {t(lang, 'ติดต่อทีมวิศวกร', 'Contact Engineering')}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t(lang, 'ชื่อ - นามสกุล', 'Full Name')}
                  </label>
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t(lang, 'อีเมล', 'Email')}
                  </label>
                  <input
                    type="email"
                    required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {t(lang, 'ข้อความ', 'Message')}
                </label>
                <textarea
                  rows={3}
                  required
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={sendingContact}
                className="px-5 py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                {sendingContact ? t(lang, 'กำลังส่ง...', 'Sending...') : t(lang, 'ส่งข้อความสอบถาม', 'Send Inquiry')}
              </button>
            </form>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800/80 py-8 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p>
            © {new Date().getFullYear()} NOVA Public Web Hosting Platform.{' '}
            {t(lang, 'ระบบ Control Plane พื้นที่ 652 GB NVMe', '652 GB NVMe Hosting Control Plane.')}
          </p>
          <div className="flex flex-wrap items-center gap-5">
            <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-slate-900 dark:hover:text-white">
              {t(lang, 'ข้อกำหนดการใช้งาน', 'Terms of Service')}
            </button>
            <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-slate-900 dark:hover:text-white">
              {t(lang, 'นโยบายความเป็นส่วนตัว', 'Privacy Policy')}
            </button>
            <button type="button" onClick={() => onOpenAuth('admin')} className="hover:text-slate-900 dark:hover:text-white">
              {t(lang, 'คอนโซลผู้ดูแลระบบ', 'Admin Console')}
            </button>
          </div>
        </div>
      </footer>

      {legalModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              {legalModal === 'terms'
                ? t(lang, 'ข้อกำหนดการใช้งาน', 'Terms of Service')
                : t(lang, 'นโยบายความเป็นส่วนตัว', 'Privacy Policy')}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {legalModal === 'terms'
                ? t(
                    lang,
                    'NOVA Hosting บังคับใช้โควตาทรัพยากรอย่างเคร่งครัด ห้ามเผยแพร่มัลแวร์ ฟิชชิง การโจมตีเครือข่าย หรือการเข้าถึงข้อมูลข้ามบัญชีผู้เช่า บัญชี Free และ Premium ถูกแยกขอบเขตในแต่ละคอนเทนเนอร์และอาจถูกระงับอัตโนมัติหากละเมิดนโยบาย',
                    'NOVA Hosting enforces strict tenant resource quotas, prohibits malware distribution, phishing, outbound abuse, and unauthorized cross-tenant access. Free and Premium accounts are isolated per container and subject to automated suspension on policy violation.'
                  )
                : t(
                    lang,
                    'ข้อมูลรับรองบัญชีถูกแฮชและใส่ Salt ฝั่งเซิร์ฟเวอร์ โทเค็น DNS API ถูกเข้ารหัสด้วย AES-256-GCM และจะไม่ถูกส่งมายังเบราว์เซอร์ของผู้ใช้ บันทึกการเข้าถึงและการล็อกอินจะจัดเก็บเพื่อตรวจสอบความปลอดภัยและจำกัดอัตราการเข้าถึงเท่านั้น',
                    'Account credentials are salted and hashed server-side. DNS API tokens are encrypted at rest with AES-256-GCM and never transmitted to client browsers. Access logs and login attempts are retained solely for security auditing and rate limiting.'
                  )}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold"
              >
                {t(lang, 'ปิดหน้าต่าง', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
