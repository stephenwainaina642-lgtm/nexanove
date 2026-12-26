import { useAuthStore } from '@/stores/auth';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { SectionCard } from '@/components/portal/shared';
import { Skeleton } from '@/components/ui/Feedback';
import { CheckCircle2, Clock, Package, Wallet } from 'lucide-react';
import { StatCard } from '@/components/ui/StatCard';
import { formatDateTime, formatKes } from '@/lib/format';
import { Button } from '@/components/ui/Button';

export function DriverEarnings() {
  const user = useAuthStore((s) => s.user)!;

  const { data: earnings, isLoading } = useQuery({
    queryKey: ['drivers', 'earnings', user.id],
    queryFn: () => apiGet<any>('/api/v1/drivers/earnings'),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const summary = earnings?.summary || {};
  const available = summary.available ?? 0;
  const pendingPayout = summary.pendingPayout ?? 0;
  const paidOut = summary.paidOut ?? 0;
  const totalEarnings = summary.totalEarnings ?? 0;
  const earningsDetails = earnings?.earnings ?? [];
  const payouts = earnings?.payouts ?? [];

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Wallet className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Earnings</span>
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
            <StatCard label="Total earnings" value={formatKes(totalEarnings)} icon={Package} tone="blue" />
          </div>

          {/* Earnings details */}
          {earningsDetails.length > 0 && (
            <div className="mt-4">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Earnings details</p>
              <ul className="mt-2 space-y-1 max-h-48 overflow-y-auto text-sm text-slate-600">
                {earningsDetails.slice(0, 20).map((e: any, i: number) => (
                  <li key={i}>
                    <span className="font-medium text-navy-900">{e.type ?? 'Earnings'}</span>: KES {formatKes(e.amount ?? 0)} {e.bookingReference ? `(Booking: ${e.bookingReference})` : ''} {e.payoutReference ? `(Payout: ${e.payoutReference})` : ''}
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

          {/* Payout actions */}
          <div className="mt-6 pt-4 border-t border-navy-50">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Payout method</p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <Button variant="outline" size="sm" onClick={() => window.alert('Update payout method via profile')}>
                Update payout method
              </Button>
              <Button variant="primary" size="sm" onClick={() => window.alert('Process payout')}>
                Process payout
              </Button>
            </div>
          </div>
        </SectionCard>
      </main>
    </div>
  );
}