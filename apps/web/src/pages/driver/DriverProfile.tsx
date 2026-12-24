import { useState, useEffect, useParams } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  UserCheck, ArrowRight, Button, Input, Select, Textarea, Checkbox, Switch, Avatar,
  EmptyState, Skeleton, SectionCard, StatCard, MiniStat, formatKes, formatDateTime,
  formatNumber, maskPhone, normalizeKenyanPhone, isValidKenyanPhone, BOOKING_STATUS,
  PAYMENT_STATUS, PAYOUT_STATUS, TICKET_STATUS, statusMeta, TONE_CLASSES, TONE_DOT,
  SERVICE_LABELS, VEHICLE_CATEGORY_LABELS,
} from '@/components/ui';
import { apiGet, apiPatch } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/cn';

export function DriverProfile() {
  const { id } = useParams<{ id: string }>();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();

  // Load driver profile
  const { data: profile, isLoading } = useQuery({
    queryKey: ['drivers', 'me'],
    queryFn: () => apiGet<any>('/api/v1/drivers/me'),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;
  if (!profile?.data?.profile) return <SectionCard><EmptyState icon={UserCheck} title="Profile not found" /></SectionCard>;

  const driverProfile = profile.data.profile;
  const requirements = profile.data.requirements || {};
  const availability = driverProfile?.availability || {};

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, unknown>>({
    nationalIdNumber: driverProfile?.nationalIdNumber || '',
    licenseNumber: driverProfile?.licenseNumber || '',
    licenseExpiry: driverProfile?.licenseExpiry || '',
    payoutMethod: driverProfile?.payoutMethod || '',
    payoutPhone: driverProfile?.payoutPhone || '',
    payoutBankDetails: driverProfile?.payoutBankDetails || {},
  });

  // Load offers
  const { data: offers, isLoading: offersLoading } = useQuery({
    queryKey: ['drivers', 'offers', user.id],
    queryFn: () => apiGet<any[]>('/api/v1/drivers/offers', { limit: 10 }),
    staleTime: 30_000,
  });

  if (offersLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <Link to="/driver" className="font-medium text-navy-800 hover:text-navy-900">NexaMove</Link>
          <ArrowRight className="h-3 w-3 mx-1 text-navy-400" aria-hidden />
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {/* Profile overview */}
          <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard label="Approval status" value={driverProfile?.approvalStatus ?? 'PENDING'} hint={driverProfile?.approvalStatus === 'APPROVED' ? 'Ready to go online' : 'Complete onboarding'} icon={ShieldAlert} tone={driverProfile?.approvalStatus === 'APPROVED' ? 'green' : 'amber'} />
            <StatCard label="Rating" value={`${(driverProfile?.ratingAvg ?? 0).toFixed(1)}/5`} hint={`${driverProfile?.ratingCount ?? 0} ratings`} icon={CheckCircle2} tone="green" />
            <StatCard label="License expiry" value={driverProfile?.licenseExpiry ? formatDate(driverProfile.licenseExpiry) : '—'} icon={Calendar} tone="amber" />
            <StatCard label="Completed trips" value={formatNumber(driverProfile?.completedTrips ?? 0)} icon={Package} tone="navy" />
          </div>

          {/* Edit profile form */}
          {editing ? (
            <form onSubmit={async (e: React.FormEvent) => {
              e.preventDefault();
              const { nationalIdNumber, licenseNumber, licenseExpiry, payoutMethod, payoutPhone, payoutBankDetails } = form;
              await apiPatch('/api/v1/drivers/me', { nationalIdNumber, licenseNumber, licenseExpiry, payoutMethod, payoutPhone, payoutBankDetails });
              setEditing(false);
              void queryClient.invalidateQueries({ queryKey: ['drivers', 'me'] });
              toast.success('Profile updated', 'Your driver profile has been saved.');
            }}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="National ID number" value={form.nationalIdNumber} onChange={(e) => setForm({ ...form, nationalIdNumber: e.target.value })} />
                <Input label="License number" value={form.licenseNumber} onChange={(e) => setForm({ ...form, licenseNumber: e.target.value })} />
                <Input label="License expiry" value={form.licenseExpiry} onChange={(e) => setForm({ ...form, licenseExpiry: e.target.value })} />
                <Select label="Payout method" value={form.payoutMethod} onChange={(e) => setForm({ ...form, payoutMethod: e.target.value })} options={[{ value: 'MPESA', label: 'M-Pesa' }, { value: 'BANK', label: 'Bank transfer' }]} />
                <Input label="Payout phone" value={form.payoutPhone} onChange={(e) => setForm({ ...form, payoutPhone: e.target.value })} placeholder="2547XXXXXXXX" />
                <Textarea label="Payout bank details" value={JSON.stringify(form.payoutBankDetails)} onChange={(e) => setForm({ ...form, payoutBankDetails: JSON.parse(e.target.value) })} rows={2} placeholder="Account name, number, bank..." />
              </div>
              <div className="mt-6">
                <Button type="submit" className={cn('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl font-medium text-navy-950 transition hover:bg-navy-800 disabled:opacity-50 disabled:pointer-events-none')}>Save changes</Button>
                <Button variant="outline" type="button" onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">National ID number</p>
              <p className="mt-1 font-medium text-navy-950">{driverProfile?.nationalIdNumber || '—'}</p>
              <p className="text-xs text-slate-500">Required for verification</p>

              <p className="mt-4 text-[13px] font-semibold uppercase tracking-wider text-slate-500">License number</p>
              <p className="mt-1 font-medium text-navy-950">{driverProfile?.licenseNumber || '—'}</p>
              <p className="text-xs text-slate-500">Required for verification</p>

              <p className="mt-4 text-[13px] font-semibold uppercase tracking-wider text-slate-500">License expiry</p>
              <p className="mt-1 font-medium text-navy-950">{driverProfile?.licenseExpiry ? new Date(driverProfile.licenseExpiry).toLocaleDateString('en-KE') : '—'}</p>
              <p className="text-xs text-slate-500">Must be a future date</p>

              <p className="mt-4 text-[13px] font-semibold uppercase tracking-wider text-slate-500">Payout method</p>
              <p className="mt-1 font-medium text-navy-950">{driverProfile?.payoutMethod || '—'}</p>
              <p className="text-xs text-slate-500">MPESA or Bank transfer</p>

              <p className="mt-4 text-[13px] font-semibold uppercase tracking-wider text-slate-500">Payout phone</p>
              <p className="mt-1 font-medium text-navy-950">{maskPhone(driverProfile?.payoutPhone) || '—'}</p>
              <p className="text-xs text-slate-500">Kenyan phone number (used for M-Pesa payments)</p>

              <div className="mt-6">
                <Button onClick={() => setEditing(true)} className={cn('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl font-medium text-navy-700 hover:text-navy-900 transition')} >Edit profile</Button>
                <Button variant="danger" size="sm" onClick={() => window.alert('Reset profile?')}>Reset profile</Button>
              </div>
            </div>
          )}

          {/* Requirements */}
          {requirements.offerTimeoutSeconds && (
            <div className="mt-6 pt-4 border-t border-navy-50">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Requirements</p>
              <ul className="mt-2 space-y-2 text-sm text-slate-600">
                <li>{requirements.offerTimeoutSeconds} second offer timeout</li>
                <li>Minimum vehicle year: {requirements.minimumVehicleYear}</li>
                {requirements.requireInsuranceForPassenger && <li>Insurance required for passenger trips</li>}
                {requirements.requireInspectionForPassenger && <li>Inspection required for passenger trips</li>}
                <li>Minimum driver rating: {requirements.minimumDriverRating}</li>
              </ul>
            </div>
          )}
        </SectionCard>

        {/* Pending offers */}
        {(!editing && offers?.length > 0) && (
          <SectionCard className="mt-6">
            <h2 className="text-[15px] font-semibold tracking-tight text-navy-950 mb-3">Pending offers</h2>
            <p className="text-sm text-slate-500">You have {offers.length} pending offer(s).</p>
            <ul className="mt-2 space-y-1 text-sm text-slate-600">
              {offers.slice(0, 5).map((o: any, i: number) => (
                <li key={i}>
                  <strong>{o.booking?.reference}</strong>: {SERVICE_LABELS[o.booking?.serviceType] ?? o.booking?.serviceType} · KES {formatKes(o.quote ?? 0)}
                </li>
              ))}
            </ul>
            <Button variant="outline" size="sm" onClick={() => window.alert('View all offers')}>View all offers</Button>
          </SectionCard>
        )}
      </main>
    </div>
  );
}