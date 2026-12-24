import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Users, Package, Truck, Calendar, ShieldAlert, ArrowRight, Button, Input, Select,
  Textarea, Checkbox, Switch, Avatar, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatDateTime, formatNumber, maskPhone, normalizeKenyanPhone, isValidKenyanPhone,
} from '@/components/ui';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/cn';
import { BOOKING_STATUS, PAYMENT_STATUS, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';

export function CustomerProfile() {
  const user = useAuthStore((s) => s.user)!;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Load addresses
  const { data: addresses, isLoading: addrsLoading } = useQuery({
    queryKey: ['addresses', user.id],
    queryFn: () => apiGet<any[]>('/api/v1/addresses', { limit: 50 }),
    staleTime: 60_000,
  });

  if (addrsLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, unknown>>({
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    email: user.email || '',
    emergencyContactName: user.emergencyContactName || '',
    emergencyContactPhone: user.emergencyContactPhone || '',
  });

  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);

  // Load profile
  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiGet<any>('/api/v1/auth/me'),
    staleTime: 30_000,
  });

  if (meQuery.isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const profile = meQuery.data?.user || user;

  // Address CRUD handlers
  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    const { line1, line2, area, city, county, lat, lng, instructions, isDefault } = form;
    if (!line1?.trim()) return;
    await apiPost('/api/v1/addresses', {
      line1: line1.trim(),
      line2: line2?.trim() || undefined,
      area: area?.trim() || undefined,
      city: city?.trim() || 'Nairobi',
      county: county?.trim() || undefined,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
      instructions: instructions?.trim() || undefined,
      isDefault,
    });
    setForm({ firstName: form.firstName, lastName: form.lastName, email: form.email, emergencyContactName: form.emergencyContactName, emergencyContactPhone: form.emergencyContactPhone });
    void queryClient.invalidateQueries({ queryKey: ['addresses', user.id] });
  };

  const handleDeleteAddress = async (id: string) => {
    await apiDelete(`/api/v1/addresses/${id}`);
    void queryClient.invalidateQueries({ queryKey: ['addresses', user.id] });
  };

  const handleSetDefault = async (id: string) => {
    await apiPatch(`/api/v1/addresses/${id}`, { isDefault: true });
    void queryClient.invalidateQueries({ queryKey: ['addresses', user.id] });
  };

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <Link to="/app" className="font-medium text-navy-800 hover:text-navy-900">NexaMove</Link>
          <Button variant="outline" size="sm" onClick={() => navigate('/app')}>
            Back
          </Button>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {/* Profile summary */}
          <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard label="Name" value={`${profile.firstName} ${profile.lastName}`} icon={Users} tone="navy" />
            {profile.email && (
              <StatCard label="Email" value={profile.email} icon={Package} tone="blue" />
            )}
            {profile.phone && (
              <StatCard label="Phone" value={maskPhone(profile.phone)} icon={Package} tone="navy" />
            )}
            <StatCard label="Member since" value={formatDateTime(profile.createdAt ?? new Date())} icon={Calendar} tone="amber" />
          </div>

          {/* Edit profile form */}
          {editing ? (
            <form onSubmit={async (e: React.FormEvent) => {
              e.preventDefault();
              const { firstName, lastName, email, emergencyContactName, emergencyContactPhone } = form;
              await apiPatch('/api/v1/auth/me', { firstName, lastName, email, emergencyContactName, emergencyContactPhone });
              setEditing(false);
              void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
              toast.success('Profile updated', 'Your profile has been saved.');
            }}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="First name" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
                <Input label="Last name" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
                <Input label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                <Input label="Emergency contact name" value={form.emergencyContactName} onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })} />
                <Input label="Emergency contact phone" value={form.emergencyContactPhone} onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })} />
              </div>
              <div className="mt-6">
                <Button type="submit" className={cn('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl font-medium text-navy-950 transition hover:bg-navy-800 disabled:opacity-50 disabled:pointer-events-none')}>Save changes</Button>
                <Button variant="outline" type="button" onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">First name</p>
                  <p className="mt-1 font-medium text-navy-950">{profile.firstName || '—'}</p>
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Last name</p>
                  <p className="mt-1 font-medium text-navy-950">{profile.lastName || '—'}</p>
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Email</p>
                  <p className="mt-1 font-medium text-navy-950">{profile.email || '—'}</p>
                </div>
                <div>
                  <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Emergency contact</p>
                  <p className="mt-1 font-medium text-navy-950">{profile.emergencyContactName || '—'}, {maskPhone(profile.emergencyContactPhone || '—')}</p>
                </div>
              </div>

              <button onClick={() => setEditing(true)} className={cn('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl font-medium text-navy-700 hover:text-navy-900 transition')} >
                Edit profile
              </button>
            </div>
          )}

          {/* Addresses section */}
          {editing ? null : (
            <div className="mt-8">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Saved addresses</p>
              {addrsLoading ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {[0, 1].map((i) => (
                    <Skeleton key={i} className="h-[60px]" />
                  ))}
                </div>
              ) : addresses.data?.length === 0 ? (
                <EmptyState
                  icon={Package}
                  title="No saved addresses"
                  description="Add your home, work or other frequent locations to speed up booking."
                  action={<Button variant="outline" size="sm" onClick={() => setSelectedAddressId('new')}>Add address</Button>}
                />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {addresses.data?.map((a: any) => (
                    <div key={a.id} className="p-3 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition">
                      <p className="font-medium text-navy-900 truncate">{a.line1 || 'Untitled'}</p>
                      <p className="text-xs text-slate-500 line-clamp-1">{[a.area, a.city, a.county].filter(Boolean).join(', ') || '—'}</p>
                      <p className="mt-1 text-xs text-slate-400">{a.isDefault ? '(Default)' : ''}</p>
                      <Button variant="ghost" size="xs" onClick={() => setSelectedAddressId(a.id)}>Manage</Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Support */}
          <div className="mt-8">
            <SectionCard title="Need help?" description="Our support team is here for every step of your move.">
              <ul className="space-y-3 text-[13px] leading-relaxed text-slate-600">
                <li className="flex gap-2.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden /> Track your driver live from the booking page once a trip starts.
                </li>
                <li className="flex gap-2.5">
                  <ReceiptText className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden /> Pay by M-Pesa or cash on delivery — every payment is recorded on the booking.
                </li>
                <li className="flex gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden /> Share your delivery code only when your items arrive as expected.
                </li>
              </ul>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link to="/app/support" className={cn('inline-flex select-none items-center justify-center whitespace-nowrap text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl', 'text-navy-600 hover:text-navy-900')}>Visit help centre</Link>
                <Link to="/app/bookings" className={cn('inline-flex select-none items-center justify-center whitespace-nowrap text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', 'py-3 rounded-2xl', 'text-navy-500 hover:text-navy-900')}>Open bookings</Link>
              </div>
            </SectionCard>
          </div>
        </SectionCard>
      </main>
    </div>
  );
}