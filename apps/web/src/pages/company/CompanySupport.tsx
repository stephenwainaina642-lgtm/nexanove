import { useCompanyContext } from '@/stores/company';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { ErrorBlock, SectionCard } from '@/components/portal/shared';
import { EmptyState, Skeleton } from '@/components/ui/Feedback';
import { CheckCircle2, Clock, Headphones, LifeBuoy, Package, ShieldAlert } from 'lucide-react';
import { StatCard } from '@/components/ui/StatCard';
import { Button, buttonClasses } from '@/components/ui/Button';
import { TicketStatusBadge } from '@/components/ui/Badge';
import { formatDateTime } from '@/lib/format';

export function CompanySupport() {
  const { company } = useCompanyContext();

  const { data: tickets, isLoading, isError, refetch } = useQuery({
    queryKey: ['companies', company?.id, 'support-tickets'],
    enabled: Boolean(company?.id),
    queryFn: () => apiGet<any[]>(`/api/v1/support/tickets`, { limit: 20 }),
    refetchInterval: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[250px]" /><Skeleton key={1} className="h-[200px]" /></SectionCard>;

  const companyTickets = tickets?.filter((t: any) => t.companyId === company?.id) ?? [];

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Headphones className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Company support</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Open tickets" value={companyTickets.filter((t: any) => t.status !== 'CLOSED').length} hint="Active conversations" icon={LifeBuoy} tone="navy" />
            <StatCard label="Closed tickets" value={companyTickets.filter((t: any) => t.status === 'CLOSED').length} hint="Resolved conversations" icon={CheckCircle2} tone="green" />
            <StatCard label="Unread messages" value={companyTickets.reduce((sum: number, t: any) => sum + (t.unreadCount ?? 0), 0)} hint="New replies waiting" icon={Headphones} tone="amber" />
          </div>
        </SectionCard>

        {isError ? (
          <ErrorBlock error={isError as any} onRetry={() => void refetch()} />
        ) : companyTickets.length === 0 ? (
          <EmptyState
            icon={Headphones}
            title="No support tickets yet"
            description="Open a ticket if you need help with a booking, payment or your company operations."
            action={<Button variant="primary" size="sm">Open a ticket</Button>}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {companyTickets.map((t: any) => (
              <div key={t.id} className="border rounded-xl border-navy-100 bg-navy-50 p-4 hover:bg-navy-50/30 transition">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-navy-900 truncate">{t.subject}</p>
                    <p className="text-xs text-slate-500 line-clamp-2">{t.description}</p>
                  </div>
                  <div>
                    <TicketStatusBadge status={t.status} />
                    <span className="text-xs text-slate-400">{formatDateTime(t.updatedAt ?? t.createdAt)}</span>
                  </div>
                </div>
                {t.booking && <p className="mt-1 text-xs text-slate-400">Booking: {t.booking.reference}</p>}
                <p className="mt-1 text-xs text-slate-400">{t.messages?.length ?? 0} messages</p>
              </div>
            ))}
          </div>
        )}

        <div className="mt-6">
          <SectionCard title="Common issues" description="Quick links for company support">
            <ul className="space-y-3 text-[13px] leading-relaxed text-slate-600">
              <li className="flex gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden /> Driver document expired? Update documents in the portal.
              </li>
              <li className="flex gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden /> Late payment? Check earnings page for pending payouts.
              </li>
              <li className="flex gap-2.5">
                <Package className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden /> Vehicle maintenance needed? Schedule service.
              </li>
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/company" className={buttonClasses('primary', 'sm')}>Dashboard</Link>
              <Link to="/company/earnings" className={buttonClasses('outline', 'sm')}>Earnings</Link>
            </div>
          </SectionCard>
        </div>
      </main>
    </div>
  );
}