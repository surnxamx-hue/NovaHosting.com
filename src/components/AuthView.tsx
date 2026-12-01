import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Shield, KeyRound, UserPlus, CheckCircle2, Languages } from 'lucide-react';
import { apiRequest, setAuthToken } from '../api/client';
import type { User } from '../types';
import { type Locale, t } from '../i18n/translations';
import { SmartImage } from './SmartImage';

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
  onSuccess: (user: User) => void;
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
      const res = await apiRequest<{ token?: string; user?: User; requiresTwoFactor?: boolean }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          twoFactorCode: needs2FA ? twoFactorCode : undefined,
          rememberMe,
        }),
      });
      if (res.requiresTwoFactor) {
        setNeeds2FA(true);
        onNotify(
          'info',
          t(lang, 'ต้องการการยืนยันตัวตน 2 ขั้นตอน (2FA)', 'Two-Factor Verification Required'),
          t(
            lang,
            'กรอกรหัส Authenticator 6 หลัก หรือ Recovery Code 8 ตัวอักษรที่บันทึกไว้',
            'Enter your 6-digit authenticator code or one of your saved 8-character recovery codes.'
          )
        );
        return;
      }
      if (res.token && res.user) {
        setAuthToken(res.token);
        onNotify(
          'success',
          t(lang, 'เข้าสู่ระบบสำเร็จ', 'Signed in'),
          t(lang, `ยินดีต้อนรับกลับมา, ${res.user.full_name}`, `Welcome back, ${res.user.full_name}`)
        );
        onSuccess(res.user);
      }
    } catch (err) {
      onNotify(
        'error',
        t(lang, 'เข้าสู่ระบบไม่สำเร็จ', 'Sign-in failed'),
        err instanceof Error ? err.message : t(lang, 'กรุณาตรวจสอบอีเมลและรหัสผ่าน', 'Check your credentials')
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: User }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, fullName, company }),
      });
      setAuthToken(res.token);
      onNotify(
        'success',
        t(lang, 'สร้างบัญชีสำเร็จ', 'Account created'),
        t(lang, 'พอร์ทัลลูกค้า NOVA ของคุณพร้อมใช้งานแล้ว', 'Your NOVA Customer Portal is ready.')
      );
      onSuccess(res.user);
    } catch (err) {
      onNotify(
        'error',
        t(lang, 'สมัครสมาชิกไม่สำเร็จ', 'Registration failed'),
        err instanceof Error ? err.message : t(lang, 'ข้อมูลไม่ถูกต้อง', 'Invalid input')
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleAdminClaim(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: User }>('/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({
          email,
          fullName: fullName || 'Platform Super Admin',
          password,
          passcode: envPasscodeConfigured ? passcode : undefined,
        }),
      });
      setAuthToken(res.token);
      onNotify(
        'success',
        t(lang, 'Super Admin พร้อมใช้งาน', 'Super Admin Ready'),
        t(lang, 'เปิดใช้งานสิทธิ์ผู้ดูแลระบบ Control Plane แล้ว', 'Control plane administrative privileges active.')
      );
      onSuccess(res.user);
    } catch (err) {
      onNotify(
        'error',
        t(lang, 'ตั้งค่าผู้ดูแลไม่สำเร็จ', 'Admin bootstrap failed'),
        err instanceof Error ? err.message : t(lang, 'ถูกปฏิเสธ', 'Denied')
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoCustomer() {
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: User }>('/auth/demo-customer', { method: 'POST' });
      setAuthToken(res.token);
      onNotify(
        'success',
        t(lang, 'โหลดพอร์ทัลลูกค้าเดโมแล้ว', 'Demo Customer Workspace Loaded'),
        t(lang, `เข้าสู่ระบบด้วย ${res.user.email}`, `Signed in as ${res.user.email}`)
      );
      onSuccess(res.user);
    } catch (err) {
      onNotify(
        'error',
        t(lang, 'ไม่สามารถเข้าบัญชีเดโมได้', 'Demo login failed'),
        err instanceof Error ? err.message : t(lang, 'ไม่พร้อมใช้งาน', 'Unavailable')
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090B10] flex flex-col justify-center py-10 px-4 sm:px-6">
      <div className="max-w-5xl w-full mx-auto">
        <div className="flex items-center justify-between gap-4 mb-6">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t(lang, 'กลับหน้าหลัก NOVA Hosting', 'Back to NOVA Hosting')}
          </button>

          <div
            className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] text-xs"
            role="group"
            aria-label={t(lang, 'สลับภาษา', 'Switch language')}
          >
            <Languages className="w-3.5 h-3.5 text-slate-400 mx-2 shrink-0" />
            <button
              type="button"
              onClick={() => onToggleLang('th')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                lang === 'th' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              ไทย
            </button>
            <button
              type="button"
              onClick={() => onToggleLang('en')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                lang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              EN
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622]">
          {/* Architectural Infrastructure Visual Panel */}
          <div className="hidden lg:flex lg:col-span-5 relative bg-slate-950 flex-col justify-between">
            <SmartImage
              src="/src/assets/images/auth_node_architecture_1795977212631.jpg"
              alt={t(
                lang,
                'โมดูลประมวลผลคลาวด์ไทเทเนียมของ NOVA Hosting',
                'NOVA Hosting titanium compute node hardware module'
              )}
              className="absolute inset-0 w-full h-full object-cover opacity-85"
            />
            <div className="relative z-10 p-7 bg-gradient-to-b from-black/70 via-black/20 to-transparent">
              <p className="font-mono text-xs text-blue-300 tracking-wide">NOVA CONTROL PLANE</p>
              <h2 className="font-display text-xl font-bold text-white mt-1.5 leading-snug">
                {t(
                  lang,
                  'บริหารจัดการเว็บโฮสติ้ง 652 GB บนโหนดหลักอย่างปลอดภัยในจุดเดียว',
                  'Isolated 652 GB Single-Node Hosting Control Plane'
                )}
              </h2>
            </div>
            <div className="relative z-10 p-7 bg-gradient-to-t from-black/90 via-black/65 to-transparent space-y-2.5 text-xs text-slate-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{t(lang, 'จัดสรรโหนดอัตโนมัติพร้อมตรวจสอบโหลดแบบเรียลไทม์', '8-Factor Automated Node Scheduler')}</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{t(lang, 'เข้ารหัส Cloudflare Token ด้วย AES-256-GCM ฝั่งเซิร์ฟเวอร์', 'AES-256-GCM Server-Side DNS Encryption')}</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{t(lang, 'รองรับ File Manager, MySQL, SFTP และ ZIP Backup', 'Sandboxed Files, MySQL, SFTP & ZIP Backups')}</span>
              </div>
            </div>
          </div>

          {/* Auth Form Panel */}
          <div className="lg:col-span-7 p-6 sm:p-8 lg:p-10">
            <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              {mode === 'login' && t(lang, 'เข้าสู่ระบบ NOVA Portal', 'Sign in to NOVA Portal')}
              {mode === 'register' && t(lang, 'สร้างบัญชีโฮสติ้งใหม่', 'Create Hosting Account')}
              {mode === 'admin' &&
                (adminClaimed && !envPasscodeConfigured
                  ? t(lang, 'เข้าสู่ระบบผู้ดูแล (Admin)', 'Admin Sign In')
                  : t(lang, 'ตั้งค่า Super Admin ครั้งแรก', 'First-Run Super Admin Setup'))}
              {mode === 'forgot' && t(lang, 'รีเซ็ตรหัสผ่าน', 'Reset Password')}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {mode === 'admin' && !adminClaimed
                ? t(
                    lang,
                    'ยืนยันสิทธิ์บัญชี Super Admin เริ่มต้นสำหรับระบบ Control Plane นี้',
                    'Claim the initial Super Admin account for this Control Plane instance.'
                  )
                : t(
                    lang,
                    'จัดการเว็บไซต์ โดเมน Cloudflare DNS ไฟล์ ฐานข้อมูล และการชำระเงิน',
                    'Manage websites, domains, Cloudflare DNS, files, databases, and billing.'
                  )}
            </p>

            {/* Segmented Tab Bar */}
            <div className="mt-5 grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#090B10] border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setNeeds2FA(false);
                }}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white dark:bg-[#1B2233] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                {t(lang, 'เข้าสู่ระบบ', 'Sign In')}
              </button>
              <button
                type="button"
                onClick={() => setMode('register')}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#1B2233] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                {t(lang, 'สมัครสมาชิก', 'Register')}
              </button>
              <button
                type="button"
                onClick={() => setMode('admin')}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'admin'
                    ? 'bg-white dark:bg-[#1B2233] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                {t(lang, 'ผู้ดูแลระบบ', 'Admin Setup')}
              </button>
            </div>

            {mode === 'login' && (
              <form onSubmit={handleLogin} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t(lang, 'อีเมล', 'Email')}
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t(lang, 'รหัสผ่าน', 'Password')}
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                  />
                </div>
                {needs2FA && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {t(lang, 'รหัสยืนยัน 2FA', '2FA Verification Code')}
                    </label>
                    <input
                      type="text"
                      required
                      value={twoFactorCode}
                      onChange={(e) => setTwoFactorCode(e.target.value)}
                      placeholder={t(lang, 'รหัส 6 หลัก หรือ Recovery Code', '6-digit code')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm font-mono"
                    />
                  </div>
                )}
                <div className="flex items-center justify-between text-xs">
                  <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    {t(lang, 'จดจำการเข้าสู่ระบบ (30 วัน)', 'Remember me (30 days)')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setMode('forgot')}
                    className="text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {t(lang, 'ลืมรหัสผ่าน?', 'Forgot password?')}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors"
                >
                  {loading ? t(lang, 'กำลังตรวจสอบสิทธิ์...', 'Authenticating...') : t(lang, 'เข้าสู่ระบบ', 'Sign In')}
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegister} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t(lang, 'ชื่อ - นามสกุล', 'Full Name')}
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t(lang, 'สมชาย ใจดี', 'Somchai Jaidee')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t(lang, 'องค์กร / บริษัท (ไม่บังคับ)', 'Organization (Optional)')}
                  </label>
                  <input
                    type="text"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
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
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t(lang, 'รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)', 'Password (min 8 chars)')}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors"
                >
                  <UserPlus className="w-4 h-4" />
                  {loading
                    ? t(lang, 'กำลังสร้างบัญชี...', 'Creating Account...')
                    : t(lang, 'สร้างบัญชีลูกค้าใหม่', 'Create Customer Account')}
                </button>
              </form>
            )}

            {mode === 'admin' && (
              <>
                {adminClaimed && !envPasscodeConfigured ? (
                  <form onSubmit={handleLogin} className="mt-5 space-y-4">
                    <div className="p-3 rounded-lg bg-slate-100 dark:bg-[#090B10] border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                      {t(
                        lang,
                        'บัญชี Super Admin ถูกตั้งค่าเรียบร้อยแล้ว กรุณาเข้าสู่ระบบด้วยอีเมลและรหัสผ่านผู้ดูแลด้านล่าง',
                        'Super Admin has already been claimed on this instance. Sign in with your Admin email and password below.'
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'อีเมลผู้ดูแลระบบ', 'Admin Email')}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'รหัสผ่าน', 'Password')}
                      </label>
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
                    >
                      {t(lang, 'เข้าสู่ระบบคอนโซลผู้ดูแล', 'Sign In to Admin Console')}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleAdminClaim} className="mt-5 space-y-4">
                    <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-300 flex items-start gap-2">
                      <Shield className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {envPasscodeConfigured
                          ? t(
                              lang,
                              'กรอกรหัส ADMIN_PASSCODE ที่ตั้งค่าไว้เพื่อเปิดใช้งานหรือเข้าสู่ระบบ Super Admin',
                              'Enter your configured ADMIN_PASSCODE to provision or access Super Admin.'
                            )
                          : t(
                              lang,
                              'การตั้งค่าครั้งแรก: กำหนดข้อมูล Super Admin ด้านล่าง ระบบจะล็อกการตั้งค่าอัตโนมัติเมื่อเสร็จสิ้น',
                              'First-run bootstrap: choose your Super Admin credentials below. This claim locks automatically once completed.'
                            )}
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'ชื่อผู้ดูแลระบบ', 'Admin Name')}
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Platform Owner"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'อีเมลผู้ดูแลระบบ', 'Admin Email')}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="admin@novahost.cloud"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)', 'Password (min 8 chars)')}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    {envPasscodeConfigured && (
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {t(lang, 'รหัส ADMIN_PASSCODE บนเซิร์ฟเวอร์', 'Server ADMIN_PASSCODE')}
                        </label>
                        <input
                          type="password"
                          required
                          value={passcode}
                          onChange={(e) => setPasscode(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm font-mono"
                        />
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
                    >
                      {loading
                        ? t(lang, 'กำลังตั้งค่า Super Admin...', 'Claiming Super Admin...')
                        : t(lang, 'ยืนยันและเปิดคอนโซลผู้ดูแล', 'Claim & Open Admin Console')}
                    </button>
                  </form>
                )}
              </>
            )}

            {mode === 'forgot' && (
              <div className="mt-5 space-y-4">
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setResetStep('request')}
                    className={`flex-1 py-1.5 rounded-lg border ${
                      resetStep === 'request'
                        ? 'border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400 font-semibold'
                        : 'border-slate-300 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {t(lang, '1. ขอโทเค็นรีเซ็ต', '1. Request Token')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetStep('confirm')}
                    className={`flex-1 py-1.5 rounded-lg border ${
                      resetStep === 'confirm'
                        ? 'border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400 font-semibold'
                        : 'border-slate-300 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {t(lang, '2. ตั้งรหัสผ่านใหม่', '2. Set New Password')}
                  </button>
                </div>

                {resetStep === 'request' ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setLoading(true);
                      try {
                        const res = await apiRequest<{ message: string }>('/auth/forgot-password', {
                          method: 'POST',
                          body: JSON.stringify({ email }),
                        });
                        onNotify('info', t(lang, 'ดำเนินการคำขอรีเซ็ตแล้ว', 'Reset Request Processed'), res.message);
                        setResetStep('confirm');
                      } catch (err) {
                        onNotify(
                          'error',
                          t(lang, 'ขอรีเซ็ตรหัสผ่านไม่สำเร็จ', 'Reset request failed'),
                          err instanceof Error ? err.message : 'Error'
                        );
                      } finally {
                        setLoading(false);
                      }
                    }}
                    className="space-y-4"
                  >
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'อีเมลบัญชีของคุณ', 'Account Email')}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@domain.com"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60"
                    >
                      {loading
                        ? t(lang, 'กำลังสร้างโทเค็น...', 'Issuing Reset Token...')
                        : t(lang, 'ส่งคำขอรีเซ็ตรหัสผ่าน', 'Request Password Reset')}
                    </button>
                  </form>
                ) : (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setLoading(true);
                      try {
                        const res = await apiRequest<{ message: string }>('/auth/reset-password', {
                          method: 'POST',
                          body: JSON.stringify({ email, token: resetToken, newPassword: resetNewPassword }),
                        });
                        onNotify('success', t(lang, 'เปลี่ยนรหัสผ่านสำเร็จ', 'Password Reset Complete'), res.message);
                        setResetToken('');
                        setResetNewPassword('');
                        setResetStep('request');
                        setMode('login');
                      } catch (err) {
                        onNotify(
                          'error',
                          t(lang, 'รีเซ็ตไม่สำเร็จ', 'Reset failed'),
                          err instanceof Error ? err.message : t(lang, 'โทเค็นไม่ถูกต้องหรือหมดอายุ', 'Invalid or expired token')
                        );
                      } finally {
                        setLoading(false);
                      }
                    }}
                    className="space-y-4"
                  >
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'อีเมลบัญชี', 'Account Email')}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'โทเค็นรีเซ็ต (Reset Token)', 'Reset Token')}
                      </label>
                      <input
                        type="text"
                        required
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        placeholder={t(lang, 'วางโทเค็น 48 ตัวอักษร', 'Paste 48-char reset token')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t(lang, 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)', 'New Password (min 8 chars)')}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60"
                    >
                      {loading
                        ? t(lang, 'กำลังอัปเดตรหัสผ่าน...', 'Updating Password...')
                        : t(lang, 'ยืนยันการเปลี่ยนรหัสผ่าน', 'Confirm Password Reset')}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Non-privileged Customer Demo Workspace Entry */}
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleDemoCustomer}
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {t(
                  lang,
                  'ทดลองเข้าพอร์ทัลลูกค้าเดโม (maya@aurora-studio.io)',
                  'Explore Demo Customer Portal (maya@aurora-studio.io)'
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
