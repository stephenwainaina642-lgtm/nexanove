import { useState, useEffect, useParams } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Truck, Package, CheckCircle2, Clock, MapPin, Receipt, Headphones, ArrowRight, Button,
  EmptyState, Skeleton, SectionCard, EmptyState as EmptyState2, StatCard, MiniStat, BookingStatusBadge, PaymentStatusBadge,
  MetaBadge, Tabs, TabsItem, TabsPanel, TrendChart, UploadButton, LocationPicker, MessagesPanel,
  Stars,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useAction } from '@/components/portal/shared';
import { BOOKING_STATUS, PAYMENT_STATUS, APPROVAL_STATUS, OFFER_STATUS, DISPUTE_STATUS, REFUND_STATUS, PAYOUT_STATUS, TICKET_STATUS, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS, statusMeta } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useDebounced } from '@/lib/hooks';

interface PlaceValue {
  lat: number;
  lng: number;
  label: string;
  address: string;
}

export function CustomerBookingDetail() {
  const { id } = useParams<{ id: string }>();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();

  const bookingQuery = useQuery({
    queryKey: ['booking', id],
    queryFn: () => apiGet<any>(`/api/v1/bookings/${id}`),
    staleTime: 30_000,
  });

  const trackingQuery = useQuery({
    queryKey: ['booking', id, 'tracking'],
    queryFn: () => apiGet<any>(`/api/v1/bookings/${id}/tracking`),
    staleTime: 15_000,
  });

  const { data: booking, isLoading: bookingLoading, isError: bookingError } = bookingQuery;
  const { data: tracking, isLoading: trackingLoading, isError: trackingError } = trackingQuery;

  if (bookingLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /><Skeleton key={1} className="h-[200px]" /></SectionCard>;

  if (bookingError) return <SectionCard><ErrorBlock error={bookingError} onRetry={() => void queryClient.invalidateQueries({ queryKey: ['booking', id] })} /></SectionCard>;

  if (!booking) return <SectionCard><EmptyState2 icon={Truck} title="Booking not found" description="The booking may have been moved or deleted." /></SectionCard>;

  const present = booking; // already presented by the API

  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'DISPUTED' | 'ALL'>('ACTIVE');

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlStatus = urlParams.get('status');
    if (urlStatus && ['ACTIVE', 'COMPLETED', 'CANCELLED', 'DISPUTED', 'ALL'].includes(urlStatus)) {
      setStatusFilter(urlStatus as any);
    }
  }, []);

  useEffect(() => {
    const urlParams = new URLSearchParams();
    if (statusFilter !== 'ALL') urlParams.set('status', statusFilter);
    window.history.pushState({}, '', `/app/bookings/${id}?status=${urlParams.toString()}`);
  }, [statusFilter, id]);

  // Render status badges
  const statusMetaArr = statusMeta(BOOKING_STATUS, present.status);

  // Calculate average rating for reviews section
  const avgRating = present.reviews && present.reviews.length > 0
    ? present.reviews.reduce((s: number, r: any) => s + (r.rating ?? 0), 0) / present.reviews.length
    : 0;

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <Link to="/app/bookings" className="font-medium text-navy-800 hover:text-navy-900">My bookings</Link>
          <ArrowRight className="h-3 w-3 mx-1 text-navy-400" aria-hidden />
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-6">
            {/* Booking header */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Booking reference</p>
                <p className="mt-1 font-semibold text-navy-950">{present.reference}</p>
                <p className="text-xs text-slate-500">Booked on {formatDateTime(present.createdAt)}</p>
              </div>
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Status</p>
                <MetaBadge meta={statusMetaArr} />
              </div>
            </div>

            {/* Pickup & Destination */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Pickup</p>
                <p className="mt-1 font-medium text-navy-950">{present.pickupLabel}</p>
                {present.pickupAddress && <p className="text-xs text-slate-500">{present.pickupAddress}</p>}
              </div>
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Destination</p>
                <p className="mt-1 font-medium text-navy-950">{present.destinationLabel}</p>
                {present.destinationAddress && <p className="text-xs text-slate-500">{present.destinationAddress}</p>}
              </div>
            </div>

            {/* Vehicle & Distance */}
            {present.vehicle && (
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Vehicle</p>
                  <p className="mt-1 font-medium text-navy-950">{present.vehicle?.make} {present.vehicle?.model}</p>
                  <p className="text-xs text-slate-500">{present.vehicleCategory ? VEHICLE_CATEGORY_LABELS[present.vehicleCategory] : '—'}</p>
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Distance</p>
                  <p className="mt-1 font-medium text-navy-950">{Number(present.distanceKm ?? 0).toFixed(1)} km</p>
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Estimated weight</p>
                  <p className="mt-1 font-medium text-navy-950">{Number(present.estimatedWeightKg ?? 0)} kg</p>
                </div>
              </div>
            )}

            {/* Pricing */}
            {present.totalAmount && (
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Total</p>
                <p className="mt-1 font-semibold text-navy-950">KES {formatKes(present.totalAmount)}</p>
              </div>
            )}

            {/* Payment */}
            {present.paymentStatus && (
              <div className="mt-4">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Payment status</p>
                <PaymentStatusBadge status={present.paymentStatus} />
              </div>
            )}

            {/* Driver info */}
            {present.driver && (
              <div className="mt-4 pt-4 border-t border-navy-50">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Driver</p>
                <p className="mt-1 font-medium text-navy-950">{present.driver?.user?.firstName} {present.driver?.user?.lastName}</p>
                <p className="text-xs text-slate-500">Phone: {present.driver?.user?.phone ?? '—'}</p>
              </div>
            )}

            {/* Schedule */}
            {present.isScheduled && present.scheduledAt && (
              <div className="mt-4">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Scheduled at</p>
                <p className="mt-1 font-medium text-navy-950">{formatDateTime(present.scheduledAt)}</p>
              </div>
            )}

            {/* Items / cargo */}
            {present.items && present.items.length > 0 && (
              <div className="mt-4">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Items</p>
                <ul className="mt-2 space-y-1 text-sm text-slate-600">
                  {present.items.map((item: any, i: number) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Photos */}
            {present.photos && present.photos.length > 0 && (
              <div className="mt-4 grid grid-cols-2 gap-3">
                {present.photos.map((p: any, i: number) => (
                  <div key={p.id} className="rounded-xl bg-navy-50 p-3">
                    <p className="text-xs text-slate-500">{p.kind}</p>
                    <a href={`/api/v1/files/${p.fileId}`} className="text-[11px] font-medium text-navy-600 hover:text-navy-800" download>Download</a>
                  </div>
                ))}
              </div>
            )}

            {/* Disputes */}
            {present.disputes && present.disputes.length > 0 && (
              <div className="mt-4">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Disputes</p>
                <ul className="mt-2 space-y-1 text-sm text-slate-600">
                  {present.disputes.map((d: any, i: number) => (
                    <li key={i}>
                      <span className="font-medium text-navy-900">{d.category}</span>: {d.description.substring(0, 80) + (d.description.length > 80 ? '…' : '')}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Reviews */}
            {present.reviews && present.reviews.length > 0 && (
              <div className="mt-4">
                <Stars value={avgRating} />{' '}
                <p className="mt-1 text-xs text-slate-500">({present.reviews.length} reviews)</p>
              </div>
            )}

            {/* Refunds */}
            {present.refunds && present.refunds.length > 0 && (
              <div className="mt-4">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Refunds</p>
                <ul className="mt-2 space-y-1 text-sm text-slate-600">
                  {present.refunds.map((r: any, i: number) => (
                    <li key={i}>
                      <span className="font-medium text-navy-900">{r.status}</span>: KES {formatKes(r.amount)} {r.providerRef ? `(Ref: ${r.providerRef})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Status history */}
            {present.statusHistory && present.statusHistory.length > 0 && (
              <div className="mt-4">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Status history</p>
                <BookingTimeline history={present.statusHistory} />
              </div>
            )}

            {/* Actions */}
            {present.status !== 'COMPLETED' && present.status !== 'CANCELLED' && (
              <div className="mt-6 pt-4 border-t border-navy-50">
                <button onClick={() => setStatusFilter('ACTIVE')} className="mb-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-navy-700 hover:text-navy-900">Track booking</button>
                {present.paymentStatus !== 'SUCCEEDED' && (
                  <button onClick={() => window.confirm('Cancel this booking?') ? window.location.href = `/app/bookings/${present.id}/cancel` : null} className="mb-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-red-600 hover:text-red-800">Cancel booking</button>
                )}
                {present.paymentStatus === 'PENDING' && (
                  <button onClick={() => window.confirm('Confirm delivery?') ? window.location.href = `/app/bookings/${present.id}/confirm-delivery` : null} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-volt-600 hover:text-volt-800">Confirm delivery</button>
                )}
              </div>
            )}

            {!present.driver && present.status === 'SEARCHING_FOR_DRIVER' && (
              <div className="mt-4">
                <p className="text-[13px] font-semibold text-navy-800">Finding a driver for your booking…</p>
                <p className="mt-1 text-sm text-slate-500">We are matching your request with verified drivers in your area.</p>
              </div>
            )}

            {/* Messages panel - always show for active bookings with a driver */}
            {present.driver && (
              <MessagesPanel bookingId={present.id} disabled={false} />
            )}

            {/* Dispute button for eligible bookings */}
            {['COMPLETED', 'CANCELLED', 'DISPUTED', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'].includes(present.status) && (
              <button onClick={() => window.confirm('Raise a dispute for this booking?') ? window.location.href = `/app/bookings/${present.id}/disputes` : null} className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-amber-600 hover:text-amber-800">Raise dispute</button>
            )}
          </div>
        </SectionCard>
      </main>
    </div>
  );
}