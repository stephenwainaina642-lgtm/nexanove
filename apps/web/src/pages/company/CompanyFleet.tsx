import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  MapIcon, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime, BOOKING_STATUS, PAYMENT_STATUS,
  statusMeta, TONE_CLASSES, TONE_DOT, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useCompanyStore } from '@/stores/company';
import { cn } from '@/lib/cn';

export function CompanyFleet() {
  const user = useAuthStore((s) => s.user)!;
  const { company } = useCompanyStore();
  const queryClient = useQueryClient();

  const { data: fleet, isLoading } = useQuery({
    queryKey: ['companies', company?.id, 'live'],
    queryFn: () => apiGet<any>(`/api/v1/companies/${company?.id}/live`),
    staleTime: 15_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const drivers = fleet?.data?.drivers || [];
  const activeBooking = fleet?.data?.activeBooking;

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <MapIcon className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Live fleet</span>
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          {activeBooking && (
            <div className="p-4 border border-navy-200 rounded-xl bg-navy-50/50 mb-4">
              <p className="font-medium text-navy-900">Active booking</p>
              <Link to={`/company/bookings/${activeBooking.id}`} className="font-medium text-navy-800 hover:text-navy-900">
                {activeBooking.reference}
              </Link>
              <p className="mt-1 text-sm text-slate-500">{SERVICE_LABELS[activeBooking.serviceType] ?? activeBooking.serviceType}</p>
              <p className="mt-1 text-sm text-slate-500">{activeBooking.customerName}</p>
            </div>
          )}

          {isLoading ? (
            <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>
          ) : (!fleet?.data || fleet.data.length === 0) ? (
            <EmptyState
              icon={Package}
              title="No vehicles in fleet"
              description="Vehicles will appear here once assigned to your company."
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {fleet.data.map((v: any) => (
                <div key={v.id} className="p-4 border rounded-xl border-navy-100 bg-navy-50 hover:border-navy-200 transition">
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    <span className={cn('flex h-6 w-6 items-center justify-center rounded-xl', TONE_CLASSES.navy)}>{v.categoryConfig?.icon ? <Package className="h-3 w-3" /> : ''}</span>
                    <span className="font-medium text-navy-900">{v.categoryConfig?.name ?? v.category}</span>
                  </div>
                  <p className="font-medium text-navy-900 truncate">{v.registrationNumber}</p>
                  <p className="text-xs text-slate-500">Make: {v.make} · Model: {v.model} · Year: {v.year}</p>
                  <p className="mt-1 text-xs text-slate-500">Status: {v.isOnline ? 'Online' : 'Offline'}</p>
                  {v.isOnline && (
                    <p className="mt-1 text-xs text-slate-500">Last heartbeat: {formatDateTime(v.lastHeartbeatAt)}</p>
                  )}
                  <Button variant="outline" size="xs" onClick={() => window.alert('View vehicle details')}>Details</Button>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        {!activeBooking && (
          <SectionCard className="mt-6">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">No active bookings</p>
            <p className="mt-1 text-sm text-slate-500">All vehicles are available or offline. A booking will appear here when a driver is assigned.</p>
          </SectionCard>
        )}
      </main>
    </div>
  );
}