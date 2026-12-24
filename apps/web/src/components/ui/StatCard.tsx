import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Skeleton } from '@/components/ui/Feedback';

const TONES = {
  navy: 'bg-navy-50 text-navy-800',
  green: 'bg-volt-50 text-volt-700',
  amber: 'bg-amber-50 text-amber-700',
  red: 'bg-red-50 text-red-600',
  blue: 'bg-sky-50 text-sky-700',
  violet: 'bg-violet-50 text-violet-700',
  slate: 'bg-slate-100 text-slate-600',
} as const;

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'navy',
  loading = false,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: keyof typeof TONES;
  loading?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('card flex items-start justify-between gap-3 p-5', className)}>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
        {loading ? <Skeleton className="mt-2 h-7 w-24" /> : <p className="mt-1.5 truncate text-[26px] font-semibold leading-tight tracking-tight text-navy-950">{value}</p>}
        {hint && <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{hint}</p>}
      </div>
      {Icon && (
        <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', TONES[tone])}>
          <Icon className="h-[18px] w-[18px]" aria-hidden />
        </div>
      )}
    </div>
  );
}

export function MiniStat({ label, value, tone = 'navy' }: { label: string; value: ReactNode; tone?: keyof typeof TONES }) {
  return (
    <div className="rounded-xl border border-navy-100 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className={cn('mt-1 text-lg font-semibold tracking-tight', tone === 'green' ? 'text-volt-700' : tone === 'red' ? 'text-red-600' : 'text-navy-950')}>{value}</p>
    </div>
  );
}
