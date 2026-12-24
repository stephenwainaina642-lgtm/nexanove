import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useToastStore } from '@/stores/toast';

const VARIANT_STYLES = {
  success: { icon: CheckCircle2, iconClass: 'text-volt-600', bar: 'bg-volt-500' },
  error: { icon: AlertCircle, iconClass: 'text-red-600', bar: 'bg-red-500' },
  info: { icon: Info, iconClass: 'text-sky-600', bar: 'bg-sky-500' },
} as const;

export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[100] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-5 sm:items-end" aria-live="polite">
      {toasts.map((t) => {
        const style = VARIANT_STYLES[t.variant];
        const Icon = style.icon;
        return (
          <div
            key={t.id}
            className="pointer-events-auto relative flex w-full max-w-sm animate-fade-up items-start gap-3 overflow-hidden rounded-2xl border border-navy-100 bg-white px-4 py-3.5 pr-10 shadow-lift"
            role={t.variant === 'error' ? 'alert' : 'status'}
          >
            <span className={cn('absolute inset-y-0 left-0 w-1', style.bar)} aria-hidden />
            <Icon className={cn('mt-0.5 h-[18px] w-[18px] shrink-0', style.iconClass)} aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-navy-950">{t.title}</p>
              {t.description && <p className="mt-0.5 break-words text-[13px] leading-relaxed text-slate-600">{t.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-navy-50 hover:text-navy-800"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
