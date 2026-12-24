import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  FileBarChart2, FileText, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime, BOOKING_STATUS, PAYMENT_STATUS,
  statusMeta, TONE_CLASSES, TONE_DOT,
} from '@/components/ui';
import { apiGet, downloadFromApi } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useCompanyStore } from '@/stores/company';
import { cn } from '@/lib/cn';
import { useDebounced } from '@/lib/hooks';

export function CompanyReports() {
  const user = useAuthStore((s) => s.user)!;
  const { company } = useCompanyStore();
  const queryClient = useQueryClient();
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [exportType, setExportType] = useState<'bookings' | 'earnings'>('bookings');

  const { data: reports, isLoading } = useQuery({
    queryKey: ['companies', company?.id, 'reports', dateRange, exportType],
    queryFn: () => apiGet<any>(`/api/v1/companies/${company?.id}/reports`, {
      from: dateRange.from,
      to: dateRange.to,
      type: exportType,
    }),
    staleTime: 60_000,
  });

  useEffect(() => {
    // Sync URL params
    const urlParams = new URLSearchParams(window.location.search);
    const urlFrom = urlParams.get('from');
    const urlTo = urlParams.get('to');
    const urlType = urlParams.get('type');
    if (urlFrom && urlTo) {
      setDateRange({ from: urlFrom, to: urlTo });
    }
    if (urlType && ['bookings', 'earnings'].includes(urlType)) {
      setExportType(urlType as any);
    }
  }, []);

  useEffect(() => {
    const urlParams = new URLSearchParams();
    if (dateRange.from) urlParams.set('from', dateRange.from);
    if (dateRange.to) urlParams.set('to', dateRange.to);
    if (exportType) urlParams.set('type', exportType);
    window.history.pushState({}, '', `/company/reports?${urlParams.toString()}`);
  }, [dateRange, exportType]);

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const rangeLabel = dateRange.from && dateRange.to ? `${formatDateTime(new Date(dateRange.from))} – ${formatDateTime(new Date(dateRange.to))}` : 'Select date range';

  const { data: reportData, isLoading: reportLoading } = reports?.data;

  if (reportLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <FileBarChart2 className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Reports</span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setExportType('bookings')}>Bookings report</Button>
            <Button variant="outline" size="sm" onClick={() => setExportType('earnings')}>Earnings report</Button>
            <Button variant="primary" size="sm" onClick={() => downloadFromApi(`/api/v1/companies/${company?.id}/reports/export`, { type: exportType, from: dateRange.from, to: dateRange.to })}>Download CSV</Button>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Date range</p>
              <p className="mt-1 font-medium text-navy-950">{rangeLabel}</p>
            </div>
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Export type</p>
              <p className="mt-1 font-medium text-navy-950">{exportType === 'bookings' ? 'Bookings' : 'Earnings'}</p>
            </div>
          </div>

          {reportData && Object.keys(reportData).length > 0 ? (
            <div className="mt-4">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">{exportType === 'bookings' ? 'Report summary' : 'Earnings summary'}</p>
              <div className="grid gap-2 mt-2">
                {reportData.range && (
                  <div>
                    <span>Period:</span> {formatDateTime(reportData.range.from)} – {formatDateTime(reportData.range.to)}
                  </div>
                )}
                {reportData.summary && (
                  <div>
                    <span>Total bookings:</span> {formatNumber(reportData.summary.totalBookings)}
                    <span className="mx-2">|</span>
                    <span>Completed:</span> {formatNumber(reportData.summary.completed)}
                    <span className="mx-2">|</span>
                    <span>Cancelled:</span> {formatNumber(reportData.summary.cancelled)}
                  </div>
                )}
                {reportData.summary && (
                  <div>
                    <span>Completion rate:</span> {reportData.summary.completionRate}%
                    <span className="mx-2">|</span>
                    <span>Cancellation rate:</span> {reportData.summary.cancellationRate}%
                  </div>
                )}
                {reportData.summary && (
                  <div>
                    <span>Gross revenue:</span> KES {formatKes(reportData.summary.grossRevenue)}
                    <span className="mx-2">|</span>
                    <span>Net revenue:</span> KES {formatKes(reportData.summary.netRevenue)}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <EmptyState
              icon={FileText}
              title="No report data"
              description="Select a date range and export type to generate a report."
            />
          )}
        </SectionCard>
      </main>
    </div>
  );
}