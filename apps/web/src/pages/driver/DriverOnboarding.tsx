import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, CheckCircle2, Clock, ShieldAlert, Package, ArrowRight, Button, Input,
  Select, Textarea, Checkbox, Skeleton, SectionCard, EmptyState, StatCard, MiniStat,
  formatKes, formatDateTime, formatNumber, BOOKING_STATUS, PAYMENT_STATUS,
  statusMeta, TONE_CLASSES, TONE_DOT, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS,
} from '@/components/ui';
import { apiPost } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/cn';
import { useAction } from '@/components/portal/shared';

export function DriverOnboarding() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();

  // Load onboarding form data
  const { data: dashboard, isLoading } = useQuery({
    queryKey: ['drivers', 'dashboard'],
    queryFn: () => apiGet<any>('/api/v1/drivers/dashboard'),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const profile = dashboard?.profile?.data?.profile;
  const requirements = dashboard?.profile?.data?.requirements || {};

  const [form, setForm] = useState<Record<string, unknown>>({
    nationalIdNumber: profile?.nationalIdNumber || '',
    licenseNumber: profile?.licenseNumber || '',
    licenseExpiry: profile?.licenseExpiry || '',
    payoutPhone: profile?.payoutPhone || '',
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Validate Kenyan phone
  const validatePhone = (phone: string) => {
    const cleaned = phone.replace(/[^\d]/g, '');
    if (!/^254[17]\d{8}$/.test(cleaned)) {
      return 'Phone must be in format 2547XXXXXXXX or 2541XXXXXXXX';
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);

    const phoneError = validatePhone(form.payoutPhone ?? '') || '';
    if (phoneError) {
      setError(phoneError);
      setSaving(false);
      return;
    }

    try {
      await apiPost('/api/v1/drivers/onboarding', {
        nationalIdNumber: form.nationalIdNumber.trim(),
        licenseNumber: form.licenseNumber.trim(),
        licenseExpiry: form.licenseExpiry,
        payoutPhone: form.payoutPhone?.trim(),
      });
      toast.success('Onboarding submitted', 'Your details have been submitted for review.');
      setSaving(false);
      setForm({ nationalIdNumber: '', licenseNumber: '', licenseExpiry: '', payoutPhone: '' });
      void queryClient.invalidateQueries({ queryKey: ['drivers', 'dashboard'] });
      setTimeout(() => navigate('/driver'), 1500);
    } catch (err: any) {
      setError(errorMessage(err));
      toast.error('Onboarding failed', errorMessage(err));
      setSaving(false);
    }
  };

  // Check if profile already exists and is approved
  const hasApprovedProfile = profile?.approvalStatus === 'APPROVED';

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ArrowLeft className="h-4 w-4 text-navy-500" aria-hidden /> Onboarding
            {hasApprovedProfile && (
              <span className="text-sm font-medium text-green-600">Profile approved! You can go online.</span>
            )}
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {hasApprovedProfile ? (
            <div>
              <p className="text-[13px] font-semibold text-green-700">Profile approved</p>
              <p className="mt-1 text-sm text-green-600">You can now go online and accept bookings.</p>
              <Button variant="primary" onClick={() => navigate('/driver')}>Go to dashboard</Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Driver onboarding</p>
              <p className="mt-1 text-sm text-slate-500">Complete your profile so we can verify your documents and put you online.</p>

              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="National ID number"
                  value={form.nationalIdNumber}
                  onChange={(e) => setForm({ ...form, nationalIdNumber: e.target.value })}
                  placeholder="e.g. National ID number"
                  maxLength={30}
                />
                <Input
                  label="License number"
                  value={form.licenseNumber}
                  onChange={(e) => setForm({ ...form, licenseNumber: e.target.value })}
                  placeholder="e.g. DL1234567"
                  maxLength={40}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="License expiry"
                  value={form.licenseExpiry}
                  onChange={(e) => setForm({ ...form, licenseExpiry: e.target.value })}
                  type="date"
                  min={new Date().toISOString().split('T')[0]}
                />
                <Input
                  label="Payout phone"
                  value={form.payoutPhone}
                  onChange={(e) => setForm({ ...form, payoutPhone: e.target.value })}
                  placeholder="2547XXXXXXXX"
                  maxLength={15}
                />
              </div>

              <div>
                <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Requirements checklist</p>
                <ul className="mt-2 space-y-1 text-sm text-slate-600">
                  <li>{requirements.offerTimeoutSeconds} second offer timeout</li>
                  <li>Minimum vehicle year: {requirements.minimumVehicleYear}</li>
                  <li>{requirements.requireInsuranceForPassenger ? 'Insurance required for passenger trips' : 'Insurance not required for cargo only'}</li>
                  <li>{requirements.requireInspectionForPassenger ? 'Inspection required for passenger trips' : 'Inspection not required for cargo only'}</li>
                  <li>Minimum driver rating: {requirements.minimumDriverRating}</li>
                </ul>
              </div>

              {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

              <div className="mt-6">
                <Button type="submit" disabled={saving} className={cn('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl font-medium text-navy-950 transition hover:bg-navy-800 disabled:opacity-50 disabled:pointer-events-none')}>
                  {saving ? 'Submitting…' : 'Submit onboarding'}
                </Button>
                <Button variant="outline" type="button" onClick={() => window.history.back()}>Cancel</Button>
              </div>
            </form>
          )}
        </SectionCard>
      </main>
    </div>
  );
}