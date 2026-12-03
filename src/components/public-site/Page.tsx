import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  Search,
  Sun,
  Moon,
  ArrowRight,
  Languages,
  Check,
} from 'lucide-react';
import type { StoragePoolSummary, User } from '../../types';
import { apiRequest } from '../../api/client';
import { type Locale, t, translateDomainReason } from '../../i18n/translations';
import { NovaLogo } from '../NovaLogo';
import { SmartImage } from '../SmartImage';
import { PLANS } from './data';

interface DomainResult {
  domain: string;
  available: boolean;
  reason: string;
  priceThb: number;
}

const ease = [0.16, 1, 0.3, 1] as const;

const fade = {
  hidden: { opacity: 0, y: 28 },
  show: (i = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.85, delay: i * 0.1, ease },
  }),
};

const IMG = {
  hero: 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=2400&q=85',
  side: 'https://images.unsplash.com/photo-1544197150-b99a580bb7a2?auto=format&fit=crop&w=1400&q=85',
  wide: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=2000&q=85',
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
    ? `${Math.round(storagePool.availableClusterDiskMb / 1024)}`
    : '652';
  const nodes =
    storagePool && storagePool.onlineNodesCount > 0 ? storagePool.onlineNodesCount : 1;

  return (
    <div className="nova-console nova-home min-h-screen bg-[#03060c] text-[#f2f5f8] selection:bg-cyan-400/30">
      <header className="fixed top-0 inset-x-0 z-50">
        <div className="absolute inset-0 bg-[#03060c]/55 backdrop-blur-xl border-b border-white/[0.06]" />
        <div className="relative max-w-[1120px] mx-auto px-6 h-[68px] flex items-center justify-between">
          <a href="#top" className="relative z-10"><NovaLogo size={32} dark /></a>
          <nav className="hidden md:flex items-center gap-9 text-[13px] font-medium text-white/45">
            <a href="#product" className="hover:text-white transition-colors duration-300">{t(lang, 'ผลิตภัณฑ์', 'Product')}</a>
            <a href="#pricing" className="hover:text-white transition-colors duration-300">{t(lang, 'ราคา', 'Pricing')}</a>
            <a href="#domains" className="hover:text-white transition-colors duration-300">{t(lang, 'โดเมน', 'Domains')}</a>
          </nav>
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={onToggleTheme} className="p-2 rounded-full text-white/35 hover:text-white hover:bg-white/[0.06] transition-all">
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <div className="hidden sm:flex items-center rounded-full border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11px]">
              {(['th', 'en'] as const).map((l) => (
                <button key={l} type="button" onClick={() => onToggleLang(l)} className={`px-2.5 py-1 rounded-full font-semibold transition-all ${lang === l ? 'bg-white text-[#03060c]' : 'text-white/40 hover:text-white'}`}>
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
            <button type="button" onClick={user ? onOpenPortal : () => onOpenAuth('login')} className="ml-1 px-4 py-2 rounded-full text-[12px] font-semibold text-white/70 hover:text-white transition-colors">
              {user ? t(lang, 'พอร์ทัล', 'Portal') : t(lang, 'เข้าสู่ระบบ', 'Log in')}
            </button>
            <button type="button" onClick={onLaunchHosting} className="px-4 py-2 rounded-full bg-white text-[#03060c] text-[12px] font-bold hover:bg-cyan-200 transition-colors">
              {t(lang, 'เริ่มต้น', 'Get started')}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="relative pt-[68px]">
          <div className="relative h-[min(92vh,920px)] min-h-[640px] overflow-hidden">
            <SmartImage src={IMG.hero} alt="" className="absolute inset-0 w-full h-full object-cover scale-105" />
            <div className="absolute inset-0 bg-[#03060c]/45" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#03060c] via-[#03060c]/50 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#03060c]/80 via-[#03060c]/20 to-transparent" />
            <div className="absolute bottom-0 inset-x-0 h-40 bg-gradient-to-t from-[#03060c] to-transparent" />
            <div className="relative z-10 h-full max-w-[1120px] mx-auto px-6 flex flex-col justify-end pb-16 sm:pb-24">
              <motion.div initial="hidden" animate="show" className="max-w-[640px]">
                <motion.p custom={0} variants={fade} className="text-[12px] font-medium tracking-[0.22em] uppercase text-cyan-300/90 mb-6">NOVA · Multi-node platform</motion.p>
                <motion.h1 custom={1} variants={fade} className="font-display font-semibold tracking-[-0.04em] text-[#e8edf4] leading-[1.02]" style={{ fontSize: 'clamp(3rem, 8vw, 5.25rem)' }}>
                  {t(lang, 'โครงสร้างพื้นฐาน', 'Infrastructure')}<br />
                  <span className="text-white/90">{t(lang, 'สำหรับเว็บที่จริงจัง', 'for serious sites')}</span>
                </motion.h1>
                <motion.p custom={2} variants={fade} className="mt-6 text-[17px] leading-relaxed text-[#b6c0cf] max-w-md">
                  {t(lang, 'NVMe · SSL · จัดสรรโหนดอัตโนมัติ', 'NVMe storage. Free SSL. Automatic nodes.')}
                </motion.p>
                <motion.div custom={3} variants={fade} className="mt-10 flex flex-wrap items-center gap-3">
                  <button type="button" onClick={onLaunchHosting} className="group inline-flex items-center gap-2.5 h-12 px-7 rounded-full bg-white text-[#03060c] text-[14px] font-semibold hover:bg-cyan-200 transition-colors">
                    {t(lang, 'เริ่มใช้งานฟรี', 'Start for free')}<ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                  </button>
                  <a href="#product" className="inline-flex items-center h-12 px-7 rounded-full border border-white/15 text-[14px] font-medium text-white/80 hover:bg-white/[0.06] hover:text-white transition-colors">{t(lang, 'ดูรายละเอียด', 'See product')}</a>
                </motion.div>
              </motion.div>
            </div>
          </div>

          <div className="relative z-20 max-w-[1120px] mx-auto px-6 -mt-8">
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.55, duration: 0.8, ease }} className="grid grid-cols-2 md:grid-cols-4 rounded-2xl border border-white/[0.08] bg-[#0a0f18]/90 backdrop-blur-2xl overflow-hidden shadow-2xl shadow-black/40">
              {[{ k: freeGb, u: 'GB', l: t(lang, 'NVMe ว่าง', 'NVMe free') }, { k: String(nodes), u: '', l: t(lang, 'โหนดออนไลน์', 'Nodes online') }, { k: '8.3', u: '', l: 'PHP' }, { k: '99.9', u: '%', l: 'Uptime target' }].map((s, i) => (
                <div key={s.l} className={`px-6 py-5 ${i > 0 ? 'border-l border-white/[0.06]' : ''}`}>
                  <p className="font-display text-[28px] font-semibold tracking-tight text-white tabular-nums">{s.k}{s.u && <span className="text-[16px] text-white/35 ml-0.5">{s.u}</span>}</p>
                  <p className="mt-1 text-[12px] text-white/35">{s.l}</p>
                </div>
              ))}
            </motion.div>
          </div>
        </section>

        <section id="product" className="max-w-[1120px] mx-auto px-6 pt-28 pb-12">
          <div className="grid lg:grid-cols-12 gap-12 lg:gap-16 items-center">
            <motion.div className="lg:col-span-5" initial="hidden" whileInView="show" viewport={{ once: true, margin: '-100px' }}>
              <motion.p custom={0} variants={fade} className="text-[12px] font-medium tracking-[0.2em] uppercase text-cyan-400/80 mb-4">{t(lang, 'ผลิตภัณฑ์', 'Product')}</motion.p>
              <motion.h2 custom={1} variants={fade} className="font-display text-[clamp(1.85rem,4vw,2.75rem)] font-semibold tracking-[-0.03em] leading-[1.15] text-white">
                {t(lang, 'ทุกอย่างที่ต้องใช้', 'Everything you need')}<br />
                <span className="text-white/40">{t(lang, 'ไม่มีอะไรเกินจำเป็น', "Nothing you don't.")}</span>
              </motion.h2>
              <motion.ul custom={2} variants={fade} className="mt-10 space-y-5">
                {[
                  { th: 'โปรวิชันในไม่กี่วินาที', en: 'Provision in seconds', dth: 'เลือกโหนดและสร้างไซต์ให้อัตโนมัติ', den: 'Node selection and site setup, automated.' },
                  { th: 'Cloudflare DNS + SSL', en: 'Cloudflare DNS + SSL', dth: 'ซิงก์เรคคอร์ดและใบรับรองให้เอง', den: 'Records and certificates handled for you.' },
                  { th: 'แยกบัญชีอย่างปลอดภัย', en: 'Hard isolation', dth: 'เข้ารหัสโทเคนฝั่งเซิร์ฟเวอร์', den: 'Server-side encrypted credentials.' },
                ].map((item) => (
                  <li key={item.en} className="flex gap-4">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
                    <div>
                      <p className="text-[15px] font-medium text-white">{t(lang, item.th, item.en)}</p>
                      <p className="mt-0.5 text-[13px] text-white/40">{t(lang, item.dth, item.den)}</p>
                    </div>
                  </li>
                ))}
              </motion.ul>
            </motion.div>
            <motion.div className="lg:col-span-7" initial={{ opacity: 0, scale: 0.98 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true, margin: '-80px' }} transition={{ duration: 1, ease }}>
              <div className="relative aspect-[4/3] rounded-[28px] overflow-hidden border border-white/[0.08] shadow-2xl shadow-black/50">
                <SmartImage src={IMG.side} alt="" className="absolute inset-0 w-full h-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-tr from-[#03060c]/50 via-transparent to-cyan-500/10" />
              </div>
            </motion.div>
          </div>
        </section>

        <section className="max-w-[1120px] mx-auto px-6 py-16">
          <motion.div initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.9, ease }} className="relative aspect-[21/9] rounded-[28px] overflow-hidden border border-white/[0.07]">
            <SmartImage src={IMG.wide} alt="" className="absolute inset-0 w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#03060c]/75 via-[#03060c]/25 to-transparent" />
            <div className="absolute inset-0 flex items-center">
              <div className="px-8 sm:px-12 max-w-md">
                <p className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-white leading-snug">{t(lang, 'ออกแบบมาให้เงี่ยบและเร็ว', 'Built to be quiet and fast')}</p>
                <p className="mt-3 text-[14px] text-white/45 leading-relaxed">{t(lang, 'โฟกัสที่งานของคุณ ไม่ใช่การตั้งค่าเซิร์ฟเวอร์', 'Focus on your work\u2014not server configuration.')}</p>
              </div>
            </div>
          </motion.div>
        </section>

        <section id="pricing" className="max-w-[1120px] mx-auto px-6 py-24">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6 mb-14">
            <div>
              <p className="text-[12px] font-medium tracking-[0.2em] uppercase text-cyan-400/80 mb-3">{t(lang, 'ราคา', 'Pricing')}</p>
              <h2 className="font-display text-[clamp(1.85rem,4vw,2.75rem)] font-semibold tracking-[-0.03em] text-white">{t(lang, 'เรียบง่าย ชัดเจน', 'Simple. Clear.')}</h2>
            </div>
            <div className="inline-flex self-start rounded-full border border-white/[0.08] bg-white/[0.03] p-1">
              <button type="button" onClick={() => setBillingCycle('monthly')} className={`px-4 py-2 rounded-full text-[12px] font-semibold transition-all ${billingCycle === 'monthly' ? 'bg-white text-[#03060c]' : 'text-white/40 hover:text-white'}`}>{t(lang, 'รายเดือน', 'Monthly')}</button>
              <button type="button" onClick={() => setBillingCycle('yearly')} className={`px-4 py-2 rounded-full text-[12px] font-semibold transition-all ${billingCycle === 'yearly' ? 'bg-white text-[#03060c]' : 'text-white/40 hover:text-white'}`}>{t(lang, 'รายปี', 'Yearly')} · −20%</button>
            </div>
          </div>
          <div className="grid md:grid-cols-3 gap-4">
            {PLANS.map((plan) => {
              const isPaid = plan.id !== 'starter';
              let price = lang === 'en' ? plan.priceEn : plan.priceTh;
              if (isPaid && billingCycle === 'yearly') price = String(Math.round(Number(price) * 0.8));
              const features = (lang === 'th' ? plan.featuresTh : plan.featuresEn).slice(0, 4);
              return (
                <div key={plan.id} className={`relative flex flex-col rounded-[24px] p-8 transition-transform duration-500 hover:-translate-y-1 ${plan.popular ? 'bg-white text-[#03060c] shadow-2xl shadow-white/10' : 'bg-white/[0.03] border border-white/[0.07] text-white'}`}>
                  {plan.popular && <span className="absolute -top-3 left-8 px-3 py-1 rounded-full bg-cyan-400 text-[#03060c] text-[10px] font-bold tracking-wide uppercase">{t(lang, 'แนะนำ', 'Recommended')}</span>}
                  <p className={`text-[13px] font-medium ${plan.popular ? 'text-[#03060c]/50' : 'text-white/40'}`}>{t(lang, plan.th, plan.en)}</p>
                  <div className="mt-5 flex items-baseline gap-1">
                    {isPaid && <span className={`text-lg ${plan.popular ? 'text-[#03060c]/40' : 'text-white/30'}`}>{lang === 'th' ? '฿' : '$'}</span>}
                    <span className="font-display text-[52px] font-semibold tracking-tight leading-none">{price}</span>
                    {isPaid && <span className={`text-[13px] ${plan.popular ? 'text-[#03060c]/40' : 'text-white/30'}`}>/{t(lang, 'เดือน', 'mo')}</span>}
                  </div>
                  <ul className="mt-8 space-y-3 flex-1">
                    {features.map((f) => (
                      <li key={f} className={`flex items-center gap-2.5 text-[13px] ${plan.popular ? 'text-[#03060c]/65' : 'text-white/50'}`}>
                        <Check className={`w-3.5 h-3.5 shrink-0 ${plan.popular ? 'text-cyan-600' : 'text-cyan-400'}`} />{f}
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={onLaunchHosting} className={`mt-10 w-full h-12 rounded-full text-[13px] font-semibold transition-colors ${plan.popular ? 'bg-[#03060c] text-white hover:bg-[#0c1524]' : 'bg-white/[0.08] text-white hover:bg-white/[0.12]'}`}>
                    {t(lang, plan.ctaTh, plan.ctaEn)}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <section id="domains" className="border-t border-white/[0.05] py-24">
          <div className="max-w-[560px] mx-auto px-6 text-center">
            <h2 className="font-display text-[clamp(1.75rem,3.5vw,2.25rem)] font-semibold tracking-tight text-white">{t(lang, 'ค้นหาโดเมน', 'Find a domain')}</h2>
            <form onSubmit={handleDomainSearch} className="mt-8 flex items-center gap-2 h-14 rounded-full border border-white/[0.1] bg-white/[0.03] pl-5 pr-1.5 focus-within:border-cyan-400/40 focus-within:bg-white/[0.05] transition-colors">
              <Search className="w-4 h-4 text-white/25 shrink-0" />
              <input type="text" value={domainQuery} onChange={(e) => setDomainQuery(e.target.value)} placeholder="yourname.com" className="flex-1 bg-transparent text-[14px] text-white placeholder:text-white/25 focus:outline-none" />
              <button type="submit" disabled={searchingDomain} className="h-11 px-6 rounded-full bg-white text-[#03060c] text-[12px] font-bold hover:bg-cyan-200 disabled:opacity-50 transition-colors shrink-0">{searchingDomain ? '…' : t(lang, 'ค้นหา', 'Search')}</button>
            </form>
            {domainResults && (
              <div className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.02] overflow-hidden text-left">
                {domainResults.map((r) => (
                  <div key={r.domain} className="px-5 py-3.5 flex items-center justify-between gap-4 border-b border-white/[0.05] last:border-0">
                    <div>
                      <p className="font-mono text-[13px] font-medium text-white">{r.domain}</p>
                      <p className="text-[11px] text-white/30">{translateDomainReason(r.reason, r.available, lang)}</p>
                    </div>
                    <span className={`text-[11px] font-semibold ${r.available ? 'text-emerald-400' : 'text-amber-400/90'}`}>{r.available ? t(lang, 'ว่าง', 'Available') : t(lang, 'ใช้แล้ว', 'Taken')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="max-w-[1120px] mx-auto px-6 pb-28">
          <div className="relative rounded-[32px] overflow-hidden border border-white/[0.07] px-8 py-20 sm:py-24 text-center">
            <div className="absolute inset-0 bg-gradient-to-br from-cyan-500/[0.12] via-[#0a1220] to-violet-600/[0.1]" />
            <div className="absolute inset-0 opacity-[0.4]" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.06) 1px, transparent 0)', backgroundSize: '24px 24px' }} />
            <div className="relative z-10">
              <h2 className="font-display text-[clamp(1.85rem,4vw,2.75rem)] font-semibold tracking-tight text-white">{t(lang, 'พร้อมเริ่มต้นหรือยัง', 'Ready when you are')}</h2>
              <p className="mt-3 text-[15px] text-white/40">{t(lang, 'ไม่มีบัตรเครดิตสำหรับแพ็กเกจฟรี', 'No card required on the free plan')}</p>
              <button type="button" onClick={onLaunchHosting} className="mt-8 group inline-flex items-center gap-2 h-12 px-8 rounded-full bg-white text-[#03060c] text-[14px] font-semibold hover:bg-cyan-200 transition-colors">
                {t(lang, 'สร้างบัญชีฟรี', 'Create free account')}<ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.05]">
        <div className="max-w-[1120px] mx-auto px-6 h-20 flex items-center justify-between">
          <NovaLogo size={26} withWordmark dark />
          <div className="flex items-center gap-6 text-[12px] text-white/30">
            <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-white transition-colors">{t(lang, 'ข้อกำหนด', 'Terms')}</button>
            <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-white transition-colors">{t(lang, 'ความเป็นส่วนตัว', 'Privacy')}</button>
            <button type="button" onClick={() => onOpenAuth('admin')} className="hover:text-white transition-colors">Admin</button>
          </div>
        </div>
      </footer>

      {legalModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl border border-white/10 bg-[#0a0f18] p-8 space-y-4">
            <h3 className="font-display text-lg font-semibold text-white">{legalModal === 'terms' ? t(lang, 'ข้อกำหนดการใช้งาน', 'Terms of Service') : t(lang, 'นโยบายความเป็นส่วนตัว', 'Privacy Policy')}</h3>
            <p className="text-[14px] text-white/45 leading-relaxed">{t(lang, 'การใช้บริการ NOVA Hosting ถือว่าคุณยอมรับเงื่อนไขที่เกี่ยวข้อง', 'By using NOVA Hosting you accept the applicable terms.')}</p>
            <button type="button" onClick={() => setLegalModal(null)} className="w-full h-11 rounded-full bg-white text-[#03060c] text-[13px] font-semibold hover:bg-cyan-200">{t(lang, 'ปิด', 'Close')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
