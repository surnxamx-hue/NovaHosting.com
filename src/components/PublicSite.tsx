import { useState, type FormEvent } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleHelp, Cloud, Database, Globe2, HardDrive, LayoutDashboard, LockKeyhole, Menu, Search, Server, ShieldCheck, Sparkles, X, Zap } from 'lucide-react';
import type { StoragePoolSummary, User } from '../types';
import { apiRequest } from '../api/client';
import { type Locale, t, translateDomainReason } from '../i18n/translations';

interface DomainResult { domain: string; available: boolean; reason: string; priceThb: number; }

const features = [
  { icon: LayoutDashboard, th: 'ทุกโปรเจกต์อยู่ในมุมมองเดียว', en: 'Every project, in one view', descTh: 'เปิดดูเว็บไซต์และการตั้งค่าสำคัญจากพื้นที่ทำงานเดียว', descEn: 'Keep websites and important settings in one workspace.' },
  { icon: HardDrive, th: 'ไฟล์ที่เข้าถึงได้ง่าย', en: 'Files, within easy reach', descTh: 'เข้าถึงเครื่องมือจัดการไฟล์และฐานข้อมูลจากบัญชีของคุณ', descEn: 'Access file and database tools from your account.' },
  { icon: Globe2, th: 'โดเมนเชื่อมต่อพร้อมใช้', en: 'Domains, ready to connect', descTh: 'ตรวจสอบโดเมนและดูแล DNS ผ่านเครื่องมือที่เชื่อมต่อไว้', descEn: 'Check domains and manage DNS with connected tools.' },
  { icon: ShieldCheck, th: 'สิทธิ์และความปลอดภัย', en: 'Access with confidence', descTh: 'เครื่องมือและสิทธิ์แยกตามบทบาทของบัญชี', descEn: 'Tools and permissions tailored to each account role.' },
];

export function PublicSite({
  storagePool, user, lang, onToggleLang, onOpenAuth, onLaunchHosting, onOpenPortal, onNotify,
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
    } finally { setSearchingDomain(false); }
  }

  const nav = [
    { href: '#platform', th: 'แพลตฟอร์ม', en: 'Platform' },
    { href: '#features', th: 'ความสามารถ', en: 'Features' },
    { href: '#domains', th: 'โดเมน', en: 'Domains' },
  ];
  const stats = [
    { icon: Server, label: t(lang, 'โหนดออนไลน์', 'Online nodes'), value: storagePool ? String(storagePool.onlineNodesCount) : '—' },
    { icon: HardDrive, label: t(lang, 'พื้นที่จัดเก็บว่าง', 'Storage available'), value: storagePool ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB` : '—' },
    { icon: Database, label: t(lang, 'RAM ในคลัสเตอร์', 'Cluster memory'), value: storagePool ? `${Math.round(storagePool.totalClusterRamMb / 1024)} GB` : '—' },
  ];

  return (
    <div className="min-h-screen overflow-hidden bg-[#f7f8fb] text-[#10182c] selection:bg-[#c8ff65] selection:text-[#10182c]">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-0 h-[700px] overflow-hidden" aria-hidden="true">
        <div className="absolute -right-24 -top-56 h-[610px] w-[760px] rounded-full bg-[#d9e7ff] blur-[90px]" />
        <div className="absolute left-[-20rem] top-64 h-[400px] w-[600px] rounded-full bg-[#e9f1ff] blur-[100px]" />
      </div>

      <div className="relative z-20 border-b border-[#dfe4ef] bg-[#10182c] text-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-5 py-2.5 text-[10px] sm:px-8 sm:text-[11px]">
          <span className="inline-flex items-center gap-2 text-white/75"><span className="h-1.5 w-1.5 rounded-full bg-[#c8ff65]" />{t(lang, 'พื้นที่ทำงานของคุณ พร้อมแล้ว', 'Your workspace is ready when you are')}</span>
          <a href="#platform" className="hidden items-center gap-1 font-semibold text-[#c8ff65] sm:inline-flex">{t(lang, 'สำรวจ NOVA', 'Explore NOVA')}<ArrowUpRight size={12}/></a>
          <div className="flex items-center gap-1 sm:hidden">
            <button type="button" onClick={() => onToggleLang(lang === 'th' ? 'en' : 'th')} className="rounded px-2 py-1 text-[10px] font-bold text-white/70">{lang === 'th' ? 'EN' : 'ไทย'}</button>
          </div>
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-[#e6e9f0]/80 bg-[#f7f8fb]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[76px] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <a href="#top" aria-label="NOVA home" className="group flex shrink-0 items-center gap-2.5">
            <span className="grid h-10 w-10 place-items-center rounded-[14px] bg-[#10182c] text-white shadow-lg shadow-[#10182c]/10"><span className="text-[17px] font-black tracking-[-.1em]">N<span className="text-[#c8ff65]">.</span></span></span>
            <span className="text-[15px] font-extrabold tracking-[.13em] text-[#10182c]">NOVA<span className="ml-1 text-[#4169f5]">HOSTING</span></span>
          </a>
          <nav className="hidden items-center gap-8 md:flex">
            {nav.map(item => <a key={item.href} href={item.href} className="text-[12px] font-semibold text-[#667087] transition hover:text-[#10182c]">{t(lang, item.th, item.en)}</a>)}
          </nav>
          <div className="flex items-center gap-2">
            <div className="hidden items-center rounded-full border border-[#e1e5ee] bg-white p-1 sm:flex">
              {(['th', 'en'] as const).map(l => <button key={l} type="button" onClick={() => onToggleLang(l)} aria-pressed={lang === l} className={`rounded-full px-3 py-1.5 text-[10px] font-bold transition ${lang === l ? 'bg-[#10182c] text-white' : 'text-[#7c8495] hover:text-[#10182c]'}`}>{l === 'th' ? 'ไทย' : 'EN'}</button>)}
            </div>
            <button type="button" onClick={user ? onOpenPortal : () => onOpenAuth('login')} className="hidden rounded-full px-4 py-2.5 text-[11px] font-bold text-[#49536a] transition hover:bg-white sm:block">{user ? t(lang, 'พอร์ทัลของฉัน', 'My portal') : t(lang, 'เข้าสู่ระบบ', 'Log in')}</button>
            <button type="button" onClick={onLaunchHosting} className="hidden items-center gap-2 rounded-full bg-[#4169f5] px-5 py-3 text-[11px] font-bold text-white shadow-lg shadow-[#4169f5]/20 transition hover:-translate-y-0.5 hover:bg-[#3158e8] sm:inline-flex">{t(lang, 'เริ่มต้นใช้งาน', 'Get started')}<ArrowRight size={14}/></button>
            <button type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)} className="grid h-10 w-10 place-items-center rounded-full border border-[#e1e5ee] bg-white text-[#10182c] md:hidden">{menuOpen ? <X size={17}/> : <Menu size={17}/>}</button>
          </div>
        </div>
        {menuOpen && <div className="border-t border-[#e6e9f0] bg-[#f7f8fb] px-5 py-4 md:hidden"><div className="flex flex-col gap-1">{nav.map(item => <a key={item.href} href={item.href} onClick={() => setMenuOpen(false)} className="rounded-xl px-3 py-3 text-sm font-medium text-[#49536a] hover:bg-white">{t(lang,item.th,item.en)}</a>)}<div className="mt-2 flex gap-2 border-t border-[#e6e9f0] pt-3"><button type="button" onClick={() => { setMenuOpen(false); user ? onOpenPortal() : onOpenAuth('login'); }} className="rounded-full px-3 py-2 text-xs font-semibold text-[#49536a]">{user ? t(lang,'พอร์ทัล','Portal') : t(lang,'เข้าสู่ระบบ','Log in')}</button><button type="button" onClick={() => { setMenuOpen(false); onLaunchHosting(); }} className="ml-auto rounded-full bg-[#4169f5] px-4 py-2 text-xs font-bold text-white">{t(lang,'เริ่มต้นใช้งาน','Get started')}</button></div></div></div>}
      </header>

      <main id="top" className="relative z-10">
        <section className="mx-auto grid max-w-7xl items-center gap-14 px-5 pb-20 pt-16 sm:px-8 sm:pb-24 sm:pt-24 lg:grid-cols-[1fr_.94fr] lg:gap-10">
          <div className="max-w-[650px]">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#dce3f0] bg-white/80 px-3.5 py-2 text-[10px] font-bold tracking-[.07em] text-[#46536e] shadow-sm"><Sparkles size={13} className="text-[#4169f5]"/>{t(lang,'โฮสติ้งที่คิดมาเพื่อคนทำเว็บ','A hosting workspace built for makers')}</div>
            <h1 className="text-balance text-[clamp(2.8rem,6.6vw,5.4rem)] font-extrabold leading-[1.02] tracking-[-.07em] text-[#10182c]">{t(lang,'ทุกเว็บของคุณ','All your websites')}<br/><span className="relative inline-block text-[#4169f5]">{t(lang,'เริ่มต้นที่นี่','start right here')}<span className="absolute -bottom-1 left-1 h-2 w-[92%] -rotate-1 rounded-full bg-[#c8ff65] sm:h-3"/></span></h1>
            <p className="mt-7 max-w-xl text-[15px] leading-8 text-[#68738a] sm:text-[17px]">{t(lang,'พื้นที่ทำงานเดียวสำหรับดูแลเว็บไซต์ ไฟล์ ฐานข้อมูล และโดเมนของคุณ เริ่มจากภาพรวม แล้วไปต่อได้ทันที','One calm workspace for your websites, files, databases, and domains. Start with the overview, then get straight to work.')}</p>
            <div className="mt-9 flex flex-col gap-3 min-[420px]:flex-row">
              <button type="button" onClick={onLaunchHosting} className="group inline-flex min-h-[52px] items-center justify-center gap-3 rounded-full bg-[#4169f5] px-7 text-[12px] font-bold text-white shadow-xl shadow-[#4169f5]/20 transition hover:-translate-y-0.5 hover:bg-[#3158e8]">{t(lang,'เริ่มใช้งานฟรี','Start for free')}<ArrowRight size={15} className="transition group-hover:translate-x-1"/></button>
              <a href="#platform" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full border border-[#dce1eb] bg-white/70 px-7 text-[12px] font-bold text-[#29334c] transition hover:border-[#b8c3d8] hover:bg-white">{t(lang,'ดูแพลตฟอร์ม','See the platform')}<ArrowDownRight size={15}/></a>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-[10px] font-medium text-[#7a8497]"><span className="inline-flex items-center gap-2"><Check size={14} className="text-[#4169f5]"/>{t(lang,'จัดการผ่านพอร์ทัลเดียว','One management portal')}</span><span className="inline-flex items-center gap-2"><LockKeyhole size={13} className="text-[#4169f5]"/>{t(lang,'สิทธิ์แยกตามบทบาท','Role-based access')}</span></div>
          </div>

          <div className="relative mx-auto w-full max-w-[570px]">
            <div className="absolute -inset-5 rounded-[2.5rem] bg-[#4169f5]/10 blur-3xl"/>
            <div className="relative rounded-[26px] border border-[#e3e7f0] bg-white p-3 shadow-[0_30px_90px_-35px_rgba(25,42,84,.32)] sm:p-4">
              <div className="flex items-center justify-between px-3 pb-3 pt-2">
                <div className="flex items-center gap-2.5"><span className="grid h-8 w-8 place-items-center rounded-xl bg-[#eef2ff] text-[#4169f5]"><Cloud size={16}/></span><div><p className="text-[11px] font-extrabold tracking-wide text-[#17213a]">NOVA <span className="text-[#4169f5]">WORKSPACE</span></p><p className="mt-0.5 text-[9px] text-[#9099aa]">{t(lang,'ภาพรวมระบบ','Workspace overview')}</p></div></div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eff9e7] px-2.5 py-1.5 text-[9px] font-bold text-[#4e7b27]"><span className="h-1.5 w-1.5 rounded-full bg-[#83c84a]"/>{t(lang,'ระบบปกติ','All systems go')}</span>
              </div>
              <div className="rounded-[20px] bg-[#f5f7fb] p-4 sm:p-5">
                <div className="flex items-start justify-between"><div><p className="text-[10px] font-semibold text-[#7b8598]">{t(lang,'ยินดีต้อนรับสู่พื้นที่ของคุณ','Welcome to your workspace')}</p><p className="mt-1.5 text-[20px] font-extrabold tracking-[-.04em] text-[#17213a]">{t(lang,'พร้อมสร้างสิ่งใหม่หรือยัง?','Ready to build something?')}</p></div><span className="grid h-9 w-9 place-items-center rounded-xl bg-white text-[#4169f5] shadow-sm"><Zap size={16}/></span></div>
                <div className="mt-5 grid grid-cols-2 gap-2.5">{[{icon:Globe2,th:'เว็บไซต์',en:'Websites',tone:'bg-[#e9efff] text-[#4169f5]'},{icon:HardDrive,th:'ไฟล์',en:'Files',tone:'bg-[#e8f7ed] text-[#32875b]'},{icon:Database,th:'ฐานข้อมูล',en:'Databases',tone:'bg-[#fff1e2] text-[#ca7931]'},{icon:ShieldCheck,th:'ความปลอดภัย',en:'Security',tone:'bg-[#f1eaff] text-[#8154c7]'}].map(item=><div key={item.en} className="flex items-center gap-3 rounded-2xl border border-[#e8ebf2] bg-white p-3"><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${item.tone}`}><item.icon size={16}/></span><span className="min-w-0"><span className="block text-[11px] font-bold text-[#26314a]">{t(lang,item.th,item.en)}</span><span className="mt-1 block text-[9px] text-[#959dad]">{t(lang,'จัดการในพอร์ทัล','Manage in portal')}</span></span><ChevronRight className="ml-auto shrink-0 text-[#b2bac8]" size={14}/></div>)}</div>
                <div className="mt-3 rounded-2xl bg-[#111a30] p-4 text-white"><div className="flex items-center justify-between"><div><p className="text-[9px] font-semibold tracking-[.12em] text-[#aab8d7]">YOUR NOVA SPACE</p><p className="mt-1 text-[11px] text-white/75">{t(lang,'เครื่องมือพร้อมอยู่ เมื่อคุณต้องการ','Your tools, ready when you need them')}</p></div><span className="grid h-8 w-8 place-items-center rounded-full bg-[#c8ff65] text-[#17213a]"><ArrowUpRight size={15}/></span></div><div className="mt-4 flex gap-1"><span className="h-1 flex-1 rounded-full bg-[#c8ff65]"/><span className="h-1 flex-1 rounded-full bg-[#c8ff65]/65"/><span className="h-1 flex-1 rounded-full bg-[#c8ff65]/35"/><span className="h-1 flex-1 rounded-full bg-white/10"/></div></div>
              </div>
              <div className="flex items-center justify-between px-3 pb-1 pt-3 text-[9px] text-[#929bac]"><span className="inline-flex items-center gap-1.5"><CircleHelp size={12}/>{t(lang,'ภาพตัวอย่างพื้นที่ทำงาน','Workspace preview')}</span><span>01 / 04</span></div>
            </div>
          </div>
        </section>

        <section id="platform" className="scroll-mt-28 border-y border-[#e6e9f0] bg-white/80">
          <div className="mx-auto grid max-w-7xl grid-cols-1 divide-y divide-[#e9ecf2] px-5 sm:px-8 md:grid-cols-3 md:divide-x md:divide-y-0">
            {stats.map((stat, index) => <div key={stat.label} className={`flex items-center gap-4 py-5 md:px-8 md:py-6 ${index === 0 ? 'md:pl-0' : ''}`}><span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#eef2ff] text-[#4169f5]"><stat.icon size={19}/></span><div><p className="text-[21px] font-extrabold tracking-[-.04em] text-[#17213a]">{stat.value}</p><p className="mt-0.5 text-[10px] font-medium text-[#80899b]">{stat.label}</p></div></div>)}
          </div>
        </section>

        <section id="features" className="mx-auto max-w-7xl scroll-mt-24 px-5 py-20 sm:px-8 sm:py-28">
          <div className="mb-11 flex flex-col gap-5 md:flex-row md:items-end md:justify-between"><div className="max-w-2xl"><p className="text-[10px] font-extrabold tracking-[.2em] text-[#4169f5]">{t(lang,'สร้างพื้นที่ทำงานของคุณ','YOUR WORKSPACE, SIMPLIFIED')}</p><h2 className="mt-4 text-balance text-3xl font-extrabold tracking-[-.05em] text-[#10182c] sm:text-[42px]">{t(lang,'เครื่องมือที่ใช่ อยู่ใกล้แค่คลิก','The right tools are one click away')}</h2></div><p className="max-w-sm text-[12px] leading-6 text-[#778197]">{t(lang,'เริ่มจากภาพรวม แล้วเข้าถึงเครื่องมือดูแลเว็บไซต์และบริการของคุณได้จากพอร์ทัล NOVA','Start from an overview and reach the tools for your websites and services in the NOVA portal.')}</p></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{features.map((f,index)=><article key={f.en} className="group relative overflow-hidden rounded-[22px] border border-[#e5e9f1] bg-white p-6 transition duration-300 hover:-translate-y-1 hover:border-[#b9c8ff] hover:shadow-xl hover:shadow-[#23345f]/[0.06]"><span className="absolute right-5 top-5 font-mono text-[10px] text-[#b2bac8]">0{index+1}</span><div className="mb-9 grid h-12 w-12 place-items-center rounded-[16px] bg-[#eef2ff] text-[#4169f5] transition group-hover:bg-[#4169f5] group-hover:text-white"><f.icon size={20}/></div><h3 className="text-[14px] font-extrabold text-[#17213a]">{t(lang,f.th,f.en)}</h3><p className="mt-2 text-[11px] leading-6 text-[#788297]">{t(lang,f.descTh,f.descEn)}</p></article>)}</div>
        </section>

        <section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8 sm:pb-28">
          <div className="grid overflow-hidden rounded-[28px] bg-[#111a30] text-white md:grid-cols-[.88fr_1.12fr]">
            <div className="relative overflow-hidden p-7 sm:p-10 lg:p-12"><div className="absolute -left-20 -top-20 h-64 w-64 rounded-full bg-[#4169f5]/30 blur-3xl"/><div className="relative"><span className="inline-flex rounded-full border border-white/15 bg-white/[.06] px-3 py-1.5 text-[9px] font-bold tracking-[.12em] text-[#c8ff65]">NOVA CONTROL PLANE</span><h2 className="mt-6 text-balance text-3xl font-extrabold leading-tight tracking-[-.05em] sm:text-4xl">{t(lang,'เห็นภาพรวมชัด แล้วไปต่อได้ไว','See the whole picture. Move with focus.')}</h2><p className="mt-4 max-w-md text-[12px] leading-7 text-[#aab4ca]">{t(lang,'รวมข้อมูลโครงสร้างพื้นฐานที่ระบบเปิดเผยไว้ ให้คุณเห็นสถานะและเลือกจัดการต่อได้ง่ายขึ้น','A clear view of the infrastructure information available to your account, with a simple path into management.')}</p><a href="#domains" className="mt-7 inline-flex items-center gap-2 text-[11px] font-bold text-[#c8ff65] transition hover:gap-3">{t(lang,'ตรวจสอบโดเมนของคุณ','Check your domain')}<ArrowRight size={14}/></a></div></div>
            <div className="grid gap-3 bg-[#18233c] p-5 sm:grid-cols-2 sm:p-7">
              {stats.map((stat,index)=><div key={stat.label} className="rounded-2xl border border-white/[.08] bg-white/[.035] p-5"><div className="flex items-center justify-between"><span className="text-[10px] font-semibold text-[#9eabc5]">{stat.label}</span><stat.icon size={16} className="text-[#c8ff65]"/></div><p className="mt-5 text-3xl font-extrabold tracking-[-.06em] text-white">{stat.value}</p><div className="mt-4 h-1 overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full bg-[#c8ff65] ${index === 0 ? 'w-3/4' : index === 1 ? 'w-2/3' : 'w-4/5'}`}/></div><p className="mt-2 text-[9px] text-[#8693ad]">{t(lang,'ข้อมูลจากคลัสเตอร์','Reported by the cluster')}</p></div>)}
              <div className="rounded-2xl border border-[#c8ff65]/20 bg-[#c8ff65] p-5 text-[#17213a] sm:col-span-2"><div className="flex items-center justify-between gap-3"><div><p className="text-[10px] font-extrabold tracking-wide">{t(lang,'เริ่มต้นได้ทุกเมื่อ','READY WHEN YOU ARE')}</p><p className="mt-1 text-[12px] font-semibold">{t(lang,'สร้างบัญชี แล้วเปิดพอร์ทัลของคุณ','Create an account and open your portal')}</p></div><button type="button" onClick={onLaunchHosting} aria-label={t(lang,'เริ่มต้นใช้งาน','Get started')} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#10182c] text-white transition hover:scale-105"><ArrowRight size={16}/></button></div></div>
            </div>
          </div>
        </section>

        <section id="domains" className="scroll-mt-24 border-y border-[#e7eaf1] bg-white">
          <div className="mx-auto grid max-w-7xl gap-10 px-5 py-16 sm:px-8 sm:py-20 md:grid-cols-[.9fr_1.1fr] md:items-center">
            <div><div className="grid h-11 w-11 place-items-center rounded-2xl bg-[#eef2ff] text-[#4169f5]"><Globe2 size={20}/></div><p className="mt-5 text-[10px] font-extrabold tracking-[.2em] text-[#4169f5]">{t(lang,'ค้นหาชื่อที่ใช่','FIND YOUR ADDRESS')}</p><h2 className="mt-3 text-3xl font-extrabold tracking-[-.05em] text-[#10182c]">{t(lang,'โดเมนของคุณ เริ่มตรงนี้','Your domain starts here')}</h2><p className="mt-3 max-w-md text-[12px] leading-7 text-[#778197]">{t(lang,'ค้นหาสถานะโดเมนผ่านบริการตรวจสอบที่เชื่อมต่อกับ NOVA','Check domain availability through NOVA’s connected lookup service.')}</p></div>
            <div><form onSubmit={handleDomainSearch} className="flex flex-col gap-2 rounded-[20px] border border-[#e1e6ef] bg-[#f7f8fb] p-2 sm:flex-row"><div className="flex min-h-12 flex-1 items-center gap-3 px-3"><Search size={17} className="shrink-0 text-[#8993a6]"/><input value={domainQuery} onChange={e=>setDomainQuery(e.target.value)} placeholder={t(lang,'ค้นหาชื่อโดเมน เช่น example.com','Search a domain, e.g. example.com')} aria-label={t(lang,'ชื่อโดเมน','Domain name')} className="min-w-0 flex-1 bg-transparent text-sm text-[#17213a] outline-none placeholder:text-[#a0a8b6]"/></div><button type="submit" disabled={searchingDomain || !domainQuery.trim()} className="min-h-12 rounded-[14px] bg-[#4169f5] px-6 text-[11px] font-bold text-white transition hover:bg-[#3158e8] disabled:cursor-not-allowed disabled:opacity-50">{searchingDomain ? t(lang,'กำลังตรวจสอบ…','Checking…') : t(lang,'ค้นหาโดเมน','Search domains')}</button></form>
              {domainResults && <div className="mt-3 overflow-hidden rounded-2xl border border-[#e5e9f1]">{domainResults.map(r=><div key={r.domain} className="flex items-center justify-between gap-4 border-b border-[#edf0f5] px-4 py-4 last:border-0"><div className="min-w-0"><p className="truncate font-mono text-sm font-semibold text-[#17213a]">{r.domain}</p><p className="mt-1 text-[10px] text-[#828da1]">{translateDomainReason(r.reason,r.available,lang)}</p></div><span className={`shrink-0 rounded-full px-3 py-1.5 text-[9px] font-bold ${r.available ? 'bg-[#eff9e7] text-[#4e7b27]' : 'bg-[#fff3df] text-[#9b6719]'}`}>{r.available ? t(lang,'ว่าง','Available') : t(lang,'ไม่ว่าง','Unavailable')}</span></div>)}</div>}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20"><div className="relative overflow-hidden rounded-[28px] bg-[#c8ff65] px-6 py-12 sm:px-12 sm:py-16"><div className="pointer-events-none absolute -right-12 -top-24 h-72 w-72 rounded-full border-[1px] border-[#10182c]/10"/><div className="pointer-events-none absolute -right-2 -top-14 h-52 w-52 rounded-full border-[1px] border-[#10182c]/10"/><div className="relative flex flex-col gap-8 md:flex-row md:items-center md:justify-between"><div><p className="text-[10px] font-extrabold tracking-[.2em] text-[#344423]">NOVA HOSTING</p><h2 className="mt-3 max-w-2xl text-balance text-3xl font-extrabold tracking-[-.05em] text-[#10182c] sm:text-4xl">{t(lang,'พร้อมแล้ว ก็เริ่มสร้างได้เลย','When you’re ready, build something great.')}</h2><p className="mt-3 text-[12px] text-[#455334]">{t(lang,'เปิดพื้นที่ทำงานของคุณและเริ่มต้นกับ NOVA','Open your workspace and get started with NOVA.')}</p></div><button type="button" onClick={onLaunchHosting} className="inline-flex min-h-[50px] shrink-0 items-center justify-center gap-2 rounded-full bg-[#10182c] px-6 text-[11px] font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#1d2a47]">{t(lang,'ไปที่ NOVA','Go to NOVA')}<ArrowRight size={15}/></button></div></div></section>
      </main>

      <footer className="border-t border-[#e3e7ef] bg-[#f7f8fb]">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-5 py-7 text-[10px] text-[#7e889a] sm:flex-row sm:items-center sm:justify-between sm:px-8"><a href="#top" className="font-extrabold tracking-[.16em] text-[#17213a]">NOVA HOSTING<span className="text-[#4169f5]">.</span></a><p>{t(lang,'จัดการเว็บไซต์และบริการโฮสติ้งผ่านพอร์ทัล NOVA','Manage websites and hosting services through the NOVA portal.')}</p><div className="flex items-center gap-4"><button type="button" onClick={() => onOpenAuth('admin')} className="font-semibold text-[#7e889a] transition hover:text-[#17213a]">Admin</button><a href="#top" className="inline-flex items-center gap-1 font-semibold text-[#7e889a] transition hover:text-[#17213a]">{t(lang,'กลับด้านบน','Back to top')}<ArrowUpRight size={12}/></a></div></div>
      </footer>
    </div>
  );
}
