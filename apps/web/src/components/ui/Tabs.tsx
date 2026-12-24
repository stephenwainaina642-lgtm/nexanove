import { cn } from '@/lib/cn';

export interface TabItem {
  key: string;
  label: string;
  count?: number;
}

export function Tabs({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: TabItem[];
  value: string;
  onChange: (key: string) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex max-w-full gap-1 overflow-x-auto rounded-xl bg-navy-100/60 p-1', className)} role="tablist">
      {tabs.map((tab) => {
        const active = tab.key === value;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.key)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-medium transition-colors',
              active ? 'bg-white text-navy-950 shadow-sm' : 'text-navy-500 hover:text-navy-900',
            )}
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none', active ? 'bg-navy-900 text-white' : 'bg-navy-200/70 text-navy-700')}>
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
