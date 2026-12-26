import { useAuthStore } from '@/stores/auth';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { SectionCard, ServiceIcon } from '@/components/portal/shared';
import { EmptyState, Skeleton } from '@/components/ui/Feedback';
import { CheckCircle2, ClipboardList, Package, Truck } from 'lucide-react';
import { StatCard } from '@/components/ui/StatCard';
import { Link } from 'react-router-dom';
import { SERVICE_LABELS, formatDateTime } from '@/lib/format';
import { BookingStatusBadge } from '@/components/ui/Badge';

export function DriverTrips() {
  const user = useAuthStore((s) => s.user)!;

  const { data: bookings, isLoading } = useQuery({
    queryKey: ['drivers', 'bookings', user.id],
    queryFn: () => apiGet<any[]>('/api/v1/drivers/bookings', { filter: 'active' }),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[250px]" /></SectionCard>;

  const active = bookings?.filter((b: any) => ['SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'].includes(b.status)) ?? [];
  const completed = bookings?.filter((b: any) => b.status === 'COMPLETED') ?? [];

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ClipboardList className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">My trips</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Active" value={active.length} hint={active.length > 0 ? 'Current trips in progress' : 'No active trips'} icon={Package} tone="navy" />
            <StatCard label="Completed" value={completed.length} hint="Delivered trips" icon={CheckCircle2} tone="green" />
          </div>
        </SectionCard>

        {isLoading ? (
          <SectionCard><Skeleton key={0} className="h-[200px]" /></SectionCard>
        ) : bookings?.length === 0 ? (
          <EmptyState
            icon={Truck}
            title={active.length === 0 ? 'No active trips' : 'No completed trips'}
            description={active.length === 0 ? 'Accept offers or wait for new bookings.' : 'No completed trips found.'}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {active.map((b: any) => (
              <Link
                key={b.id}
                to={`/driver/bookings/${b.id}`}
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
            {completed.map((b: any) => (
              <Link
                key={b.id}
                to={`/driver/bookings/${b.id}`}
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