import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Package, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime, BOOKING_STATUS, PAYMENT_STATUS,
  statusMeta, TONE_CLASSES, TONE_DOT, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS,
} from '@/components/ui';
import { apiGet, apiPost } from '@/lib/api';
import { useAuthStore, useCompanyStore } from '@/stores/auth';
import { cn } from '@/lib/cn';

export function CompanyVehicles() {
  const user = useAuthStore((s) => s.user)!;
  const { company } = useCompanyStore();
  const queryClient = useQueryClient();

  const { data: vehicles, isLoading } = useQuery({
    queryKey: ['companies', company?.id, 'vehicles'],
    queryFn: () => apiGet<any[]>(`/api/v1/companies/${company?.id}/vehicles`),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Package className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Company vehicles</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {isLoading ? (
            <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>
          ) : vehicles?.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No vehicles registered"
              description="Add vehicles to your company fleet. Vehicles must be approved by NexaMove."
              action={<Button variant="primary" size="sm" onClick={() => window.alert('Add vehicle form')}>Add vehicle</Button>}
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {vehicles.map((v: any) => (
                <div key={v.id} className="p-4 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition">
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    <span className={cn('flex h-6 w-6 items-center justify-center rounded-xl', TONE_CLASSES.navy)}>{v.categoryConfig?.icon ? <Package className="h-3 w-3" /> : ''}</span>
                    <span className="font-medium text-navy-900">{v.categoryConfig?.name ?? v.category}</span>
                  </div>
                  <p className="font-medium text-navy-900 truncate">{v.registrationNumber}</p>
                  <p className="text-xs text-slate-500">Make: {v.make} · Model: {v.model} · Year: {v.year}</p>
                  <p className="mt-1 text-xs text-slate-500">Max load: {Number(v.maxLoadKg ?? 0)} kg</p>
                  <Button variant="outline" size="xs" onClick={() => window.alert('View vehicle details')}>Details</Button>
                  {can('fleet.manage') && (
                    <Button variant="danger" size="xs" onClick={() => window.alert('Remove vehicle')}>Remove</Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard className="mt-6">
          <h2 className="text-[15px] font-semibold tracking-tight text-navy-950 mb-3">Add vehicle</h2>
          <p className="text-sm text-slate-500">Add a vehicle to your company fleet.</p>
          <Input label="Registration number" placeholder="KD 12345" />
          <Select label="Vehicle category" value="PICKUP">
            <option value="MOTORCYCLE">Motorcycle</option>
            <option value="TUK_TUK">Tuk Tuk</option>
            <option value="PICKUP">Pickup</option>
            <option value="SMALL_VAN">Small Van</option>
            <option value="PANEL_VAN">Panel Van</option>
            <option value="CANTER">Canter</option>
          </Select>
          <Button variant="primary" size="sm">Add vehicle</Button>
        </SectionCard>
      </main>
    </div>
  );
}