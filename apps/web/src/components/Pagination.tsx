import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export interface PaginationInfo {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export function Pagination({ pagination, onPage, className }: { pagination: PaginationInfo; onPage: (page: number) => void; className?: string }) {
  const { page, pages, total, limit } = pagination;
  if (total === 0) return null;
  const from = (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 border-t border-navy-50 px-4 py-3 text-[13px] text-slate-500 sm:px-5 ${className ?? ''}`}>
      <p>
        Showing <span className="font-medium text-navy-900">{from}</span>–<span className="font-medium text-navy-900">{to}</span> of{' '}
        <span className="font-medium text-navy-900">{total}</span>
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="h-4 w-4" aria-hidden />
          Previous
        </Button>
        <span className="px-1 text-xs text-slate-500">
          Page {page} of {Math.max(1, pages)}
        </span>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
