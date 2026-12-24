import { Link } from 'react-router-dom';
import { cn } from '@/lib/cn';

export function LogoMark({ className, dark = false }: { className?: string; dark?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
        dark ? 'bg-white/10 ring-1 ring-white/15' : 'bg-navy-900',
        className,
      )}
      aria-hidden
    >
      <svg viewBox="0 0 36 36" fill="none" className="h-6 w-6">
        <path d="M8 25V11l20 14V11" stroke="#16D97F" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="28" cy="11" r="2.4" fill="#FFFFFF" />
      </svg>
    </span>
  );
}

export function Logo({
  to,
  variant = 'dark',
  size = 'md',
  className,
}: {
  to?: string;
  variant?: 'dark' | 'light';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const content = (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark dark={variant === 'light'} className={size === 'lg' ? 'h-11 w-11 rounded-[14px]' : size === 'sm' ? 'h-8 w-8 rounded-[10px]' : ''} />
      <span className={cn('font-semibold tracking-tight', size === 'lg' ? 'text-[26px]' : size === 'sm' ? 'text-lg' : 'text-[21px]', variant === 'light' ? 'text-white' : 'text-navy-950')}>
        Nexa<span className={variant === 'light' ? 'text-volt-400' : 'text-volt-600'}>Move</span>
      </span>
    </span>
  );
  if (to) {
    return (
      <Link to={to} className="inline-flex rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt-400 focus-visible:ring-offset-2" aria-label="NexaMove home">
        {content}
      </Link>
    );
  }
  return content;
}
