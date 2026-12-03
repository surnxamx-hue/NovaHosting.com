import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Shield,
  UserPlus,
  Languages,
  Mail,
  Lock,
  User,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Sparkles,
} from 'lucide-react';
import { apiRequest, setAuthToken } from '../api/client';
import type { User as AppUser } from '../types';
import { type Locale, t } from '../i18n/translations';
import { NovaLogo } from './NovaLogo';

export function AuthView({
  initialMode,
  lang,
  onToggleLang,
  onBack,
  onSuccess,
  onNotify,
}: {
  initialMode: 'login' | 'register' | 'admin';
  lang: Locale;
  onToggleLang: (next?: Locale) => void;
  onBack: () => void;
  onSuccess: (user: AppUser) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [mode, setMode] = useState<'login' | 'register' | 'admin' | 'forgot'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [company, setCompany] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [needs2FA, setNeeds2FA] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [adminClaimed, setAdminClaimed] = useState(true);
  const [envPasscodeConfigured, setEnvPasscodeConfigured] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    apiRequest<{ adminClaimed: boolean; envPasscodeConfigured: boolean }>('/auth/status')
      .then((s) => {
        setAdminClaimed(s.adminClaimed);
        setEnvPasscodeConfigured(s.envPasscodeConfigured);
      })
      .catch(() => {});
  }, []);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ token?: string; user?: AppUser; requiresTwoFactor?: boolean }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, twoFactorCode: needs2FA ? twoFactorCode : undefined, rememberMe }),
      });
      if (res.requiresTwoFactor) {
        setNeeds2FA(true);
        onNotify('info', t(lang, 'ต้องการยืนยันตัวตน 2 ขั้นตอน (2FA)', 'Two-Factor Verification Required'), t(lang, 'กรอกรหัส Authenticator 6 หลัก หรือ Recovery Code', 'Enter your 6-digit authenticator code or recovery code.'));
        return;
      }
      if (res.token && res.user) {
        setAuthToken(res.token);
        onNotify('success', t(lang, 'เข้าสู่ระบบสำเร็จ', 'Signed in'), t(lang, `ยินดีต้อนรับกลับมา, ${res.user.full_name}`, `Welcome back, ${res.user.full_name}`));
        onSuccess(res.user);
      }
    } catch (err) {
      onNotify('error', t(lang, 'เข้าสู่ระบบไม่สำเร็จ', 'Sign-in failed'), err instanceof Error ? err.message : t(lang, 'กรุณาตรวจสอบอีเมลและรหัสผ่าน', 'Check your credentials'));
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AppUser }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, fullName, company }),
      });
      setAuthToken(res.token);
      onNotify('success', t(lang, 'สร้างบัญชีสำเร็จ', 'Account created'), t(lang, 'พอร์ทัลลูกค้า NOVA ของคุณพร้อมใช้งานแล้ว', 'Your NOVA Customer Portal is ready.'));
      onSuccess(res.user);
    } catch (err) {
      onNotify('error', t(lang, 'สมัครสมาชิกไม่สำเร็จ', 'Registration failed'), err instanceof Error ? err.message : t(lang, 'ข้อมูลไม่ถูกต้อง', 'Invalid input'));
    } finally {
      setLoading(false);
    }
  }

  async function handleAdminClaim(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AppUser }>('/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({ email, fullName: fullName || 'Platform Super Admin', password, passcode: envPasscodeConfigured ? passcode : undefined }),
      });
      setAuthToken(res.token);
      onNotify('success', t(lang, 'Super Admin พร้อมใช้งาน', 'Super Admin Ready'), t(lang, 'เปิดใช้งานสิทธิ์ผู้ดูแลระบบ Control Plane แล้ว', 'Control plane administrative privileges active.'));
      onSuccess(res.user);
    } catch (err) {
      onNotify('error', t(lang, 'ตั้งค่าผู้ดูแลไม่สำเร็จ', 'Admin bootstrap failed'), err instanceof Error ? err.message : t(lang, 'ถูกปฏิเสธ', 'Denied'));
    } finally {
      setLoading(false);
    }
  }

  const fieldCls =
    'w-full pl-11 pr-4 py-3 rounded-2xl border border-white/10 bg-white/[0.04] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/20 transition-all';
  const labelCls = 'block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2';

  const title =
    mode === 'login'
      ? t(lang, 'ยินดีต้อนรับกลับ', 'Welcome back')
      : mode === 'register'
        ? t(lang, 'สร้างบัญชีใหม่', 'Create your account')
        : mode === 'admin'
          ? adminClaimed
            ? t(lang, 'เข้าสู่ระบบผู้ดูแล', 'Admin sign in')
            : t(lang, 'ตั้งค่า Super Admin', 'Claim Super Admin')
          : t(lang, 'รีเซ็ตรหัสผ่าน', 'Reset password');

  const subtitle =
    mode === 'login'
      ? t(lang, 'เข้าสู่ NOVA Portal เพื่อจัดการโฮสติ้งของคุณ', 'Sign in to NOVA Portal to manage your hosting')
      : mode === 'register'
        ? t(lang, 'เริ่มต้นใช้งาน NVMe hosting ได้ในไม่กี่วินาที', 'Get NVMe hosting ready in seconds')
        : mode === 'admin'
          ? t(lang, 'คอนโซล Control Plane สำหรับผู้ดูแลระบบ', 'Control plane console for administrators')
          : t(lang, 'เราจะส่งลิงก์รีเซ็ตไปที่อีเมลของคุณ', 'We will send a reset link to your email');

  return (
    <div className="nova-console nova-auth relative min-h-screen flex flex-col overflow-hidden">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 bg-[#05080f]" />
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 h-[520px] w-[520px] rounded-full bg-cyan-500/15 blur-[120px]" />
        <div className="absolute bottom-0 right-0 h-[380px] w-[380px] rounded-full bg-violet-600/10 blur-[100px]" />
        <div className="absolute top-1/3 left-0 h-[240px] w-[240px] rounded-full bg-sky-500/10 blur-[80px]" />
        <div className="absolute inset-0 opacity-[0.35]" style={{ backgroundImage: 'linear-gradient(rgba(34,211,238,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(34,211,238,0.04) 1px, transparent 1px)', backgroundSize: '48px 48px' }} />
      </div>

      <div className="relative z-10 flex items-center justify-between px-5 sm:px-8 py-5">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-xs font-medium text-slate-400 hover:text-white transition-colors">
          <ArrowLeft className="w-3.5 h-3.5" />
          {t(lang, 'กลับหน้าหลัก', 'Back to home')}
        </button>
        <div className="inline-flex items-center p-0.5 rounded-full border border-white/10 bg-white/5 text-xs backdrop-blur" role="group">
          <Languages className="w-3.5 h-3.5 text-slate-500 mx-2 shrink-0" />
          <button type="button" onClick={() => onToggleLang('th')} className={`px-3 py-1.5 rounded-full font-medium transition-colors ${lang === 'th' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'}`}>ไทย</button>
          <button type="button" onClick={() => onToggleLang('en')} className={`px-3 py-1.5 rounded-full font-medium transition-colors ${lang === 'en' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'}`}>EN</button>
        </div>
      </div>

      <div className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 pb-12">
        <div className="w-full max-w-[440px]">
          <div className="text-center mb-8">
            <div className="inline-flex mb-5"><NovaLogo size={44} dark /></div>
            <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold text-white tracking-tight">{title}</h1>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">{subtitle}</p>
          </div>

          <div className="rounded-[28px] border border-white/10 bg-white/[0.03] backdrop-blur-2xl shadow-[0_24px_80px_rgba(0,0,0,0.45)] p-6 sm:p-8">
            {mode !== 'forgot' && (
              <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-black/30 border border-white/5 mb-6">
                {([{ id: 'login' as const, th: 'เข้าสู่ระบบ', en: 'Sign in' }, { id: 'register' as const, th: 'สมัครสมาชิก', en: 'Register' }, { id: 'admin' as const, th: 'ผู้ดูแล', en: 'Admin' }] as const).map((tab) => (
                  <button key={tab.id} type="button" onClick={() => { setMode(tab.id); setNeeds2FA(false); }} className={`py-2.5 text-xs font-semibold rounded-xl transition-all ${
                    mode === tab.id ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/25' : 'text-slate-400 hover:text-white'
                  }`}>{t(lang, tab.th, tab.en)}</button>
                ))}
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className={labelCls}>{t(lang, 'อีเมล', 'Email')}</label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@domain.com" className={fieldCls} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>{t(lang, 'รหัสผ่าน', 'Password')}</label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input type={showPassword ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className={`${fieldCls} pr-12`} />
                    <button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300">
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                {needs2FA && (
                  <div>
                    <label className={labelCls}>{t(lang, 'รหัสยืนยัน 2FA', '2FA code')}</label>
                    <div className="relative">
                      <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                      <input type="text" required value={twoFactorCode} onChange={(e) => setTwoFactorCode(e.target.value)} placeholder={t(lang, 'รหัส 6 หลัก', '6-digit code')} className={`${fieldCls} font-mono tracking-widest`} />
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between text-xs pt-0.5">
                  <label className="inline-flex items-center gap-2 text-slate-400 cursor-pointer">
                    <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="rounded border-white/20 bg-white/5 text-cyan-500" />
                    {t(lang, 'จดจำฉัน (30 วัน)', 'Remember me (30d)')}
                  </label>
                  <button type="button" onClick={() => setMode('forgot')} className="text-cyan-400 hover:text-cyan-300 font-medium">{t(lang, 'ลืมรหัสผ่าน?', 'Forgot password?')}</button>
                </div>
                <button type="submit" disabled={loading} className="w-full mt-2 py-3.5 rounded-2xl bg-gradient-to-r from-cyan-400 to-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 hover:from-cyan-300 hover:to-cyan-400 disabled:opacity-60 transition-all">
                  {loading ? t(lang, 'กำลังเข้าสู่ระบบ...', 'Signing in...') : t(lang, 'เข้าสู่ระบบ', 'Sign in')}
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegister} className="space-y-4">
                <div>
                  <label className={labelCls}>{t(lang, 'ชื่อ - นามสกุล', 'Full name')}</label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder={t(lang, 'สมชาย ใจดี', 'Alex Rivera')} className={fieldCls} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>{t(lang, 'องค์กร (ไม่บังคับ)', 'Organization (optional)')}</label>
                  <div className="relative">
                    <Building2 className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input type="text" value={company} onChange={(e) => setCompany(e.target.value)} placeholder={t(lang, 'บริษัทของคุณ', 'Your company')} className={fieldCls} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>{t(lang, 'อีเมล', 'Email')}</label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@domain.com" className={fieldCls} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>{t(lang, 'รหัสผ่าน (อย่างน้อย 8 ตัว)', 'Password (min 8 chars)')}</label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input type={showPassword ? 'text' : 'password'} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className={`${fieldCls} pr-12`} />
                    <button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300">
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button type="submit" disabled={loading} className="w-full mt-2 inline-flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-gradient-to-r from-cyan-400 to-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 hover:from-cyan-300 hover:to-cyan-400 disabled:opacity-60 transition-all">
                  <UserPlus className="w-4 h-4" />
                  {loading ? t(lang, 'กำลังสร้างบัญชี...', 'Creating account...') : t(lang, 'สร้างบัญชีฟรี', 'Create free account')}
                </button>
                <p className="text-[11px] text-center text-slate-500 leading-relaxed">{t(lang, 'การสมัครถือว่าคุณยอมรับข้อกำหนดการใช้งานของ NOVA', 'By registering you agree to NOVA Terms of Service')}</p>
              </form>
            )}

            {mode === 'admin' && (
              <>
                {adminClaimed ? (
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 text-xs text-cyan-200/90">
                      <Shield className="w-4 h-4 shrink-0 mt-0.5 text-cyan-400" />
                      <span>{t(lang, 'ใช้บัญชีผู้ดูแลที่มีสิทธิ์เข้าถึง Control Plane', 'Use an admin account with Control Plane access')}</span>
                    </div>
                    <div>
                      <label className={labelCls}>{t(lang, 'อีเมลผู้ดูแล', 'Admin email')}</label>
                      <div className="relative"><Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={fieldCls} /></div>
                    </div>
                    <div>
                      <label className={labelCls}>{t(lang, 'รหัสผ่าน', 'Password')}</label>
                      <div className="relative"><Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className={fieldCls} /></div>
                    </div>
                    <button type="submit" disabled={loading} className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-cyan-400 to-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 disabled:opacity-60">
                      {loading ? t(lang, 'กำลังตรวจสอบ...', 'Verifying...') : t(lang, 'เข้าสู่ระบบผู้ดูแล', 'Admin sign in')}
                    </button>
                  </form>
                ) : envPasscodeConfigured ? (
                  <form onSubmit={handleAdminClaim} className="space-y-4">
                    <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-violet-500/10 border border-violet-500/20 text-xs text-violet-200/90">
                      <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-violet-400" />
                      <span>{t(lang, 'ตั้งค่า Super Admin ครั้งแรก — ต้องใช้ ADMIN_PASSCODE', 'First-time Super Admin setup requires ADMIN_PASSCODE')}</span>
                    </div>
                    <div><label className={labelCls}>{t(lang, 'อีเมล', 'Email')}</label><div className="relative"><Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={fieldCls} /></div></div>
                    <div><label className={labelCls}>{t(lang, 'ชื่อแสดง', 'Display name')}</label><div className="relative"><User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} className={fieldCls} /></div></div>
                    <div><label className={labelCls}>{t(lang, 'รหัสผ่าน', 'Password')}</label><div className="relative"><Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className={fieldCls} /></div></div>
                    <div><label className={labelCls}>ADMIN_PASSCODE</label><div className="relative"><KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="password" required value={passcode} onChange={(e) => setPasscode(e.target.value)} className={`${fieldCls} font-mono`} /></div></div>
                    <button type="submit" disabled={loading} className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-violet-400 to-cyan-400 text-slate-950 text-sm font-bold shadow-xl shadow-violet-500/20 disabled:opacity-60">
                      {loading ? t(lang, 'กำลังตั้งค่า...', 'Claiming...') : t(lang, 'ยืนยัน Super Admin', 'Claim Super Admin')}
                    </button>
                  </form>
                ) : (
                  <div role="alert" className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200/90 leading-relaxed">
                    {t(lang, 'ปิดการตั้งค่าเริ่มต้น: กำหนด ADMIN_PASSCODE ใน secret ก่อน', 'First-run setup is disabled. Configure ADMIN_PASSCODE in server secrets first.')}
                  </div>
                )}
              </>
            )}

            {mode === 'forgot' && (
              <div className="space-y-4">
                <button type="button" onClick={() => setMode('login')} className="inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:text-cyan-300 font-medium">
                  <ArrowLeft className="w-3.5 h-3.5" />{t(lang, 'กลับไปเข้าสู่ระบบ', 'Back to sign in')}
                </button>
                {resetStep === 'request' ? (
                  <form onSubmit={async (e) => { e.preventDefault(); setLoading(true); try { const res = await apiRequest<{ message: string }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }); onNotify('info', t(lang, 'ดำเนินการคำขอรีเซ็ตแล้ว', 'Reset request processed'), res.message); setResetStep('confirm'); } catch (err) { onNotify('error', t(lang, 'ขอรีเซ็ตไม่สำเร็จ', 'Reset request failed'), err instanceof Error ? err.message : 'Error'); } finally { setLoading(false); } }} className="space-y-4">
                    <div>
                      <label className={labelCls}>{t(lang, 'อีเมลบัญชี', 'Account email')}</label>
                      <div className="relative"><Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={fieldCls} /></div>
                    </div>
                    <button type="submit" disabled={loading} className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-cyan-400 to-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 disabled:opacity-60">
                      {loading ? t(lang, 'กำลังส่ง...', 'Sending...') : t(lang, 'ส่งคำขอรีเซ็ต', 'Request reset')}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={async (e) => { e.preventDefault(); setLoading(true); try { const res = await apiRequest<{ message: string }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: resetToken, newPassword: resetNewPassword }) }); onNotify('success', t(lang, 'ตั้งรหัสผ่านใหม่แล้ว', 'Password updated'), res.message); setMode('login'); setResetToken(''); setResetNewPassword(''); } catch (err) { onNotify('error', t(lang, 'ตั้งรหัสผ่านไม่สำเร็จ', 'Reset failed'), err instanceof Error ? err.message : 'Error'); } finally { setLoading(false); } }} className="space-y-4">
                    <div>
                      <label className={labelCls}>{t(lang, 'โทเค็นรีเซ็ต', 'Reset token')}</label>
                      <div className="relative"><KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="text" required value={resetToken} onChange={(e) => setResetToken(e.target.value)} className={`${fieldCls} font-mono`} /></div>
                    </div>
                    <div>
                      <label className={labelCls}>{t(lang, 'รหัสผ่านใหม่', 'New password')}</label>
                      <div className="relative"><Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="password" required minLength={8} value={resetNewPassword} onChange={(e) => setResetNewPassword(e.target.value)} className={fieldCls} /></div>
                    </div>
                    <button type="submit" disabled={loading} className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-cyan-400 to-cyan-500 text-slate-950 text-sm font-bold shadow-xl shadow-cyan-500/25 disabled:opacity-60">
                      {loading ? t(lang, 'กำลังบันทึก...', 'Saving...') : t(lang, 'บันทึกรหัสผ่านใหม่', 'Save new password')}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          <p className="mt-8 text-center text-[11px] text-slate-600">© {new Date().getFullYear()} NOVA Hosting · Secure Control Plane</p>
        </div>
      </div>
    </div>
  );
}
