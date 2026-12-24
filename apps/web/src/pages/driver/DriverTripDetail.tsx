import { useState, useParams } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Truck, Package, Clock, MapPin, Receipt, Headphones, ArrowRight, Button,
  EmptyState, Skeleton, SectionCard, BookingStatusBadge, PaymentStatusBadge, MetaBadge,
  formatKes, formatDateTime, formatNumber, statusMeta, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useAction } from '@/components/portal/shared';
import { BOOKING_STATUS, PAYMENT_STATUS, APPROVAL_STATUS, OFFER_STATUS, DISPUTE_STATUS, REFUND_STATUS, PAYOUT_STATUS, TICKET_STATUS } from '@/lib/format';
import { cn } from '@/lib/cn';

interface PlaceValue {
  lat: number;
  lng: number;
  label: string;
  address: string;
}

export function DriverTripDetail() {
  const { id } = useParams<{ id: string }>();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();

  const bookingQuery = useQuery({
    queryKey: ['booking', id],
    queryFn: () => apiGet<any>(`/api/v1/bookings/${id}`),
    staleTime: 30_000,
  });

  const { data: booking, isLoading, isError } = bookingQuery;

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /><Skeleton key={1} className="h-[200px]" /></SectionCard>;
  if (isError || !booking) return <SectionCard><EmptyState icon={Truck} title="Trip not found" /></SectionCard>;

  const present = booking; // already presented format

  const [status, setStatus] = useState(present.status);
  const [note, setNote] = useState<string>('');
  const [otp, setOtp] = useState<string>('');
  const [deliveryPhotoFileIds, setDeliveryPhotoFileIds] = useState<string[]>([]);
  const [signatureFileId, setSignatureFileId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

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
      const result = await apiPatch(`/api/v1/drivers/bookings/${id}/status`, { action });
      setStatus(result.data?.status ?? newStatus);
      toast.success('Status updated', `Booking is now ${result.data?.status ?? newStatus}.`);
      void queryClient.invalidateQueries({ queryKey: ['booking', id] });
    } catch (err: any) {
      toast.error('Failed to update status', errorMessage(err));
    }
  };

  // Upload proof
  const handleUpload = async (purpose: 'PICKUP_PROOF' | 'CARGO_PHOTO' | 'DELIVERY_PROOF' | 'SIGNATURE') => {
    // Upload button would handle file selection
    // For now, show a placeholder
    toast.info('Upload proof', `Select a ${purpose} file`);
  };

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