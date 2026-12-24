import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  ShieldAlert, Users, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime,
} from '@/components/ui';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useCompanyStore } from '@/stores/company';
import { cn } from '@/lib/cn';

export function CompanyStaff() {
  const user = useAuthStore((s) => s.user)!;
  const { company } = useCompanyStore();
  const queryClient = useQueryClient();

  const { data: staff, isLoading } = useQuery({
    queryKey: ['companies', company?.id, 'staff'],
    queryFn: () => apiGet<any[]>(`/api/v1/companies/${company?.id}/staff`),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const canManage = useAuthStore.getState().tokens ? useAuthStore.getState().tokens?.accessToken ? true : false : false;

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ShieldAlert className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Staff &amp; permissions</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {isLoading ? (
            <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>
          ) : staff?.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="No staff members"
              description="Add staff members to manage company operations. Assign roles and permissions."
              action={<Button variant="primary" size="sm" onClick={() => window.alert('Add staff form')}>Add staff</Button>}
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {staff.map((s: any) => (
                <div key={s.id} className="p-4 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition">
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    <span className={cn('flex h-6 w-6 items-center justify-center rounded-xl', TONE_CLASSES.navy)}>{s.role}</span>
                    <span className="font-medium text-navy-900">{s.user?.firstName} {s.user?.lastName}</span>
                  </div>
                  <p className="text-xs text-slate-500">{s.title || '—'}</p>
                  <p className="mt-1 text-xs text-slate-500">{s.status}</p>
                  <Button variant="outline" size="xs" onClick={() => window.alert('View staff details')}>Details</Button>
                  {canManage && (
                    <Button variant="danger" size="xs" onClick={() => window.alert('Remove staff')}>Remove</Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard className="mt-6">
          <h2 className="text-[15px] font-semibold tracking-tight text-navy-950 mb-3">Add staff member</h2>
          <p className="text-sm text-slate-500">Add a staff member to manage company operations.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Phone" placeholder="2547XXXXXXXX" maxLength={15} />
            <Select label="Role" value="FLEET_MANAGER">
              <option value="COMPANY_OWNER">Company owner</option>
              <option value="FLEET_MANAGER">Fleet manager</option>
              <option value="DISPATCHER">Dispatcher</option>
              <option value="ACCOUNTANT">Accountant</option>
            </Select>
            <Input label="Title" placeholder="e.g. Senior Dispatcher" />
          </div>
          <Button variant="primary" size="sm">Add staff member</Button>
        </SectionCard>
      </main>
    </div>
  );
}