import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Wallet, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime, BOOKING_STATUS, PAYMENT_STATUS,
  PAYOUT_STATUS, TICKET_STATUS, statusMeta, TONE_CLASSES, TONE_DOT,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useCompanyStore } from '@/stores/company';
import { cn } from '@/lib/cn';

export function CompanyEarnings() {
  const user = useAuthStore((s) => s.user)!;
  const { company } = useCompanyStore();
  const queryClient = useQueryClient();

  const { data: earnings, isLoading } = useQuery({
    queryKey: ['companies', company?.id, 'earnings'],
    queryFn: () => apiGet<any>(`/api/v1/companies/${company?.id}/earnings`),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const summary = earnings?.data?.summary || {};
  const available = summary.available ?? 0;
  const pendingPayout = summary.pendingPayout ?? 0;
  const paidOut = summary.paidOut ?? 0;
  const totalNet = summary.totalNet ?? 0;
  const totalGross = summary.totalGross ?? 0;
  const totalCommission = summary.totalCommission ?? 0;
  const earningsList = earnings?.data?.earnings || [];
  const payouts = earnings?.data?.payouts || [];

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Wallet className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Earnings &amp; payouts</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {/* Earnings summary */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Available" value={formatKes(available)} hint="Ready for payout" icon={Wallet} tone="navy" />
            <StatCard label="Pending payout" value={formatKes(pendingPayout)} hint="Awaiting processing" icon={Clock} tone="amber" />
            <StatCard label="Paid out" value={formatKes(paidOut)} icon={CheckCircle2} tone="green" />
            <StatCard label="Total net" value={formatKes(totalNet)} hint="After commission" icon={Package} tone="blue" />
            <StatCard label="Total gross" value={formatKes(totalGross)} hint="Before commission" icon={Package} tone="violet" />
            <StatCard label="Commission" value={formatKes(totalCommission)} hint="Platform fee" icon={Tags} tone="amber" />
          </div>

          {/* Earnings details */}
          {earningsList.length > 0 && (
            <div className="mt-4">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Earnings details</p>
              <ul className="mt-2 space-y-1 max-h-48 overflow-y-auto text-sm text-slate-600">
                {earningsList.slice(0, 20).map((e: any, i: number) => (
                  <li key={i}>
                    <span className="font-medium text-navy-900">{e.bookingReference ?? 'Earnings'}</span>: KES {formatKes(e.amount ?? 0)} {e.status ?? ''} {e.processedAt ? `· ${formatDateTime(e.processedAt)}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Payouts history */}
          {payouts.length > 0 && (
            <div className="mt-4">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Payouts</p>
              <ul className="mt-2 space-y-1 max-h-48 overflow-y-auto text-sm text-slate-600">
                {payouts.slice(0, 10).map((p: any, i: number) => (
                  <li key={i}>
                    <span className="font-medium text-navy-900">{p.method ?? 'MPESA'}</span>: KES {formatKes(p.amount ?? 0)} {p.status ?? ''} {p.processedAt ? `· ${formatDateTime(p.processedAt)}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Payout action */}
          <div className="mt-6 pt-4 border-t border-navy-50">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Initiate payout</p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <Button variant="outline" size="sm" onClick={() => window.alert('Select payout method')}>
                MPESA
              </Button>
              <Button variant="outline" size="sm" onClick={() => window.alert('Select payout method')}>
                Bank transfer
              </Button>
            </div>
          </div>
        </SectionCard>
      </main>
    </div>
  );
}