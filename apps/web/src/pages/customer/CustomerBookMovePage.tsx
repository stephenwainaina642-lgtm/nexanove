import { useState, useNavigate, useQuery } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Package, Truck, Home, Users, Calendar, MapPin, Package as PackageIcon, Receipt, Clock, Phone, CheckCircle2, ShieldAlert, CalendarClock } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { formatKes, formatKesCompact, formatDateTime, formatDate } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/stores/auth';
import { useAction } from '@/components/portal/shared';
import { ServiceIcon, serviceLabel, ErrorBlock, BookingStatusBadge, PaymentStatusBadge, SectionCard, EmptyState, Skeleton, TrendChart, StatCard, MiniStat, BookingCard } from '@/components/ui';
import { MapView, LocationPicker } from '@/components';
import { ACTIVE_STATUSES, BOOKING_STATUS, PAYMENT_STATUS, SERVICE_LABELS, SERVICE_DESCRIPTIONS, VEHICLE_CATEGORY_LABELS } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';

const SERVICE_SHORTCUTS = [
  { code: 'CARGO', title: 'Cargo delivery', blurb: 'Parcels, stock & materials', tint: 'bg-navy-50 text-navy-800' },
  { code: 'HOUSE_RELOCATION', title: 'Move home', blurb: 'Packing, loading & assembly', tint: 'bg-volt-50 text-volt-700' },
  { code: 'OFFICE_RELOCATION', title: 'Relocate office', blurb: 'Furniture, IT & documents', tint: 'bg-sky-50 text-sky-700' },
  { code: 'PASSENGER', title: 'Book a ride', blurb: 'Vetted passenger vehicles', tint: 'bg-violet-50 text-violet-700' },
];

export function CustomerBookMovePage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();

  // Step 1: services selection
  const [step, setStep] = useState(1);
  const [selectedService, setSelectedService] = useState<'CARGO' | 'HOUSE_RELOCATION' | 'OFFICE_RELOCATION' | 'PASSENGER'>('CARGO');
  const [selectedVehicleCategory, setSelectedVehicleCategory] = useState<'MOTORCYCLE' | 'TUK_TUK' | 'PICKUP' | 'SMALL_VAN' | 'PANEL_VAN' | 'CANTER'>('MOTORCYCLE');
  const [pickup, setPickup] = useState<{ lat: number; lng: number; label: string; address: string }>({ lat: -1.2864, lng: 36.8174, label: 'Current location', address: '' });
  const [destination, setDestination] = useState<{ lat: number; lng: number; label: string; address: string }>({ lat: -1.2864, lng: 36.8174, label: 'Nairobi', address: 'Nairobi, Kenya' });
  const [details, setDetails] = useState<Record<string, unknown>>({});
  const [additionalServices, setAdditionalServices] = useState<string[]>([]);
  const [promoCode, setPromoCode] = useState<string>('');
  const [loading, setLoading] = useState(false);

  // Step 2: quote options
  const [quoteOptions, setQuoteOptions] = useState<{ vehicleCategory: string; name: string; description: string; icon: string; maxWeightKg: number; maxVolumeM3: number; maxPassengers: number; quote: string }[]>([]);
  const [quoteReasons, setQuoteReasons] = useState<string[]>([]);
  const [selectedQuote, setSelectedQuote] = useState<{ vehicleCategory: string; name: string; description: string; icon: string; maxWeightKg: number; maxVolumeM3: number; maxPassengers: number; quote: string } | null>(null);

  // Step 3: checkout
  const [checkoutData, setCheckoutData] = useState<Record<string, unknown>>({});
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'MPESA'>('CASH');
  const [mpesaPhone, setMpesaPhone] = useState<string>('');
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);

  // Load services
  const { data: services, isLoading: servicesLoading } = useQuery({
    queryKey: ['services'],
    queryFn: () => apiGet<{ code: string; name: string; description: string }[]>('/api/v1/services'),
  });

  if (servicesLoading) return <SectionCard title="Loading services" description="Please wait..." />;

  const go = (target: number) => setStep(target);

  const prev = () => step > 1 ? setStep(step - 1) : null;

  const handlePickupChange = (value: { lat: number; lng: number; label: string; address: string }) => setPickup(value);
  const handleDestinationChange = (value: { lat: number; lng: number; label: string; address: string }) => setDestination(value);

  // When service changes, reset vehicle category to default
  // Quote options fetch
  const fetchQuoteOptions = async () => {
    setQuoteReasons([]);
    setQuoteOptions([]);
    setSelectedQuote(null);
    if (!pickup.lat || !pickup.lng || !destination.lat || !destination.lng) {
      toast.error('Pickup and destination required', 'Please select pickup and destination locations first.');
      return;
    }
    setLoading(true);
    try {
      const resp = await apiPost<{ options: any[]; reasons: string[] }>('/api/v1/quotes/options', {
        serviceType: selectedService,
        pickup: { lat: pickup.lat, lng: pickup.lng },
        destination: { lat: destination.lat, lng: destination.lng },
        details: { ...details, additionalServices },
        promoCode,
      });
      setQuoteOptions(resp.options ?? []);
      setQuoteReasons(resp.reasons ?? []);
      if (resp.options && resp.options.length === 1) {
        setSelectedQuote(resp.options[0]);
        go(3);
      }
    } catch (err: any) {
      setQuoteReasons(err.details ? err.details.map((d: any) => d.message || d) : ['Something went wrong']);
    } finally {
      setLoading(false);
    }
  };

  // Select quote
  const selectQuote = (q: any) => {
    setSelectedQuote(q);
    go(3);
  };

  // Checkout submit
  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckoutData({
      ...checkoutData,
      serviceType: selectedService,
      vehicleCategory: selectedVehicleCategory,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      destinationLat: destination.lat,
      destinationLng: destination.lng,
      pickupLabel: pickup.label,
      destinationLabel: destination.label,
      pickupAddress: pickup.address,
      destinationAddress: destination.address,
      ...details,
      paymentMethod,
      mpesaPhone: paymentMethod === 'MPESA' ? mpesaPhone : undefined,
      isScheduled,
      scheduledAt,
    });
    go(3);
  };

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <Link to="/" className="font-medium text-navy-800 hover:text-navy-900">NexaMove</Link>
          <button onClick={() => navigate('/')} className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-navy-600 hover:bg-navy-50 rounded transition">Back to homepage</button>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard title="Book a move" description="Tell us what you're moving and we'll find you the best option.">
          {/* Step indicators */}
          <div className="flex gap-2 rounded-md bg-navy-50 px-3 py-1.5 text-xs font-medium text-navy-800">
            <div className={step >= 1 ? 'flex-1 bg-navy-900 text-white' : 'flex-1 bg-navy-200 text-navy-500'}>{'Step 1: Services'}</div>
            <div className={step >= 2 ? 'flex-1 bg-navy-900 text-white' : 'flex-1 bg-navy-200 text-navy-500'}>{'Step 2: Quote'}</div>
            <div className={step >= 3 ? 'flex-1 bg-navy-900 text-white' : 'flex-1 bg-navy-200 text-navy-500'}>{'Step 3: Checkout'}</div>
          </div>

          {/* Step 1: Services */}
          {step === 1 && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {SERVICE_SHORTCUTS.map((s) => (
                <Link
                  key={s.code}
                  to={`/app/book?service=${s.code}`}
                  className="group card flex items-center gap-4 p-4 border rounded-2xl transition hover:border-navy-200 hover:shadow-pop"
                >
                  <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', s.tint)}><ServiceIcon type={s.code} className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-navy-950">{s.title}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">{s.blurb}</span>
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-navy-800" aria-hidden />
                </Link>
              ))}
            </div>
          )}

          {/* Step 2: Quote selection - shown after service selection or when arriving via service link */}
          {step === 2 && services && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {SERVICE_SHORTCUTS.map((s) => (
                  <Link
                    key={s.code}
                    to={`/app/book?service=${s.code}`}
                    className="group card flex items-center gap-4 p-4 border rounded-2xl transition hover:border-navy-200 hover:shadow-pop"
                  >
                    <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', s.tint)}><ServiceIcon type={s.code} className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-navy-950">{s.title}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">{s.blurb}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-navy-800" aria-hidden />
                  </Link>
                ))}
              </div>

              {selectedService && (
                <div className="mt-6 p-4 border border-navy-200 rounded-xl bg-navy-50/30">
                  <h2 className="text-[15px] font-semibold tracking-tight text-navy-950 mb-3">Your move details</h2>
                  <p className="text-[13px] text-slate-500">{SERVICE_DESCRIPTIONS[selectedService ?? 'CARGO']}</p>
                  <p className="mt-3 text-sm text-slate-500">Pickup & destination locations are required to generate quotes.</p>
                </div>
              )}
            </div>
          )}

          {/* Step 2: Quote form */}
          {step === 2 && selectedService && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Pickup location</label>
                  <LocationPicker
                    title="Pickup"
                    tone="navy"
                    value={{ lat: pickup.lat, lng: pickup.lng, label: pickup.label, address: pickup.address }}
                    onChange={handlePickupChange}
                  />
                </div>
                <div>
                  <label className="label">Destination location</label>
                  <LocationPicker
                    title="Destination"
                    tone="navy"
                    value={{ lat: destination.lat, lng: destination.lng, label: destination.label, address: destination.address }}
                    onChange={handleDestinationChange}
                  />
                </div>
              </div>

              <div>
                <label className="label">Service type</label>
                <div className="grid grid-cols-2 gap-2">
                  {Object.keys(SERVICE_LABELS).map((code) => (
                    <label key={code} className={`flex items-center gap-2 px-3 py-1.5 rounded border ${code === selectedService ? 'border-navy-600 text-navy-900' : 'border-navy-300 text-navy-600'}`} onClick={() => setSelectedService(code as any)}>
                      <span className="h-3.5 w-3.5 rounded bg-navy-50 text-navy-700 flex items-center justify-center">{code === selectedService ? <ServiceIcon type={code} className="h-3 w-3" /> : ''}</span>
                      <span className="font-medium text-navy-900">{SERVICE_LABELS[code]}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="label">Vehicle category</label>
                {selectedService && VEHICLE_CATEGORY_LABELS[selectedService as keyof typeof VEHICLE_CATEGORY_LABELS] && (
                  <div className="grid grid-cols-3 gap-2">
                    {Object.entries(VEHICLE_CATEGORY_LABELS).map(([code, label]) => {
                      const cat = code as any;
                      if (VEHICLE_CATEGORY_LABELS[cat as keyof typeof VEHICLE_CATEGORY_LABELS] === label) {
                        return (
                          <label key={code} className={`flex items-center gap-2 px-3 py-1.5 rounded border ${cat === selectedVehicleCategory ? 'border-navy-600 text-navy-900' : 'border-navy-300 text-navy-600'}`} onClick={() => setSelectedVehicleCategory(cat as any)}>
                            <span className="h-3.5 w-3.5 rounded bg-navy-50 text-navy-700 flex items-center justify-center">{cat === selectedVehicleCategory ? <ServiceIcon type={cat} className="h-3 w-3" /> : ''}</span>
                            <span className="font-medium text-navy-900">{label}</span>
                          </label>
                        );
                      }
                      return null;
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="label">Additional services</label>
                {selectedService && (
                  <div className="grid grid-cols-2 gap-2">
                    {['LOADING', 'UNLOADING', 'PACKING', 'FURNITURE_DISMANTLING', 'FURNITURE_ASSEMBLY', 'TEMPORARY_STORAGE', 'PACKAGING_MATERIALS', 'INSURANCE', 'RETURN_TRIP'].map((code) => (
                      <label key={code} className={`flex items-center gap-2 px-3 py-1.5 rounded border ${additionalServices.includes(code) ? 'border-navy-600 text-navy-900' : 'border-navy-300 text-navy-600'}`} onClick={() => setAdditionalServices((prev: string[]) => prev.includes(code) ? prev.filter((c: string) => c !== code) : [...prev, code])}>
                        <span className="h-3.5 w-3.5 rounded bg-navy-50 text-navy-700 flex items-center justify-center">{code === 'LOADING' ? <PackageIcon className="h-3 w-3" /> : ''}</span>
                        <span className="text-sm font-medium text-navy-800">{code.replace(/_/g, ' ')}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="label">Promo code (optional)</label>
                <input
                  type="text"
                  placeholder="Enter promo code"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.trim())}
                  className="input"
                />
                <p className="mt-2 text-xs text-slate-500">Enter a promo code to apply discounts.</p>
              </div>

              <div>
                <button onClick={fetchQuoteOptions} className={cn('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl', loading && 'disabled')}>
                  {loading ? 'Finding quotes…' : 'Get vehicle options'}
                </button>
              </div>

              {quoteReasons.length > 0 && (
                <ErrorBlock error={{ message: quoteReasons[0] }} />
              )}

              {quoteOptions.length > 0 && (
                <SectionCard title="Vehicle options" description="Choose a vehicle that can carry your load">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {quoteOptions.map((q) => (
                      <div key={q.vehicleCategory} className="p-4 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition">
                        <span className={cn('flex h-6 w-6 items-center justify-center rounded-xl', q.tint ?? 'bg-navy-50 text-navy-800')}>{q.icon ? <PackageIcon className="h-3 w-3" /> : ''}</span>
                        <div className="min-w-0">
                          <p className="font-medium text-navy-950">{q.name}</p>
                          <p className="text-sm text-slate-500">{q.description}</p>
                        </div>
                        <div className="mt-2 flex justify-between items-start">
                          <p className="text-[13px] font-semibold text-navy-800">KES {q.quote}</p>
                          <button onClick={() => selectQuote(q)} className="text-[11px] font-medium text-navy-600 hover:text-navy-800">Select</button>
                        </div>
                        <p className="text-xs text-slate-400">Max weight: {q.maxWeightKg} kg · Max volume: {q.maxVolumeM3} m³ · Max passengers: {q.maxPassengers}</p>
                      </div>
                    ))}
                  </div>
                </SectionCard>
              )}

              {quoteOptions.length === 0 && quoteReasons.length === 0 && (
                <EmptyState
                  icon={Truck}
                  title="No vehicles available"
                  description="The selected vehicle category cannot carry this load. Try a different vehicle or reduce the estimated weight."
                />
              )}
            </div>
          )}

          {/* Step 3: Checkout */}
          {step === 3 && selectedQuote && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Pickup</label>
                  <p className="mt-1.5 text-sm text-slate-500">{pickup.label}</p>
                  <p className="mt-0.5 text-xs text-slate-400">{pickup.address || 'Tap to change'}</p>
                </div>
                <div>
                  <label className="label">Destination</label>
                  <p className="mt-1.5 text-sm text-slate-500">{destination.label}</p>
                  <p className="mt-0.5 text-xs text-slate-400">{destination.address || 'Tap to change'}</p>
                </div>
              </div>

              <div>
                <label className="label">Vehicle</label>
                <p className="mt-1.5 font-medium text-navy-950">{selectedQuote.name}</p>
                <p className="mt-0.5 text-sm text-slate-500">{selectedQuote.description}</p>
              </div>

              <div>
                <label className="label">Quote</label>
                <p className="mt-1.5 font-medium text-navy-950">KES {formatKesCompact(Number(selectedQuote.quote))}</p>
                <p className="mt-0.5 text-sm text-slate-500">Base fare + distance + vehicle charge</p>
              </div>

              <form onSubmit={handleCheckout} className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Payment method</label>
                  <div className="grid grid-cols-2 gap-2">
                    <label key="cash" className={`flex items-center gap-2 px-3 py-1.5 rounded border ${paymentMethod === 'CASH' ? 'border-navy-600 text-navy-900' : 'border-navy-300 text-navy-600'}`} onClick={() => setPaymentMethod('CASH')}>
                      <span className="h-3.5 w-3.5 rounded bg-white flex items-center justify-center">Cash</span>
                      <span className="font-medium text-navy-800">Cash on delivery</span>
                    </label>
                    <label key="mpesa" className={`flex items-center gap-2 px-3 py-1.5 rounded border ${paymentMethod === 'MPESA' ? 'border-navy-600 text-navy-900' : 'border-navy-300 text-navy-600'}`} onClick={() => setPaymentMethod('MPESA')}>
                      <span className="h-3.5 w-3.5 rounded bg-white flex items-center justify-center">M-Pesa</span>
                      <span className="font-medium text-navy-800">Pay via M-Pesa</span>
                    </label>
                  </div>
                  {paymentMethod === 'MPESA' && (
                    <div className="mt-3">
                      <label className="label">M-Pesa phone</label>
                      <input
                        type="text"
                        placeholder="2547XXXXXXXX"
                        value={mpesaPhone}
                        onChange={(e) => setMpesaPhone(e.target.value.trim())}
                        maxLength="15"
                        className="input"
                      />
                      <p className="mt-1 text-xs text-slate-500">Kenyan phone number without the leading +.</p>
                    </div>
                  )}
                </div>

                <div>
                  <label className="label">Schedule booking</label>
                  <div className="grid grid-cols-2 gap-2">
                    <label key="now" className={`flex items-center gap-2 px-3 py-1.5 rounded border ${!isScheduled ? 'border-navy-600 text-navy-900' : 'border-navy-300 text-navy-600'}`} onClick={() => setIsScheduled(false)}>Now</label>
                    <label key="scheduled" className={`flex items-center gap-2 px-3 py-1.5 rounded border ${isScheduled ? 'border-navy-600 text-navy-900' : 'border-navy-300 text-navy-600'}`} onClick={() => setIsScheduled(true)}>Scheduled</label>
                  </div>
                  {isScheduled && (
                    <div className="mt-3">
                      <input
                        type="datetime-local"
                        value={scheduledAt ?? new Date(Date.now() + 30 * 60_000).toISOString().slice(0, 16)}
                        onChange={(e) => setScheduledAt(e.target.value)}
                        min={(new Date(Date.now() + 30 * 60_000).toISOString().slice(0, 16))}
                        max={(new Date(Date.now() + 30 * 24 * 60_000).toISOString().slice(0, 16))}
                        className="input"
                      />
                      <p className="mt-1 text-xs text-slate-500">At least 30 min from now, within 30 days.</p>
                    </div>
                  )}
                </div>
              </form>

              <div className="mt-6 p-4 border border-navy-200 rounded-xl bg-navy-50/30">
                <p className="font-medium text-navy-950">Quote summary</p>
                <p className="mt-1 text-sm text-slate-500">Base fare + distance charge + vehicle charge</p>
                {selectedQuote.additionalServices && selectedQuote.additionalServices.length > 0 && (
                  <p className="mt-1 text-xs text-slate-500">Additional services: {selectedQuote.additionalServices.map((s: string) => s.replace(/_/g, ' ')).join(', ')}</p>
                )}
              </div>

              <button type="submit" className={cn('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl font-medium text-navy-950 transition hover:bg-navy-800 disabled:opacity-50 disabled:pointer-events-none', loading && 'disabled')}>
                {loading ? 'Booking…' : paymentMethod === 'MPESA' ? 'Pay via M-Pesa' : 'Book with cash'}
              </button>
            </div>
          )}
        </SectionCard>
      </main>
    </div>
  );
}