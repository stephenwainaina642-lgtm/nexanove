import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, errorMessage } from '@/lib/api';
import { useState } from 'react';
import { MessagesPanel, SectionCard } from '@/components/portal/shared';
import { EmptyState, Skeleton } from '@/components/ui/Feedback';
import { ArrowRight, Truck } from 'lucide-react';
import { toast } from '@/stores/toast';
import { MetaBadge, PaymentStatusBadge } from '@/components/ui/Badge';
import { BOOKING_STATUS, SERVICE_LABELS, formatKes, statusMeta } from '@/lib/format';
import { Button } from '@/components/ui/Button';


export function DriverTripDetail() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const bookingQuery = useQuery({
    queryKey: ['booking', id],
    queryFn: () => apiGet<any>(`/api/v1/bookings/${id}`),
    staleTime: 30_000,
  });

  const { data: booking, isLoading, isError } = bookingQuery;

  const [, setStatus] = useState<string | undefined>(undefined);

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /><Skeleton key={1} className="h-[200px]" /></SectionCard>;
  if (isError || !booking) return <SectionCard><EmptyState icon={Truck} title="Trip not found" /></SectionCard>;

  const present = booking; // already presented format


  // Status transition actions
  const handleStatusChange = async (action: 'NAVIGATE' | 'ARRIVE' | 'START_LOADING' | 'START_TRIP' | 'ARRIVE_DESTINATION' | 'COMPLETE') => {
    const ACTIVE = ['PENDING_CONFIRMATION', 'SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'];
    if (!ACTIVE.includes(present.status)) {
      toast.error('Action not allowed', `This booking is ${present.status} and cannot be updated with this action.`);
      return;
    }

    const transitions: Record<string, string> = {
      NAVIGATE: 'DRIVER_ASSIGNED',
      ARRIVE: 'AT_PICKUP',
      START_LOADING: 'LOADING',
      START_TRIP: 'IN_TRANSIT',
      ARRIVE_DESTINATION: 'AT_DESTINATION',
      COMPLETE: 'COMPLETED',
    };

    const newStatus = transitions[action];
    if (!newStatus) return;

    try {
      const result = await apiPost<any>(`/api/v1/drivers/bookings/${id}/status`, { action });
      setStatus(result?.status ?? newStatus);
      toast.success('Status updated', `Booking is now ${result?.status ?? newStatus}.`);
      void queryClient.invalidateQueries({ queryKey: ['booking', id] });
    } catch (err: any) {
      toast.error('Failed to update status', errorMessage(err));
    }
  };

  // Upload proof

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <Link to="/driver/bookings" className="font-medium text-navy-800 hover:text-navy-900">My trips</Link>
          <ArrowRight className="h-3 w-3 mx-1 text-navy-400" aria-hidden />
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {isLoading ? (
            <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>
          ) : !booking ? (
            <EmptyState icon={Truck} title="Trip not found" />
          ) : (
            <div className="grid gap-6">
              {/* Booking info */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Reference</p>
                  <p className="mt-1 font-medium text-navy-950">{present.reference}</p>
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Status</p>
                  <MetaBadge meta={statusMeta(BOOKING_STATUS, present.status)} />
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Service</p>
                  <p className="mt-1 font-medium text-navy-950">{SERVICE_LABELS[present.serviceType] ?? present.serviceType}</p>
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Vehicle</p>
                  {present.vehicle && (
                    <p className="mt-1 font-medium text-navy-950">{present.vehicle.make} {present.vehicle.model}</p>
                  )}
                  {!present.vehicle && <p className="mt-1 text-sm text-slate-500">No vehicle assigned</p>}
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
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Payment</p>
                  <PaymentStatusBadge status={present.paymentStatus} />
                </div>
              )}

              {/* Driver actions */}
              <div className="mt-6 pt-4 border-t border-navy-50">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Trip actions</p>
                <div className="grid grid-cols-2 gap-2 mt-3">
                  {['NAVIGATE', 'ARRIVE', 'START_LOADING', 'START_TRIP', 'ARRIVE_DESTINATION', 'COMPLETE'].map((action) => (
                    <Button
                      key={action}
                      variant="outline"
                      size="sm"
                      onClick={() => handleStatusChange(action as any)}
                      disabled={present.status !== 'DRIVER_ASSIGNED' && present.status !== 'AT_PICKUP' && present.status !== 'LOADING' && present.status !== 'IN_TRANSIT' && present.status !== 'AT_DESTINATION' && present.status !== 'UNLOADING'}
                    >
                      {action}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Messages */}
              {present.driver && (
                <section className="mt-6">
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Messages</p>
                  <MessagesPanel bookingId={present.id} disabled={present.status in ['CANCELLED', 'COMPLETED'] || !present.driver} />
                </section>
              )}

              {/* Dispute for completed/cancelled */}
              {['COMPLETED', 'CANCELLED', 'DISPUTED', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'].includes(present.status) && (
                <div className="mt-4">
                  <button onClick={() => window.confirm('Raise a dispute for this booking?') ? window.location.href = `/driver/bookings/${present.id}/disputes` : null} className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-amber-600 hover:text-amber-800">Raise dispute</button>
                </div>
              )}
            </div>
          )}
        </SectionCard>
      </main>
    </div>
  );
}