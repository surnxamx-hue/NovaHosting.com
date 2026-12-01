import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import type { ToastMessage } from '../types';
import { type Locale, t as tr } from '../i18n/translations';

export function ToastStack({
  toasts,
  onDismiss,
  lang = 'th',
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
  lang?: Locale;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] px-4 py-3 shadow-lg transition-all duration-150"
        >
          {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />}
          {t.type === 'error' && <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />}
          {t.type === 'info' && <Info className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" />}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{t.title}</p>
            {t.detail && (
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 break-words">{t.detail}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label={tr(lang, `ปิดการแจ้งเตือน ${t.title}`, `Dismiss ${t.title}`)}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
