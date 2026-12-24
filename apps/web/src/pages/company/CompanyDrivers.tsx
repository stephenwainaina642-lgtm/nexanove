import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Users, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime, BOOKING_STATUS, PAYMENT_STATUS,
  statusMeta, TONE_CLASSES, TONE_DOT,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useCompanyStore } from '@/stores/company';
import { cn } from '@/lib/cn';

export function CompanyDrivers() {
  const user = useAuthStore((s) => s.user)!;
  const { company } = useCompanyStore();
  const queryClient = useQueryClient();

  const { data: drivers, isLoading } = useQuery({
    queryKey: ['companies', company?.id, 'drivers'],
    queryFn: () => apiGet<any[]>(`/api/v1/companies/${company?.id}/drivers`),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Users className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Company drivers</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {isLoading ? (
            <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>
          ) : drivers?.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No drivers registered"
              description="Add drivers to your company fleet. Drivers must be approved by NexaMove."
              action={<Button variant="primary" size="sm" onClick={() => window.alert('Add driver form')}>Add driver</Button>}
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {drivers.map((d: any) => (
                <div key={d.id} className="p-4 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition">
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    <span className={cn('flex h-6 w-6 items-center justify-center rounded-xl', TONE_CLASSES.navy)}>{d.user?.avatarUrl ? <Avatar firstName={d.user?.firstName} lastName={d.user?.lastName} size="sm" /> : ''}</span>
                    <span className="font-medium text-navy-900">{d.user?.firstName} {d.user?.lastName}</span>
                  </div>
                  <p className="font-medium text-navy-900 truncate">{d.user?.phone || '—'}</p>
                  <p className="text-xs text-slate-500">Availability: {d.availability?.isOnline ? 'Online' : 'Offline'}</p>
                  <p className="mt-1 text-xs text-slate-500">Active bookings: {d.activeBookings ?? 0}</p>
                  <div className="mt-3 flex gap-2">
                    <Button variant="outline" size="xs" onClick={() => window.alert('View driver details')}>Details</Button>
                    {can('drivers.manage') && (
                      <Button variant="danger" size="xs" onClick={() => window.alert('Remove driver')}>Remove</Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard className="mt-6">
          <h2 className="text-[15px] font-semibold tracking-tight text-navy-950 mb-3">Add driver</h2>
          <p className="text-sm text-slate-500">Enter a phone number to find and add an existing driver.</p>
          <Input label="Driver phone" placeholder="2547XXXXXXXX" maxLength={15} />
          <Button variant="primary" size="sm">Add driver</Button>
        </SectionCard>
      </main>
    </div>
  );
}