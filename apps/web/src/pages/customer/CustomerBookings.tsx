import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Truck, Package, CheckCircle2, CalendarClock, Clock, ShieldAlert, Calendar, MapPin, Receipt, Headphones, EmptyState, Skeleton, Button, badgeClasses, formatKes } from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { formatDateTime, formatKes, formatNumber } from '@/lib/format';
import { BOOKING_STATUS, PAYMENT_STATUS, SERVICE_LABELS } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { cn } from '@/lib/cn';
import { SectionCard, EmptyState, Skeleton, StatCard, MiniStat } from '@/components/ui';

const ACTIVE_STATUSES = [
  'PENDING_CONFIRMATION',
  'SEARCHING_FOR_DRIVER',
  'DRIVER_ASSIGNED',
  'DRIVER_ARRIVING',
  'AT_PICKUP',
  'LOADING',
  'IN_TRANSIT',
  'AT_DESTINATION',
  'UNLOADING',
];

export function CustomerBookings() {
  const user = useAuthStore((s) => s.user)!;
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'DISPUTED' | 'ALL'>('ACTIVE');
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState(1);
  const [limit] = useState(20);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['bookings', 'customer', statusFilter, search, page],
    queryFn: () => apiGet<{ data: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>('/api/v1/bookings', {
      limit,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
      search,
    }),
    refetchInterval: 30_000,
  });

  const bookings = data?.data ?? [];
  const pagination = data?.pagination ?? { page, limit, total: 0, pages: 0 };

  useEffect(() => {
    // sync URL status filter
    const urlParams = new URLSearchParams(window.location.search);
    const urlStatus = urlParams.get('status');
    if (urlStatus && ['ACTIVE', 'COMPLETED', 'CANCELLED', 'DISPUTED', 'ALL'].includes(urlStatus)) {
      setStatusFilter(urlStatus as any);
    }
  }, [statusFilter]);

  useEffect(() => {
    const urlParams = new URLSearchParams();
    if (statusFilter !== 'ALL') urlParams.set('status', statusFilter);
    if (search) urlParams.set('search', search);
    window.history.pushState({}, '', `/app/bookings?${urlParams.toString()}`);
  }, [statusFilter, search]);

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[210px]" /><Skeleton key={1} className="h-[210px]" /></SectionCard>;

  if (bookings.length === 0 && statusFilter !== 'ALL') {
    return (
      <SectionCard>
        <EmptyState
          icon={Truck}
          title={statusFilter === 'ACTIVE' ? 'No active bookings' : statusFilter === 'COMPLETED' ? 'No completed bookings' : 'No bookings'}
          description={statusFilter === 'ACTIVE' ? 'Book a move to get started.' : 'No bookings match your filter.'}
          action={statusFilter === 'ACTIVE' ? (
            <Link to="/app/book" className={buttonClasses('primary', 'sm')}>
              <Plus className="h-4 w-4" aria-hidden /> Book your first move
            </Link>
          ) : null}
        />
      </SectionCard>
    );
  }

  const active = bookings.filter((b) => ACTIVE_STATUSES.includes(b.status));
  const completed = bookings.filter((b) => b.status === 'COMPLETED');
  const cancelled = bookings.filter((b) => b.status === 'CANCELLED');
  const disputed = bookings.filter((b) => b.status === 'DISPUTED');

  const totalSpend = completed.reduce((sum, b) => sum + Number(b.totalAmount ?? 0), 0);
  const totalDistance = active.reduce((sum, b) => sum + Number(b.distanceKm ?? 0), 0);

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Truck className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">My bookings</span>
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
            <StatCard label="Active" value={formatNumber(active.length)} hint={active.length === 1 ? '1 booking in progress' : `${active.length} bookings in progress`} icon={Truck} tone="navy" />
            <StatCard label="Completed" value={formatNumber(completed.length)} hint="Delivered & closed" icon={CheckCircle2} tone="green" />
            <StatCard label="Total spent" value={formatKes(totalSpend)} hint="Across all completed bookings" icon={Receipt} tone="blue" />
            <StatCard label="Total distance" value={formatNumber(totalDistance)} hint="Km across active bookings" icon={MapPin} tone="amber" />
          </div>
        </SectionCard>

        <div className="mt-6">
          {bookings.length === 0 ? (
            <EmptyState
              icon={Package}
              title={statusFilter === 'ALL' ? 'No bookings yet' : `No ${statusFilter.toLowerCase()} bookings`}>
                {statusFilter === 'ACTIVE' && (
                  <p className="mt-2 text-sm text-slate-500">Book a move to get your first active booking.</p>
                )}
              </EmptyState>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {bookings.map((b) => (
                <Link
                  key={b.id}
                  to={`/app/bookings/${b.id}`}
                  className="card flex items-center justify-between px-4 py-3 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-navy-50 text-navy-800">
                      <ServiceIcon type={b.serviceType} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium text-navy-900 truncate">{b.reference}</p>
                      <p className="text-xs text-slate-500 truncate">{SERVICE_LABELS[b.serviceType] ?? b.serviceType} · {vehicleLabel(b.vehicleCategory)}</p>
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
        </div>
      </main>
    </div>
  );
}

function vehicleLabel(category?: string | null): string {
  return (category && VEHICLE_CATEGORY_LABELS[category]) || String(category ?? '—').replace(/_/g, ' ');
}