import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Package, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime, BOOKING_STATUS, PAYMENT_STATUS,
  statusMeta, TONE_CLASSES, TONE_DOT, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS,
} from '@/components/ui';
import { apiGet, apiPost } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/cn';

export function DriverVehicles() {
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();

  const { data: vehicles, isLoading } = useQuery({
    queryKey: ['drivers', 'vehicles', user.id],
    queryFn: () => apiGet<any[]>( '/api/v1/drivers/vehicles'),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  if (!vehicles || vehicles.length === 0) {
    return (
      <SectionCard>
        <EmptyState
          icon={Package}
          title="No vehicles registered"
          description="Add a vehicle to start receiving bookings. You need at least one approved and available vehicle to go online."
          action={<Button variant="primary" size="sm" onClick={() => window.alert('Add vehicle')}>Add vehicle</Button>}
        />
      </SectionCard>
    );
  }

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Package className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">My vehicles</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {vehicles.map((v: any) => (
              <div key={v.id} className="p-4 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition">
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <span className={cn('flex h-6 w-6 items-center justify-center rounded-xl', TONE_CLASSES.navy)}>{v.categoryConfig?.icon ? <Package className="h-3 w-3" /> : ''}</span>
                  <span className="font-medium text-navy-900">{v.categoryConfig?.name ?? v.category}</span>
                </div>
                <p className="font-medium text-navy-900 truncate">{v.registrationNumber}</p>
                <p className="text-xs text-slate-500">Make: {v.make} · Model: {v.model} · Year: {v.year}</p>
                <p className="mt-1 text-xs text-slate-500">Max load: {Number(v.maxLoadKg ?? 0)} kg · Passengers: {Number(v.passengerCapacity ?? 0)}</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="outline" size="xs" onClick={() => window.alert('Edit vehicle')}>Edit</Button>
                  <Button variant="danger" size="xs" onClick={() => window.alert('Remove vehicle')}>Remove</Button>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </main>
    </div>
  );
}