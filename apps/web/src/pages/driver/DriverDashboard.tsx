import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Gauge, ClipboardList, Wallet, Package, UserCheck, LifeBuoy, ArrowRight, Button,
  EmptyState, Skeleton, SectionCard, StatCard, MiniStat, Badge, formatKes, formatNumber,
  formatDateTime, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS, BOOKING_STATUS, PAYMENT_STATUS,
  PAYOUT_STATUS, TICKET_STATUS, statusMeta, TONE_CLASSES, TONE_DOT,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/cn';
import { useDebounced } from '@/lib/hooks';

export function DriverDashboard() {
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();

  // Dashboard data
  const { data: dashboard, isLoading } = useQuery({
    queryKey: ['drivers', 'dashboard'],
    queryFn: () => apiGet<any>('/api/v1/drivers/dashboard'),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /><Skeleton key={1} className="h-[200px]" /></SectionCard>;

  const profile = dashboard?.profile || {};
  const availability = dashboard?.availability || {};
  const activeBooking = dashboard?.activeBooking;
  const pendingOffers = dashboard?.pendingOffers || [];

  const ratingAvg = profile.ratingAvg ?? 0;
  const ratingCount = profile.ratingCount ?? 0;
  const completedTrips = profile.completedTrips ?? 0;
  const cancelledTrips = profile.cancelledTrips ?? 0;
  const totalOffers = profile.totalOffers ?? 0;
  const acceptedOffers = profile.acceptedOffers ?? 0;
  const acceptanceRate = totalOffers > 0 ? Math.round((acceptedOffers / totalOffers) * 100) : 0;
  const totalEarnings = profile.totalEarnings ?? 0;
  const availableEarnings = dashboard?.earnings?.available ?? 0;
  const pendingPayout = dashboard?.earnings?.pendingPayout ?? 0;

  // Status badge for profile
  const approvalMeta = statusMeta({ label: 'Pending review', tone: 'amber' }, profile.approvalStatus ?? 'PENDING');

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Gauge className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Dashboard</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/driver/bookings')}>
            Trips
          </Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/driver/earnings')}>
            Earnings
          </Button>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {/* Profile summary */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Approval status" value={approvalMeta.label} hint={approvalMeta.description} icon={ShieldAlert} tone={approvalMeta.tone} />
            <StatCard label="Rating" value={`${ratingAvg.toFixed(1)}/5`} hint={`${ratingCount} ratings`} icon={CheckCircle2} tone="green" />
            <StatCard label="Completed trips" value={formatNumber(completedTrips)} icon={Truck} tone="navy" />
            <StatCard label="Cancelled" value={formatNumber(cancelledTrips)} icon={Clock} tone="red" />
          </div>

          {/* Availability */}
          {availability.isOnline !== undefined && (
            <div className="mt-4 p-4 border border-navy-200 rounded-xl bg-navy-50/50">
              <p className="font-medium text-navy-900">Availability</p>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div>
                  <p className="text-sm text-navy-800">Online</p>
                  <Badge tone={availability.isOnline ? 'green' : 'amber'} dot>
                    {availability.isOnline ? 'Online' : 'Offline'}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm text-navy-800">Available</p>
                  <Badge tone={availability.isAvailable ? 'green' : 'amber'} dot>
                    {availability.isAvailable ? 'Available' : 'Busy'}
                  </Badge>
                </div>
              </div>
              {availability.lastHeartbeatAt && (
                <p className="mt-2 text-xs text-slate-500">Last heartbeat: {formatDateTime(availability.lastHeartbeatAt)}</p>
              )}
            </div>
          )}

          {/* Active booking */}
          {activeBooking && (
            <div className="mt-4 p-4 border border-navy-200 rounded-xl bg-navy-50/50">
              <p className="font-medium text-navy-900">Active booking</p>
              <Link to={`/driver/bookings/${activeBooking.id}`} className="font-medium text-navy-800 hover:text-navy-900">
                {activeBooking.reference}
              </Link>
              <p className="mt-1 text-sm text-slate-500">{SERVICE_LABELS[activeBooking.serviceType] ?? activeBooking.serviceType}</p>
            </div>
          )}

          {/* Pending offers */}
          {pendingOffers.length > 0 && (
            <div className="mt-4">
              <p className="font-medium text-navy-900">Pending offers ({pendingOffers.length})</p>
              <ul className="mt-2 space-y-2 text-sm text-slate-600">
                {pendingOffers.slice(0, 3).map((o: any) => (
                  <li key={o.id}>
                    <strong>{o.booking?.reference}</strong> · {SERVICE_LABELS[o.booking?.serviceType] ?? o.booking?.serviceType} · KES {formatKes(o.quote ?? 0)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Quick actions */}
          {(!profile.approvalStatus || profile.approvalStatus === 'PENDING') && (
            <div className="mt-6 p-4 border border-amber-200 bg-amber-50 rounded-xl">
              <p className="font-medium text-amber-800">Complete onboarding to go online</p>
              <p className="mt-1 text-sm text-amber-700">You need an approved profile, unexpired licence, and at least one approved available vehicle.</p>
              <Link to="/driver/onboarding" className={buttonClasses('primary', 'sm')}>Go to onboarding</Link>
            </div>
          )}
        </SectionCard>

        {/* Earnings breakdown */}
        {dashboard?.earnings && (
          <SectionCard title="Earnings breakdown" className="mt-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Available</p>
                <p className="mt-1 font-semibold text-navy-950">KES {formatKes(availableEarnings)}</p>
                <p className="text-xs text-slate-500">Ready for payout</p>
              </div>
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Pending payout</p>
                <p className="mt-1 font-semibold text-navy-950">KES {formatKes(pendingPayout)}</p>
                <p className="text-xs text-slate-500">Awaiting processing</p>
              </div>
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Total earnings</p>
                <p className="mt-1 font-semibold text-navy-950">KES {formatKes(totalEarnings)}</p>
                <p className="text-xs text-slate-500">Lifetime earnings</p>
              </div>
            </div>

            <div className="mt-4">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Recent earnings (last 8)</p>
              <ul className="mt-2 space-y-1 max-h-48 overflow-y-auto text-sm text-slate-600">
                {(dashboard.earnings?.recentEarnings ?? []).slice(0, 8).map((e: any, i: number) => (
                  <li key={i}>
                    <span className="font-medium text-navy-900">{e.type ?? 'Earnings'}</span>: KES {formatKes(e.amount ?? 0)} {e.date ? `· ${formatDate(e.date)}` : ''}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Earnings trend (7 days)</p>
              <TrendChart
                data={dashboard.earnings?.earningsTrend ?? []}
                series={[{ key: 'amount', label: 'Earnings', color: '#0B1F3A' }]}
                height={180}
              />
            </div>
          </SectionCard>
        )}
      </main>
    </div>
  );
}