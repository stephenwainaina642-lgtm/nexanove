import { useCompanyContext } from '@/stores/company';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import { SectionCard, ServiceIcon } from '@/components/portal/shared';
import { EmptyState, Skeleton } from '@/components/ui/Feedback';
import { CheckCircle2, ChevronDown, ClipboardList, Package, Plus, Truck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, buttonClasses } from '@/components/ui/Button';
import { StatCard } from '@/components/ui/StatCard';
import { SERVICE_LABELS, formatDateTime } from '@/lib/format';
import { BookingStatusBadge } from '@/components/ui/Badge';

export function CompanyBookings() {
  const { company } = useCompanyContext();
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'DISPUTED' | 'ALL'>('ACTIVE');
  const [search] = useState<string>('');

  const { data: bookings, isLoading } = useQuery({
    queryKey: ['companies', company?.id, 'bookings', statusFilter, search],
    enabled: Boolean(company?.id),
    queryFn: () => apiGet<{ data: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>(`/api/v1/companies/${company?.id}/bookings`, {
      limit: 20,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
      search,
    }),
    refetchInterval: 30_000,
  });

  useEffect(() => {
    const urlParams = new URLSearchParams();
    if (statusFilter !== 'ALL') urlParams.set('status', statusFilter);
    if (search) urlParams.set('search', search);
    window.history.pushState({}, '', `/company/bookings?${urlParams.toString()}`);
  }, [statusFilter, search]);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlStatus = urlParams.get('status');
    if (urlStatus && ['ACTIVE', 'COMPLETED', 'CANCELLED', 'DISPUTED', 'ALL'].includes(urlStatus)) {
      setStatusFilter(urlStatus as any);
    }
  }, []);

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[250px]" /></SectionCard>;

  const myBookings = bookings?.data ?? [];

  if (myBookings.length === 0 && statusFilter !== 'ALL') {
    return (
      <SectionCard>
        <EmptyState
          icon={ClipboardList}
          title={statusFilter === 'ACTIVE' ? 'No active bookings' : statusFilter === 'COMPLETED' ? 'No completed bookings' : 'No bookings'}
          description={statusFilter === 'ACTIVE' ? 'Bookings will appear here.' : 'No bookings match your filter.'}
          action={statusFilter === 'ACTIVE' ? (
            <Link to="/company/bookings" className={buttonClasses('primary', 'sm')}>
              <Plus className="h-4 w-4" aria-hidden /> View all
            </Link>
          ) : null}
        />
      </SectionCard>
    );
  }

  const active = myBookings.filter((b: any) => ['SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'].includes(b.status));
  const completed = myBookings.filter((b: any) => b.status === 'COMPLETED');

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ClipboardList className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Company bookings</span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setStatusFilter('ACTIVE')}>Active</Button>
            <Button variant="outline" size="sm" onClick={() => setStatusFilter('COMPLETED')}>Completed</Button>
            <Button variant="outline" size="sm" onClick={() => setStatusFilter('CANCELLED')}>Cancelled</Button>
            <Button variant="outline" size="sm" onClick={() => setStatusFilter('DISPUTED')}>Disputed</Button>
            <Button variant="primary" size="sm">All <ChevronDown className="h-3 w-3" aria-hidden /></Button>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Active" value={active.length} hint={active.length > 0 ? `${active.length} trips in progress` : 'No active bookings'} icon={Truck} tone="navy" />
            <StatCard label="Completed" value={completed.length} hint="Delivered trips" icon={CheckCircle2} tone="green" />
            <StatCard label="Total" value={myBookings.length} hint="All company bookings" icon={Package} tone="navy" />
          </div>
        </SectionCard>

        {myBookings.length === 0 ? (
          <EmptyState
            icon={Package}
            title={statusFilter === 'ALL' ? 'No bookings yet' : `No ${statusFilter.toLowerCase()} bookings`}
            description={statusFilter === 'ACTIVE' ? 'Bookings will appear here once drivers are assigned.' : 'No bookings match your filter.'}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {myBookings.map((b: any) => (
              <Link
                key={b.id}
                to={`/company/bookings/${b.id}`}
                className="card flex items-center justify-between px-4 py-3 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-navy-50 text-navy-800">
                    <ServiceIcon type={b.serviceType} />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-navy-900 truncate">{b.reference}</p>
                    <p className="text-xs text-slate-500 truncate">{SERVICE_LABELS[b.serviceType] ?? b.serviceType}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <BookingStatusBadge status={b.status} />
                  <span className="text-xs text-slate-500">{formatDateTime(b.createdAt)}</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}