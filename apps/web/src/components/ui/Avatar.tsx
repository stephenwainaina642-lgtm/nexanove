import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';

const SIZES = {
  sm: 'h-8 w-8 text-[11px]',
  md: 'h-10 w-10 text-xs',
  lg: 'h-12 w-12 text-sm',
} as const;

export function Avatar({
  firstName,
  lastName,
  size = 'md',
  tone = 'navy',
  className,
}: {
  firstName?: string | null;
  lastName?: string | null;
  size?: keyof typeof SIZES;
  tone?: 'navy' | 'green' | 'white';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold uppercase tracking-wide',
        SIZES[size],
        tone === 'navy' && 'bg-navy-900 text-white',
        tone === 'green' && 'bg-volt-100 text-volt-800',
        tone === 'white' && 'bg-white/10 text-white ring-1 ring-white/15',
        className,
      )}
      aria-hidden
    >
      {initials(firstName, lastName)}
    </span>
  );
}
