import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  Search,
  Sun,
  Moon,
  ArrowRight,
  Languages,
  Check,
  Globe2,
  Zap,
  Shield,
} from 'lucide-react';
import type { StoragePoolSummary, User } from '../../types';
import { apiRequest } from '../../api/client';
import { type Locale, t, translateDomainReason } from '../../i18n/translations';
import { NovaLogo } from '../NovaLogo';
import { SmartImage } from '../SmartImage';
import { PLANS, fadeUp, stagger } from './data';

interface DomainResult {
  domain: string;
  available: boolean;
  reason: string;
  priceThb: number;
}

const IMG = {
  hero: 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=1920&q=80',
  panel: 'https://images.unsplash.com/photo-1544197150-b99a580bb7a2?auto=format&fit=crop&w=1200&q=80',
  server: 'https://images.unsplash.com/photo-1597852074816-d9339f3f4c6f?auto=format&fit=crop&w=1000&q=80',
  code: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=1000&q=80',
  network: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1200&q=80',
  abstract: 'https://images.unsplash.com/photo-1639322537504-6427a16b0a28?auto=format&fit=crop&w=1000&q=80',
};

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
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);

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

  const freeGb = storagePool
    ? `${Math.round(storagePool.availableClusterDiskMb / 1024)} GB`
    : '652 GB';
  const nodes =
    storagePool && storagePool.onlineNodesCount > 0 ? storagePool.onlineNodesCount : 1;

  return (
    <div className="nova-console nova-home min-h-screen bg-[#05080f] text-white">
      <header className="sticky top-0 z-50 border-b border-white/[0.06] bg-[#05080f]/70 backdrop-blur-2xl">
        <div className="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
          <a href="#top" className="shrink-0">
            <NovaLogo size={34} dark />
          </a>
          <nav className="hidden md:flex items-center gap-8 text-[13px] font-medium text-white/50">
            <a href="#gallery" className="hover:text-white transition-colors">{t(lang, 'แพลตฟอร์ม', 'Platform')}</a>
            <a href="#pricing" className="hover:text-white transition-colors">{t(lang, 'ราคา', 'Pricing')}</a>
            <a href="#domains" className="hover:text-white transition-colors">{t(lang, 'โดเมน', 'Domains')}</a>
          </nav>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onToggleTheme} className="p-2 rounded-full text-white/40 hover:text-white hover:bg-white/5 transition-colors" aria-label="Theme">
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <div className="hidden sm:inline-flex items-center p-0.5 rounded-full border border-white/10 bg-white/5 text-[11px]">
              <Languages className="w-3 h-3 text-white/30 mx-1.5" />
              {(['th', 'en'] as const).map((l) => (
                <button key={l} type="button" onClick={() => onToggleLang(l)} className={`px-2.5 py-1 rounded-full font-semibold transition-colors ${lang === l ? 'bg-cyan-400 text-slate-950' : 'text-white/40 hover:text-white'}`}>
                  {l === 'th' ? 'TH' : 'EN'}
                </button>
              ))}
            </div>
            <button type="button" onClick={user ? onOpenPortal : () => onOpenAuth('login')} className="ml-1 px-4 py-2 rounded-full bg-white text-slate-950 text-xs font-bold hover:bg-cyan-300 transition-colors">
              {user ? t(lang, 'พอร์ทัล', 'Portal') : t(lang, 'เข้าสู่ระบบ', 'Sign in')}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="relative min-h-[88vh] flex items-end overflow-hidden">
          <SmartImage src={IMG.hero} alt="NOVA datacenter" className="absolute inset-0 w-full h-full object-cover" fallbackTitle="NOVA Cluster" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#05080f] via-[#05080f]/70 to-[#05080f]/30" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#05080f]/80 via-transparent to-transparent" />
          <div className="relative z-10 w-full max-w-6xl mx-auto px-5 pb-16 pt-32">
            <motion.div initial="hidden" animate="visible" variants={stagger} className="max-w-xl">
              <motion.div variants={fadeUp} className="inline-flex items-center gap-2 mb-6 px-3 py-1.5 rounded-full border border-white/15 bg-white/10 backdrop-blur text-[11px] font-semibold text-cyan-300">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                {nodes} {t(lang, 'โหนดออนไลน์', 'nodes online')} · {freeGb}
              </motion.div>
              <motion.h1 variants={fadeUp} className="font-display font-extrabold tracking-tight leading-[1.05] text-white" style={{ fontSize: 'clamp(2.75rem, 7vw, 4.75rem)' }}>
                {t(lang, 'โฮสติ้ง', 'Hosting')}<br />
                <span className="bg-gradient-to-r from-cyan-300 via-sky-200 to-violet-300 bg-clip-text text-transparent">{t(lang, 'ที่รู้สึกเร็ว', 'that feels fast')}</span>
              </motion.h1>
              <motion.p variants={fadeUp} className="mt-5 text-base sm:text-lg text-white/55 max-w-md leading-relaxed">
                {t(lang, 'NVMe · SSL · เปิดใช้ได้ทันที', 'NVMe · SSL · Live in seconds')}
              </motion.p>
              <motion.div variants={fadeUp} className="mt-8 flex flex-wrap gap-3">
                <button type="button" onClick={onLaunchHosting} className="group inline-flex items-center gap-2 px-7 py-3.5 rounded-full bg-cyan-400 text-slate-950 text-sm font-bold shadow-2xl shadow-cyan-500/30 hover:bg-cyan-300 transition-colors">
                  {t(lang, 'เริ่มเลย', 'Start free')}<ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                </button>
                <a href="#gallery" className="inline-flex items-center px-7 py-3.5 rounded-full border border-white/20 bg-white/5 backdrop-blur text-sm font-medium text-white hover:bg-white/10 transition-colors">{t(lang, 'ดูแพลตฟอร์ม', 'Explore')}</a>
              </motion.div>
            </motion.div>
          </div>
        </section>

        <section id="gallery" className="max-w-6xl mx-auto px-5 py-20 lg:py-28">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true, margin: '-80px' }} variants={stagger} className="grid grid-cols-12 gap-3 sm:gap-4 auto-rows-[140px] sm:auto-rows-[180px] lg:auto-rows-[200px]">
            <motion.div variants={fadeUp} className="col-span-12 md:col-span-7 row-span-2 relative rounded-3xl overflow-hidden group">
              <SmartImage src={IMG.panel} alt="Control plane" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute bottom-0 left-0 p-6 sm:p-8">
                <div className="w-10 h-10 rounded-2xl bg-cyan-400/20 border border-cyan-400/30 flex items-center justify-center mb-3"><Zap className="w-5 h-5 text-cyan-300" /></div>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-white">{t(lang, 'เปิดใช้ทันที', 'Instant launch')}</h3>
                <p className="mt-1 text-sm text-white/50 max-w-xs">{t(lang, 'โปรวิชันโหนดอัตโนมัติ', 'Automated node provisioning')}</p>
              </div>
            </motion.div>
            <motion.div variants={fadeUp} className="col-span-6 md:col-span-5 row-span-2 relative rounded-3xl overflow-hidden group">
              <SmartImage src={IMG.server} alt="NVMe servers" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
              <div className="absolute bottom-0 left-0 p-5 sm:p-6">
                <p className="font-display text-3xl sm:text-4xl font-extrabold text-white tracking-tight">{freeGb}</p>
                <p className="mt-1 text-sm text-white/50">{t(lang, 'NVMe พร้อมใช้', 'NVMe ready')}</p>
              </div>
            </motion.div>
            <motion.div variants={fadeUp} className="col-span-12 sm:col-span-6 md:col-span-4 relative rounded-3xl overflow-hidden group min-h-[160px]">
              <SmartImage src={IMG.network} alt="Global network" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
              <div className="absolute inset-0 bg-black/50" />
              <div className="absolute inset-0 flex flex-col justify-end p-5">
                <Globe2 className="w-5 h-5 text-cyan-300 mb-2" />
                <p className="font-semibold text-white text-sm">Cloudflare DNS</p>
              </div>
            </motion.div>
            <motion.div variants={fadeUp} className="col-span-6 md:col-span-4 relative rounded-3xl overflow-hidden group min-h-[160px]">
              <SmartImage src={IMG.code} alt="Developer tools" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
              <div className="absolute inset-0 bg-black/55" />
              <div className="absolute inset-0 flex flex-col justify-end p-5">
                <p className="font-mono text-cyan-300 text-xs mb-1">PHP 8.3</p>
                <p className="font-semibold text-white text-sm">{t(lang, 'ไฟล์ · MySQL · SSL', 'Files · MySQL · SSL')}</p>
              </div>
            </motion.div>
            <motion.div variants={fadeUp} className="col-span-6 md:col-span-4 relative rounded-3xl overflow-hidden group min-h-[160px] border border-white/10 bg-gradient-to-br from-cyan-500/20 via-[#0a1628] to-violet-500/20">
              <div className="absolute inset-0 flex flex-col justify-end p-5">
                <Shield className="w-5 h-5 text-cyan-300 mb-2" />
                <p className="font-semibold text-white text-sm">{t(lang, 'แยกบัญชีปลอดภัย', 'Isolated accounts')}</p>
                <p className="text-xs text-white/40 mt-1">{t(lang, 'เข้ารหัสฝั่งเซิร์ฟเวอร์', 'Server-side encryption')}</p>
              </div>
            </motion.div>
          </motion.div>
        </section>

        <section id="pricing" className="border-t border-white/[0.06] py-20 lg:py-28">
          <div className="max-w-6xl mx-auto px-5">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-6 mb-12">
              <div>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">{t(lang, 'เลือกราคา', 'Pick a plan')}</h2>
                <p className="mt-2 text-white/40 text-sm">{t(lang, 'เริ่มฟรี อัปเกรดเมื่อพร้อม', 'Start free. Upgrade anytime.')}</p>
              </div>
              <div className="inline-flex self-start p-1 rounded-full border border-white/10 bg-white/5">
                <button type="button" onClick={() => setBillingCycle('monthly')} className={`px-4 py-2 rounded-full text-xs font-bold transition-colors ${billingCycle === 'monthly' ? 'bg-white text-slate-950' : 'text-white/50 hover:text-white'}`}>{t(lang, 'รายเดือน', 'Monthly')}</button>
                <button type="button" onClick={() => setBillingCycle('yearly')} className={`px-4 py-2 rounded-full text-xs font-bold transition-colors ${billingCycle === 'yearly' ? 'bg-white text-slate-950' : 'text-white/50 hover:text-white'}`}>{t(lang, 'รายปี', 'Yearly')} −20%</button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {PLANS.map((plan) => {
                const isPaid = plan.id !== 'starter';
                let price = lang === 'en' ? plan.priceEn : plan.priceTh;
                if (isPaid && billingCycle === 'yearly') price = String(Math.round(Number(price) * 0.8));
                const features = lang === 'th' ? plan.featuresTh : plan.featuresEn;
                return (
                  <div key={plan.id} className={`relative flex flex-col rounded-[28px] p-7 transition-transform hover:-translate-y-1 ${plan.popular ? 'bg-gradient-to-b from-cyan-400/15 to-white/[0.03] border border-cyan-400/40 shadow-2xl shadow-cyan-500/10' : 'bg-white/[0.03] border border-white/[0.08]'}`}>
                    {plan.popular && <span className="absolute -top-3 left-7 px-3 py-1 rounded-full bg-cyan-400 text-slate-950 text-[10px] font-bold uppercase tracking-wide">{t(lang, 'ยอดนิยม', 'Popular')}</span>}
                    <p className="text-sm font-semibold text-white/50">{t(lang, plan.th, plan.en)}</p>
                    <div className="mt-4 flex items-baseline gap-1">
                      {isPaid && <span className="text-lg text-white/40">{lang === 'th' ? '฿' : '$'}</span>}
                      <span className="font-display text-5xl font-extrabold tracking-tight">{price}</span>
                      {isPaid && <span className="text-sm text-white/35">/{t(lang, 'ด.', 'mo')}</span>}
                    </div>
                    <ul className="mt-8 space-y-3 flex-1">
                      {features.slice(0, 4).map((f) => (
                        <li key={f} className="flex items-center gap-2.5 text-sm text-white/55"><Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />{f}</li>
                      ))}
                    </ul>
                    <button type="button" onClick={onLaunchHosting} className={`mt-8 w-full py-3.5 rounded-2xl text-sm font-bold transition-colors ${plan.popular ? 'bg-cyan-400 text-slate-950 hover:bg-cyan-300' : 'bg-white/10 text-white hover:bg-white/15'}`}>
                      {t(lang, plan.ctaTh, plan.ctaEn)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section id="domains" className="border-t border-white/[0.06] py-20">
          <div className="max-w-2xl mx-auto px-5 text-center">
            <h2 className="font-display text-3xl font-bold tracking-tight">{t(lang, 'ค้นหาโดเมน', 'Find a domain')}</h2>
            <form onSubmit={handleDomainSearch} className="mt-8 flex items-center gap-2 p-2 rounded-full border border-white/10 bg-white/[0.04]">
              <Search className="w-4 h-4 text-white/30 ml-3 shrink-0" />
              <input type="text" value={domainQuery} onChange={(e) => setDomainQuery(e.target.value)} placeholder="myproject.com" className="flex-1 bg-transparent text-sm text-white placeholder:text-white/25 focus:outline-none py-2.5" />
              <button type="submit" disabled={searchingDomain} className="px-5 py-2.5 rounded-full bg-cyan-400 text-slate-950 text-xs font-bold hover:bg-cyan-300 disabled:opacity-60 shrink-0">
                {searchingDomain ? '…' : t(lang, 'ค้นหา', 'Search')}
              </button>
            </form>
            {domainResults && (
              <div className="mt-4 rounded-3xl border border-white/10 bg-white/[0.03] overflow-hidden text-left">
                {domainResults.map((r) => (
                  <div key={r.domain} className="px-5 py-3.5 flex items-center justify-between gap-4 border-b border-white/5 last:border-0">
                    <div>
                      <p className="font-mono text-sm font-semibold">{r.domain}</p>
                      <p className="text-[11px] text-white/35">{translateDomainReason(r.reason, r.available, lang)}</p>
                    </div>
                    <span className={`text-xs font-bold ${r.available ? 'text-emerald-400' : 'text-amber-400'}`}>{r.available ? t(lang, 'ว่าง', 'Free') : t(lang, 'ใช้แล้ว', 'Taken')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="relative py-24 overflow-hidden">
          <SmartImage src={IMG.abstract} alt="" className="absolute inset-0 w-full h-full object-cover opacity-40" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#05080f] via-[#05080f]/85 to-[#05080f]/60" />
          <div className="relative z-10 max-w-3xl mx-auto px-5 text-center">
            <h2 className="font-display font-extrabold tracking-tight text-white" style={{ fontSize: 'clamp(2rem, 5vw, 3.25rem)' }}>
              {t(lang, 'พร้อมขึ้นออนไลน์?', 'Ready to go live?')}
            </h2>
            <button type="button" onClick={onLaunchHosting} className="mt-8 inline-flex items-center gap-2 px-8 py-4 rounded-full bg-white text-slate-950 text-sm font-bold hover:bg-cyan-300 transition-colors shadow-2xl shadow-white/10">
              {t(lang, 'เริ่มใช้งานฟรี', 'Start free')}<ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.06] py-10">
        <div className="max-w-6xl mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <NovaLogo size={28} withWordmark dark />
          <div className="flex items-center gap-6 text-xs text-white/30">
            <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-white transition-colors">{t(lang, 'ข้อกำหนด', 'Terms')}</button>
            <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-white transition-colors">{t(lang, 'ความเป็นส่วนตัว', 'Privacy')}</button>
            <button type="button" onClick={() => onOpenAuth('admin')} className="hover:text-white transition-colors">Admin</button>
          </div>
        </div>
      </footer>

      {legalModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl border border-white/10 bg-[#0a101c] p-7 space-y-4">
            <h3 className="font-display text-lg font-bold">{legalModal === 'terms' ? t(lang, 'ข้อกำหนดการใช้งาน', 'Terms of Service') : t(lang, 'นโยบายความเป็นส่วนตัว', 'Privacy Policy')}</h3>
            <p className="text-sm text-white/50 leading-relaxed">{t(lang, 'การใช้บริการ NOVA Hosting ถือว่าคุณยอมรับเงื่อนไขที่เกี่ยวข้อง', 'By using NOVA Hosting you accept the applicable terms.')}</p>
            <button type="button" onClick={() => setLegalModal(null)} className="w-full py-3 rounded-2xl bg-cyan-400 text-slate-950 text-sm font-bold hover:bg-cyan-300">{t(lang, 'ปิด', 'Close')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
