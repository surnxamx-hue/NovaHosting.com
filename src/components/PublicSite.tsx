import { useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Check, ChevronDown, Globe2, HardDrive, LayoutDashboard, LockKeyhole, Menu, Search, Server, ShieldCheck, X } from 'lucide-react';
import type { StoragePoolSummary, User } from '../types';
import { apiRequest } from '../api/client';
import { type Locale, t, translateDomainReason } from '../i18n/translations';

interface DomainResult {
  domain: string;
  available: boolean;
  reason: string;
  priceThb: number;
}

const features = [
  { icon: LayoutDashboard, th: 'จัดการเว็บไซต์ในที่เดียว', en: 'Websites in one place', descTh: 'ดูแลเว็บไซต์และการตั้งค่าผ่านพอร์ทัล NOVA', descEn: 'Manage your websites and settings from the NOVA portal.' },
  { icon: HardDrive, th: 'ไฟล์และฐานข้อมูล', en: 'Files and databases', descTh: 'เข้าถึงเครื่องมือจัดการไฟล์และฐานข้อมูลจากบัญชีของคุณ', descEn: 'Access file and database management tools from your account.' },
  { icon: Globe2, th: 'โดเมนและ DNS', en: 'Domains and DNS', descTh: 'จัดการโดเมนและ DNS ผ่านเครื่องมือที่เชื่อมต่อไว้', descEn: 'Manage domains and DNS through the connected tools.' },
  { icon: ShieldCheck, th: 'เครื่องมือความปลอดภัย', en: 'Security tools', descTh: 'ตรวจสอบและจัดการการตั้งค่าความปลอดภัยที่มีให้ใช้งาน', descEn: 'Review and manage the security settings available to your account.' },
];

export function PublicSite({
  storagePool, user, isDark, lang, onToggleTheme, onToggleLang, onOpenAuth, onLaunchHosting, onOpenPortal, onNotify,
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
  const [menuOpen, setMenuOpen] = useState(false);

  async function handleDomainSearch(e: FormEvent) {
    e.preventDefault();
    if (!domainQuery.trim()) return;
    setSearchingDomain(true);
    try {
      const res = await apiRequest<{ results: DomainResult[] }>(`/domains/search?q=${encodeURIComponent(domainQuery.trim())}`);
      setDomainResults(res.results);
    } catch (err) {
      onNotify('error', t(lang, 'ตรวจสอบโดเมนไม่สำเร็จ', 'Domain check failed'), err instanceof Error ? err.message : t(lang, 'ไม่สามารถตรวจสอบโดเมนได้', 'Unable to check this domain.'));
    } finally {
      setSearchingDomain(false);
    }
  }

  const nav = [
    { href: '#features', th: 'ความสามารถ', en: 'Features' },
    { href: '#how-it-works', th: 'เริ่มต้นใช้งาน', en: 'How it works' },
    { href: '#domains', th: 'โดเมน', en: 'Domains' },
  ];

  return (
    <div className="min-h-screen overflow-hidden bg-[#080d17] text-slate-100 selection:bg-cyan-300/30">
      <div className="pointer-events-none fixed inset-0 -z-0" aria-hidden="true">
        <div className="absolute -top-48 left-1/2 h-[34rem] w-[58rem] -translate-x-1/2 rounded-full bg-cyan-500/[0.09] blur-[130px]" />
        <div className="absolute right-[-16rem] top-[38rem] h-[28rem] w-[28rem] rounded-full bg-blue-600/[0.10] blur-[120px]" />
        <div className="absolute inset-0 opacity-[0.12]" style={{ backgroundImage: 'linear-gradient(rgba(148,163,184,.12) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,.12) 1px, transparent 1px)', backgroundSize: '56px 56px', maskImage: 'linear-gradient(to bottom, black, transparent 78%)' }} />
      </div>

      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#080d17]/85 backdrop-blur-2xl">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <a href="#top" aria-label="NOVA home" className="flex shrink-0 items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-cyan-300/25 bg-cyan-300/10 text-sm font-black tracking-tight text-cyan-200">N</span>
            <span className="text-[17px] font-bold tracking-[0.16em] text-white">NOVA<span className="ml-1 text-cyan-300">.</span><span className="ml-2 hidden text-[10px] font-medium tracking-[0.2em] text-slate-500 sm:inline">HOSTING</span></span>
          </a>

          <nav className="hidden items-center gap-9 md:flex">
            {nav.map((item) => <a key={item.href} href={item.href} className="text-[13px] font-medium text-slate-400 transition hover:text-white">{t(lang, item.th, item.en)}</a>)}
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden items-center rounded-full border border-white/10 bg-white/[0.03] p-1 sm:flex" aria-label={t(lang, 'เลือกภาษา', 'Choose language')}>
              {(['th', 'en'] as const).map((l) => <button key={l} type="button" onClick={() => onToggleLang(l)} aria-pressed={lang === l} className={`rounded-full px-3 py-1.5 text-[11px] font-bold transition ${lang === l ? 'bg-white text-slate-950' : 'text-slate-400 hover:text-white'}`}>{l === 'th' ? 'ไทย' : 'EN'}</button>)}
            </div>
            <button type="button" onClick={user ? onOpenPortal : () => onOpenAuth('login')} className="hidden rounded-full px-4 py-2.5 text-[12px] font-semibold text-slate-300 transition hover:bg-white/[0.06] hover:text-white sm:block">{user ? t(lang, 'พอร์ทัลของฉัน', 'My portal') : t(lang, 'เข้าสู่ระบบ', 'Log in')}</button>
            <button type="button" onClick={onLaunchHosting} className="hidden rounded-full bg-cyan-300 px-5 py-2.5 text-[12px] font-bold text-slate-950 shadow-lg shadow-cyan-500/15 transition hover:bg-cyan-200 sm:inline-flex">{t(lang, 'เริ่มใช้งาน', 'Get started')}</button>
            <button type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)} className="grid h-10 w-10 place-items-center rounded-full border border-white/10 text-slate-300 md:hidden">{menuOpen ? <X size={18}/> : <Menu size={18}/>}</button>
          </div>
        </div>
        {menuOpen && <div className="border-t border-white/[0.07] bg-[#080d17] px-5 py-4 md:hidden">
          <div className="flex flex-col gap-1">{nav.map((item) => <a key={item.href} href={item.href} onClick={() => setMenuOpen(false)} className="rounded-xl px-3 py-3 text-sm text-slate-300 hover:bg-white/[0.05]">{t(lang, item.th, item.en)}</a>)}
            <div className="mt-2 flex gap-2 border-t border-white/[0.07] pt-3">
              <button type="button" onClick={() => onToggleLang('th')} className="rounded-full border border-white/10 px-3 py-2 text-xs">ไทย</button><button type="button" onClick={() => onToggleLang('en')} className="rounded-full border border-white/10 px-3 py-2 text-xs">English</button>
              <button type="button" onClick={() => { setMenuOpen(false); user ? onOpenPortal() : onOpenAuth('login'); }} className="ml-auto rounded-full px-3 py-2 text-xs text-slate-300">{user ? t(lang, 'พอร์ทัล', 'Portal') : t(lang, 'เข้าสู่ระบบ', 'Log in')}</button>
              <button type="button" onClick={() => { setMenuOpen(false); onLaunchHosting(); }} className="rounded-full bg-cyan-300 px-4 py-2 text-xs font-bold text-slate-950">{t(lang, 'เริ่มใช้งาน', 'Start')}</button>
            </div>
          </div>
        </div>}
      </header>

      <main id="top" className="relative z-10">
        <section className="mx-auto grid max-w-7xl items-center gap-14 px-5 pb-20 pt-20 sm:px-8 sm:pb-28 sm:pt-28 lg:grid-cols-[1.05fr_.95fr] lg:gap-10">
          <div className="max-w-2xl">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-cyan-300/20 bg-cyan-300/[0.07] px-4 py-2 text-[11px] font-semibold tracking-wide text-cyan-200">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" /> NOVA · WEB HOSTING PLATFORM
            </div>
            <h1 className="text-balance text-[clamp(2.7rem,7.4vw,5.8rem)] font-semibold leading-[1.04] tracking-[-0.055em] text-white">
              {t(lang, 'โฮสติ้งที่จัดการได้', 'Hosting, managed')}<br/><span className="bg-gradient-to-r from-cyan-200 via-sky-300 to-blue-400 bg-clip-text text-transparent">{t(lang, 'ในที่เดียว', 'in one place')}</span>
            </h1>
            <p className="mt-7 max-w-xl text-[16px] leading-8 text-slate-400 sm:text-[18px]">
              {t(lang, 'จัดการเว็บไซต์ ไฟล์ ฐานข้อมูล โดเมน และ DNS ผ่านพอร์ทัล NOVA', 'Manage websites, files, databases, domains and DNS from the NOVA portal.')}
            </p>
            <div className="mt-9 flex flex-col gap-3 min-[420px]:flex-row">
              <button type="button" onClick={onLaunchHosting} className="group inline-flex min-h-12 items-center justify-center gap-3 rounded-full bg-cyan-300 px-7 text-[13px] font-bold text-slate-950 shadow-xl shadow-cyan-500/15 transition hover:-translate-y-0.5 hover:bg-cyan-200">
                {t(lang, 'เริ่มใช้งาน', 'Get started')}<ArrowRight size={16} className="transition group-hover:translate-x-1"/>
              </button>
              <a href="#features" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-white/15 px-7 text-[13px] font-semibold text-slate-200 transition hover:border-white/30 hover:bg-white/[0.04]">
                {t(lang, 'ดูความสามารถ', 'Explore features')}<ArrowUpRight size={15}/>
              </a>
            </div>
            <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-2"><Check size={14} className="text-cyan-300"/> {t(lang, 'จัดการผ่านพอร์ทัลเดียว', 'One management portal')}</span>
              <span className="inline-flex items-center gap-2"><LockKeyhole size={14} className="text-cyan-300"/> {t(lang, 'บัญชีและสิทธิ์แยกตามบทบาท', 'Role-based account access')}</span>
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-[570px]">
            <div className="absolute -inset-8 rounded-[3rem] bg-gradient-to-br from-cyan-400/10 via-blue-500/[0.06] to-transparent blur-2xl"/>
            <div className="relative overflow-hidden rounded-[28px] border border-white/10 bg-[#0c1421]/95 p-4 shadow-2xl shadow-black/40 sm:p-6">
              <div className="flex items-center justify-between border-b border-white/[0.07] pb-4">
                <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-cyan-300"/><span className="text-[11px] font-semibold tracking-[0.16em] text-slate-300">NOVA CONTROL PANEL</span></div>
                <span className="rounded-full border border-white/10 px-2.5 py-1 text-[9px] text-slate-500">OVERVIEW</span>
              </div>
              <div className="grid grid-cols-2 gap-3 py-5">
                {[{icon:Globe2,th:'เว็บไซต์',en:'Websites'},{icon:HardDrive,th:'ไฟล์',en:'Files'},{icon:Server,th:'ฐานข้อมูล',en:'Databases'},{icon:ShieldCheck,th:'ความปลอดภัย',en:'Security'}].map((item) => <div key={item.en} className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4 sm:p-5"><item.icon className="mb-5 text-cyan-300" size={19}/><p className="text-[13px] font-semibold text-slate-200">{t(lang,item.th,item.en)}</p><p className="mt-1 text-[10px] text-slate-500">{t(lang,'จัดการในพอร์ทัล','Manage in portal')}</p></div>)}
              </div>
              <div className="rounded-2xl border border-cyan-300/15 bg-cyan-300/[0.045] p-4">
                <div className="flex items-center justify-between gap-3"><div><p className="text-[10px] font-semibold tracking-[0.12em] text-cyan-200">NOVA WORKSPACE</p><p className="mt-1 text-[12px] text-slate-400">{t(lang,'เครื่องมือสำคัญ รวมไว้ในพื้นที่เดียว','Essential tools, together in one workspace')}</p></div><ArrowUpRight size={17} className="text-cyan-200"/></div>
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/[0.07]"><div className="h-full w-[68%] rounded-full bg-gradient-to-r from-cyan-300 to-blue-400"/></div>
                <p className="mt-2 text-[9px] text-slate-600">{t(lang,'ภาพประกอบหน้าตาพอร์ทัล','Illustrative portal preview')}</p>
              </div>
            </div>
          </div>
        </section>

        <section className="border-y border-white/[0.06] bg-white/[0.018]">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-0 px-5 py-6 sm:px-8 md:grid-cols-3">
            <div className="border-b border-white/[0.06] px-3 py-3 md:border-b-0"><p className="text-[22px] font-semibold tracking-tight text-white sm:text-2xl">{storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB` : '—'}</p><p className="mt-1 text-[11px] text-slate-500">{t(lang,'พื้นที่จัดเก็บว่าง','Available storage')}</p></div>
            <div className="border-l border-b border-white/[0.06] px-4 py-3 md:border-b-0"><p className="text-[22px] font-semibold tracking-tight text-white sm:text-2xl">{storagePool ? storagePool.onlineNodesCount : '—'}</p><p className="mt-1 text-[11px] text-slate-500">{t(lang,'โหนดออนไลน์','Online nodes')}</p></div>
            <div className="col-span-2 border-white/[0.06] px-3 py-3 md:col-span-1 md:border-l md:px-6"><p className="text-[22px] font-semibold tracking-tight text-white sm:text-2xl">{storagePool ? `${Math.round(storagePool.totalClusterRamMb / 1024)} GB` : '—'}</p><p className="mt-1 text-[11px] text-slate-500">RAM {t(lang,'รวมของคลัสเตอร์','across cluster')}</p></div>
          </div>
        </section>

        <section id="features" className="mx-auto max-w-7xl scroll-mt-24 px-5 py-20 sm:px-8 sm:py-28">
          <div className="mb-12 max-w-2xl"><p className="text-[10px] font-bold tracking-[0.22em] text-cyan-300">ONE PLACE. CLEAR CONTROL.</p><h2 className="mt-4 text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl">{t(lang,'เครื่องมือที่จำเป็น สำหรับดูแลเว็บไซต์','The tools you need to manage your websites')}</h2><p className="mt-4 text-sm leading-7 text-slate-400">{t(lang,'เริ่มจากภาพรวม แล้วเข้าถึงเครื่องมือจัดการแต่ละส่วนได้จากพอร์ทัลเดียว','Start with an overview, then access each management area from one portal.')}</p></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{features.map((f) => <article key={f.en} className="group rounded-2xl border border-white/[0.08] bg-white/[0.025] p-6 transition hover:-translate-y-1 hover:border-cyan-300/25 hover:bg-white/[0.04]"><div className="mb-7 grid h-11 w-11 place-items-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.07] text-cyan-200"><f.icon size={20}/></div><h3 className="text-[15px] font-semibold text-white">{t(lang,f.th,f.en)}</h3><p className="mt-2 text-[12px] leading-6 text-slate-500">{t(lang,f.descTh,f.descEn)}</p></article>)}</div>
        </section>

        <section id="how-it-works" className="scroll-mt-24 border-y border-white/[0.06] bg-[#0b1220]/70">
          <div className="mx-auto grid max-w-7xl gap-10 px-5 py-16 sm:px-8 sm:py-20 md:grid-cols-[.8fr_1.2fr] md:items-center">
            <div><p className="text-[10px] font-bold tracking-[0.22em] text-cyan-300">{t(lang,'เริ่มต้นได้ง่าย','GET STARTED')}</p><h2 className="mt-4 text-3xl font-semibold tracking-tight text-white">{t(lang,'พร้อมเริ่มจัดการเว็บไซต์ของคุณ?','Ready to manage your websites?')}</h2><p className="mt-4 text-sm leading-7 text-slate-400">{t(lang,'สร้างบัญชีหรือเข้าสู่ระบบ เพื่อเปิดพอร์ทัลและดูเครื่องมือที่บัญชีของคุณใช้งานได้','Create an account or sign in to open your portal and see the tools available to your account.')}</p></div>
            <div className="grid gap-3 sm:grid-cols-3">{[{n:'01',th:'สร้างบัญชี',en:'Create account',dth:'สมัครหรือเข้าสู่ระบบ',den:'Register or sign in'},{n:'02',th:'เปิดพอร์ทัล',en:'Open portal',dth:'เข้าสู่พื้นที่จัดการ',den:'Enter your workspace'},{n:'03',th:'เริ่มจัดการ',en:'Start managing',dth:'เลือกเครื่องมือที่ต้องใช้',den:'Choose your tools'}].map((s)=><div key={s.n} className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5"><p className="font-mono text-[11px] text-cyan-300">{s.n}</p><h3 className="mt-5 text-sm font-semibold text-white">{t(lang,s.th,s.en)}</h3><p className="mt-2 text-[11px] text-slate-500">{t(lang,s.dth,s.den)}</p></div>)}</div>
          </div>
        </section>

        <section id="domains" className="mx-auto max-w-7xl scroll-mt-24 px-5 py-20 sm:px-8 sm:py-24">
          <div className="mx-auto max-w-2xl text-center"><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-cyan-300/15 bg-cyan-300/[0.07] text-cyan-200"><Globe2 size={21}/></div><h2 className="mt-5 text-3xl font-semibold tracking-tight text-white">{t(lang,'ตรวจสอบโดเมน','Check a domain')}</h2><p className="mt-3 text-sm leading-7 text-slate-400">{t(lang,'ค้นหาสถานะโดเมนผ่านระบบตรวจสอบที่เชื่อมต่อกับ NOVA','Check domain status using NOVA’s connected lookup service.')}</p>
            <form onSubmit={handleDomainSearch} className="mt-7 flex flex-col gap-2 rounded-2xl border border-white/10 bg-white/[0.035] p-2 sm:flex-row"><div className="flex min-h-12 flex-1 items-center gap-3 px-3"><Search size={17} className="shrink-0 text-slate-500"/><input value={domainQuery} onChange={(e)=>setDomainQuery(e.target.value)} placeholder={t(lang,'กรอกชื่อโดเมน เช่น example.com','Enter a domain, e.g. example.com')} aria-label={t(lang,'ชื่อโดเมน','Domain name')} className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-slate-600"/></div><button type="submit" disabled={searchingDomain || !domainQuery.trim()} className="min-h-12 rounded-xl bg-cyan-300 px-6 text-[12px] font-bold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-50">{searchingDomain ? t(lang,'กำลังตรวจสอบ…','Checking…') : t(lang,'ตรวจสอบโดเมน','Check domain')}</button></form>
            {domainResults && <div className="mt-4 overflow-hidden rounded-2xl border border-white/[0.08] text-left">{domainResults.map((r)=><div key={r.domain} className="flex items-center justify-between gap-4 border-b border-white/[0.06] px-4 py-4 last:border-0"><div className="min-w-0"><p className="truncate font-mono text-sm text-white">{r.domain}</p><p className="mt-1 text-[11px] text-slate-500">{translateDomainReason(r.reason,r.available,lang)}</p></div><span className={`shrink-0 rounded-full px-3 py-1 text-[10px] font-semibold ${r.available ? 'bg-emerald-400/10 text-emerald-300' : 'bg-amber-300/10 text-amber-200'}`}>{r.available ? t(lang,'ว่าง','Available') : t(lang,'ไม่ว่าง','Unavailable')}</span></div>)}</div>}
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8 sm:pb-28">
          <div className="relative overflow-hidden rounded-[28px] border border-cyan-200/15 bg-gradient-to-br from-cyan-300/[0.10] via-[#101b2b] to-blue-500/[0.08] px-6 py-14 text-center sm:px-12 sm:py-20"><div className="pointer-events-none absolute -right-16 -top-28 h-72 w-72 rounded-full bg-cyan-300/10 blur-3xl"/><div className="relative"><p className="text-[10px] font-bold tracking-[0.22em] text-cyan-200">NOVA HOSTING</p><h2 className="mx-auto mt-4 max-w-2xl text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl">{t(lang,'จัดการทุกอย่างได้จากที่เดียว','Everything you manage, in one place')}</h2><p className="mt-4 text-sm text-slate-400">{t(lang,'เข้าสู่พอร์ทัล NOVA เพื่อเริ่มต้นใช้งาน','Open the NOVA portal to get started.')}</p><button type="button" onClick={onLaunchHosting} className="mt-8 inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-cyan-300 px-7 text-[13px] font-bold text-slate-950 transition hover:bg-cyan-200">{t(lang,'เริ่มใช้งาน','Get started')}<ArrowRight size={16}/></button></div></div>
        </section>
      </main>

      <footer className="border-t border-white/[0.07]">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-5 py-8 text-[11px] text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-8"><a href="#top" className="font-bold tracking-[0.18em] text-slate-300">NOVA HOSTING</a><p>{t(lang,'จัดการเว็บไซต์และบริการโฮสติ้งผ่านพอร์ทัล NOVA','Manage websites and hosting services through the NOVA portal.')}</p><button type="button" onClick={() => onOpenAuth('admin')} className="self-start transition hover:text-white sm:self-auto">Admin</button></div>
      </footer>
    </div>
  );
}
