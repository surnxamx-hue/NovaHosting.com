import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client';
import { type Locale, t } from '../i18n/translations';

type PageMode = 'reset' | 'verify';

export function AuthTokenPage({ mode, lang }: { mode: PageMode; lang: Locale }) {
  const [token, setToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<'ready' | 'success' | 'error'>('ready');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const url = new URL(window.location.href);
    const urlToken = url.searchParams.get('token') || '';
    const urlEmail = url.searchParams.get('email') || '';
    // Keep the one-time token only in component memory, never in browser storage/history.
    window.history.replaceState(window.history.state, '', url.pathname);
    setToken(urlToken);
    setEmail(urlEmail);
    let referrerMeta = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    if (!referrerMeta) {
      referrerMeta = document.createElement('meta');
      referrerMeta.name = 'referrer';
      document.head.appendChild(referrerMeta);
    }
    referrerMeta.content = 'no-referrer';
    if (!urlToken) {
      setStatus('error');
      setMessage(t(lang, 'ไม่พบโทเค็นหรือโทเค็นไม่ถูกต้อง', 'The link is missing its token or is invalid.'));
    } else if (mode === 'reset' && !urlEmail) {
      setStatus('error');
      setMessage(t(lang, 'ลิงก์รีเซ็ตรหัสผ่านไม่มีอีเมลบัญชี', 'The password reset link is missing the account email.'));
    }
  }, [lang, mode]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    if (mode === 'reset' && password !== confirmPassword) {
      setStatus('error');
      setMessage(t(lang, 'รหัสผ่านทั้งสองช่องไม่ตรงกัน', 'The passwords do not match.'));
      return;
    }
    setLoading(true);
    setStatus('ready');
    setMessage('');
    try {
      if (mode === 'reset') {
        const result = await apiRequest<{ message: string }>('/auth/reset-password', {
          method: 'POST', body: JSON.stringify({ email, token, newPassword: password }),
        });
        setMessage(result.message || t(lang, 'เปลี่ยนรหัสผ่านสำเร็จ', 'Password reset successful.'));
        setPassword('');
        setConfirmPassword('');
      } else {
        const result = await apiRequest<{ email: string }>('/auth/verify-email', {
          method: 'POST', body: JSON.stringify({ token }),
        });
        setMessage(t(lang, 'ยืนยันอีเมลสำเร็จ: ', 'Email verified: ') + result.email);
      }
      setToken('');
      setStatus('success');
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : t(lang, 'ดำเนินการไม่สำเร็จ', 'The request could not be completed.'));
    } finally {
      setLoading(false);
    }
  }

  const title = mode === 'reset' ? t(lang, 'ตั้งรหัสผ่านใหม่', 'Reset your password') : t(lang, 'ยืนยันอีเมล', 'Verify your email address');
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#05080f] px-4 py-12 text-slate-100">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-950/90 p-7 shadow-2xl">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-cyan-400">NOVA HOSTING</p>
        <h1 className="mb-3 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-sm text-slate-400">
          {mode === 'reset' ? t(lang, 'กำหนดรหัสผ่านใหม่สำหรับบัญชีของคุณ', 'Choose a new password for your account.') : t(lang, 'ยืนยันที่อยู่อีเมลที่ผูกกับบัญชีของคุณ', 'Confirm the email address associated with your account.')}
        </p>
        {status !== 'ready' && (
          <div role="status" aria-live="polite" className={`mb-5 rounded-lg border p-3 text-sm ${status === 'success' ? 'border-emerald-800 bg-emerald-950/40 text-emerald-300' : 'border-rose-800 bg-rose-950/40 text-rose-300'}`}>
            {message}
          </div>
        )}
        {status !== 'success' && Boolean(token) && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'reset' && (
              <>
                <label className="block text-sm text-slate-300">
                  {t(lang, 'อีเมลบัญชี', 'Account email')}
                  <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
                </label>
                <label className="block text-sm text-slate-300">
                  {t(lang, 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)', 'New password (at least 8 characters)')}
                  <input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
                </label>
                <label className="block text-sm text-slate-300">
                  {t(lang, 'ยืนยันรหัสผ่านใหม่', 'Confirm new password')}
                  <input type="password" required minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
                </label>
              </>
            )}
            <button type="submit" disabled={loading || !token} className="w-full rounded-lg bg-cyan-600 px-4 py-3 text-sm font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-60">
              {loading ? t(lang, 'กำลังดำเนินการ...', 'Processing...') : mode === 'reset' ? t(lang, 'บันทึกรหัสผ่านใหม่', 'Save new password') : t(lang, 'ยืนยันอีเมล', 'Verify email')}
            </button>
          </form>
        )}
        {status === 'success' && mode === 'reset' && <a href="/login" className="mt-5 inline-block text-sm font-semibold text-cyan-400 hover:text-cyan-300">{t(lang, 'กลับไปเข้าสู่ระบบ', 'Return to sign in')}</a>}
      </section>
    </main>
  );
}
