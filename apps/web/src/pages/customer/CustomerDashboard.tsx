import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Headphones,
  MapPin,
  Package,
  Plus,
  ReceiptText,
  Truck,
} from 'lucide-react';
import { apiGet } from '@/lib/api';
import { formatKes, formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/stores/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { buttonClasses } from '@/components/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback';
import { BookingCard, SectionCard, ServiceIcon, type Rec } from '@/components/portal/shared';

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

const SERVICE_SHORTCUTS: { code: string; title: string; blurb: string; tint: string }[] = [
  { code: 'CARGO', title: 'Send cargo', blurb: 'Parcels, stock & materials', tint: 'bg-navy-50 text-navy-800' },
  { code: 'HOUSE_RELOCATION', title: 'Move home', blurb: 'Packing, loading & assembly', tint: 'bg-volt-50 text-volt-700' },
  { code: 'OFFICE_RELOCATION', title: 'Relocate office', blurb: 'Furniture, IT & documents', tint: 'bg-sky-50 text-sky-700' },
  { code: 'PASSENGER', title: 'Book a ride', blurb: 'Vetted passenger vehicles', tint: 'bg-violet-50 text-violet-700' },
];

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function CustomerDashboard() {
  const user = useAuthStore((s) => s.user)!;
  const query = useQuery({
    queryKey: ['bookings', 'customer-dashboard'],
    queryFn: () => apiGet<Rec[]>('/api/v1/bookings', { limit: 50 }),
  });

  const bookings = query.data ?? [];
  const active = bookings.filter((b) => ACTIVE_STATUSES.includes(b.status));
  const completed = bookings.filter((b) => b.status === 'COMPLETED');
  const inFlight = bookings.filter((b) => ['IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'].includes(b.status));
  const totalSpend = completed.reduce((sum, b) => sum + Number(b.totalAmount ?? 0), 0);
  const upcoming = bookings
    .filter((b) => b.isScheduled && b.scheduledAt && new Date(b.scheduledAt).getTime() > Date.now() && ACTIVE_STATUSES.includes(b.status))
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting()}, ${user.firstName}`}
        description="Book a move, track live deliveries and keep every receipt in one place."
        actions={
          <>
            <Link to="/app/bookings" className={buttonClasses('outline', 'md')}>
              <ClipboardList className="h-4 w-4" aria-hidden />
              My bookings
            </Link>
            <Link to="/app/book" className={buttonClasses('primary', 'md')}>
              <Plus className="h-4 w-4" aria-hidden />
              Book a move
            </Link>
          </>
        }
      />

      {active.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-volt-200 bg-volt-50/70">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-6">
            <div className="flex min-w-0 items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-volt-700 shadow-sm">
                <Truck className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-navy-950">
                  {active.length === 1 ? 'You have 1 active booking' : `You have ${active.length} active bookings`}
                </p>
                <p className="mt-0.5 line-clamp-2 text-[13px] text-navy-700">
                  {active[0].reference} · {String(active[0].pickupLabel ?? '')} → {String(active[0].destinationLabel ?? '')}
                  {inFlight.length > 0 ? ' · In transit' : ''}
                </p>
              </div>
            </div>
            <Link to={`/app/bookings/${active[0].id}`} className={buttonClasses('primary', 'sm')}>
              Track booking
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active bookings" value={formatNumber(active.length)} hint={inFlight.length ? `${inFlight.length} currently in transit` : 'Nothing in transit right now'} icon={Truck} tone="navy" loading={query.isLoading} />
        <StatCard label="Completed moves" value={formatNumber(completed.length)} hint="Delivered & closed bookings" icon={CheckCircle2} tone="green" loading={query.isLoading} />
        <StatCard label="Total spent" value={formatKes(totalSpend)} hint="Across completed bookings" icon={ReceiptText} tone="blue" loading={query.isLoading} />
        <StatCard
          label="Next scheduled"
          value={upcoming ? new Date(upcoming.scheduledAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' }) : '—'}
          hint={upcoming ? `${upcoming.reference} · ${new Date(upcoming.scheduledAt).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}` : 'Book ahead to lock in a slot'}
          icon={CalendarClock}
          tone="amber"
          loading={query.isLoading}
        />
      </div>

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight text-navy-950">What are you moving?</h2>
            <p className="text-[13px] text-slate-500">Pick a service and get an instant, itemised quote.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SERVICE_SHORTCUTS.map((s) => (
            <Link
              key={s.code}
              to={`/app/book?service=${s.code}`}
              className="group card flex items-center gap-4 p-4 transition hover:-translate-y-0.5 hover:border-navy-200 hover:shadow-pop"
            >
              <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', s.tint)}>
                <ServiceIcon type={s.code} className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-navy-950">{s.title}</span>
                <span className="mt-0.5 block truncate text-xs text-slate-500">{s.blurb}</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-navy-800" aria-hidden />
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <SectionCard
          title="Recent bookings"
          description="Your latest moves and their current status."
          actions={
            <Link to="/app/bookings" className="inline-flex items-center gap-1 text-[13px] font-medium text-navy-700 hover:text-navy-950">
              View all <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
          bodyClassName="p-4 sm:p-5"
        >
          {query.isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-[210px]" />
              ))}
            </div>
          ) : query.isError ? (
            <ErrorState message="We couldn't load your bookings right now." onRetry={() => void query.refetch()} />
          ) : bookings.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No bookings yet"
              description="Your first move is a few taps away. Get an instant quote for cargo, a home move or an office relocation."
              action={
                <Link to="/app/book" className={buttonClasses('primary', 'sm')}>
                  <Plus className="h-4 w-4" aria-hidden />
                  Book your first move
                </Link>
              }
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {bookings.slice(0, 4).map((b) => (
                <BookingCard key={b.id} booking={b} to={`/app/bookings/${b.id}`} />
              ))}
            </div>
          )}
        </SectionCard>

        <div className="space-y-6">
          <SectionCard title="Need a hand?" description="Our support team is here for every step of your move." icon={<Headphones className="h-4 w-4" aria-hidden />}>
            <ul className="space-y-3 text-[13px] leading-relaxed text-slate-600">
              <li className="flex gap-2.5">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden />
                Track your driver live from the booking page once a trip starts.
              </li>
              <li className="flex gap-2.5">
                <ReceiptText className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden />
                Pay by M-Pesa or cash on delivery — every payment is recorded on the booking.
              </li>
              <li className="flex gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden />
                Share your delivery code only when your items arrive as expected.
              </li>
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link to="/app/support" className={buttonClasses('primary', 'sm')}>
                Visit help centre
              </Link>
              <Link to="/app/bookings" className={buttonClasses('outline', 'sm')}>
                Open bookings
              </Link>
            </div>
          </SectionCard>

          {active.length > 0 && (
            <SectionCard title="In progress" description="Jump back into an active booking." bodyClassName="space-y-3">
              {active.slice(0, 3).map((b) => (
                <Link
                  key={b.id}
                  to={`/app/bookings/${b.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-navy-100 px-3.5 py-3 transition hover:border-navy-200 hover:bg-navy-50/50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-navy-950">{b.reference}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {b.pickupLabel} → {b.destinationLabel}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-navy-700">
                    View <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </span>
                </Link>
              ))}
            </SectionCard>
          )}

          <div className="rounded-2xl bg-navy-950 p-5 text-white sm:p-6">
            <p className="eyebrow text-volt-400">Moving office?</p>
            <h3 className="mt-2 text-lg font-semibold tracking-tight">Relocate with a vetted crew</h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-navy-100/80">
              Packing, dismantling, assembly and temporary storage can be added to any office or home move.
            </p>
            <Link to="/app/book?service=OFFICE_RELOCATION" className={cn(buttonClasses('volt', 'sm'), 'mt-4')}>
              Get an office quote <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
