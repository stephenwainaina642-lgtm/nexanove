import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime, BOOKING_STATUS, PAYMENT_STATUS,
  statusMeta, TONE_CLASSES, TONE_DOT, SERVICE_LABELS, VEHICLE_CATEGORY_LABELS,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useCompanyStore } from '@/stores/company';
import { cn } from '@/lib/cn';

export function CompanyOverview() {
  const user = useAuthStore((s) => s.user)!;
  const { company, companies, can } = useCompanyStore();
  const queryClient = useQueryClient();

  const myCompany = companies.find((c) => c.id === company?.id) || companies[0] || null;

  if (!myCompany) return (
    <SectionCard>
      <EmptyState
        icon={Building2}
        title="No company selected"
        description="Register a company or select one from your companies to view overview."
        action={<Button variant="primary" size="sm" onClick={() => navigate('/company/register')}>Register company</Button>}
      />
    </SectionCard>
  );

  const companyId = myCompany.id;

  // Load company data
  const { data: overview, isLoading } = useQuery({
    queryKey: ['companies', companyId],
    queryFn: () => apiGet<any>(`/api/v1/companies/${companyId}`),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const companyData = overview?.data || myCompany;

  const drivers = companyData?.membership?.effectivePermissions?.includes('drivers.manage') ? [] : [];
  const stats = companyData?.stats || {
    drivers: 0,
    vehicles: 0,
    activeBookings: 0,
    completedBookings: 0,
    totalBookings: 0,
    availableEarnings: 0,
    pendingPayout: 0,
    paidOut: 0,
  };
  const revenueTrend = companyData?.revenueTrend || [];
  const topDrivers = companyData?.topDrivers || [];

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <LayoutDashboard className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Company overview</span>
          </div>
          <Link to="/company" className="text-[12px] font-medium text-navy-600 hover:text-navy-900">Back to companies</Link>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
            {/* Company stats */}
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Active drivers</p>
              <StatCard value={formatNumber(stats.drivers)} hint={stats.drivers === 1 ? '1 driver' : `${stats.drivers} drivers`} icon={Users} tone="navy" />
              <p className="mt-2 text-xs text-slate-500">Manage drivers and their profiles</p>
            </div>
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Vehicles</p>
              <StatCard value={formatNumber(stats.vehicles)} hint={stats.vehicles === 1 ? '1 vehicle' : `${stats.vehicles} vehicles`} icon={Package} tone="navy" />
              <p className="mt-2 text-xs text-slate-500">Manage fleet and assignments</p>
            </div>
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Active bookings</p>
              <StatCard value={formatNumber(stats.activeBookings)} hint={stats.activeBookings === 1 ? '1 active' : `${stats.activeBookings} active`} icon={Truck} tone="navy" />
              <p className="mt-2 text-xs text-slate-500">Currently on trips</p>
            </div>
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Completed</p>
              <StatCard value={formatNumber(stats.completedBookings)} hint={stats.completedBookings === 1 ? '1 completed' : `${stats.completedBookings} completed`} icon={CheckCircle2} tone="green" />
              <p className="mt-2 text-xs text-slate-500">Delivered trips</p>
            </div>
          </div>

          {/* Revenue trend */}
          {revenueTrend.length > 0 && (
            <SectionCard title="Revenue trend (14 days)" className="mt-6">
              <TrendChart
                data={revenueTrend}
                series={[{ key: 'revenue', label: 'Revenue', color: '#0B1F3A' }]}
                height={200}
              />
              <p className="mt-2 text-xs text-slate-500">Daily revenue over last 14 days</p>
            </SectionCard>
          )}

          {/* Top drivers */}
          {topDrivers.length > 0 && (
            <SectionCard title="Top drivers" className="mt-6">
              <ul className="mt-2 space-y-2 text-sm text-slate-600">
                {topDrivers.slice(0, 5).map((d: any, i: number) => (
                  <li key={i}>
                    <span className="font-medium text-navy-900">{d.name ?? `Driver ${i + 1}`}</span>: KES {formatKes(d.earnings ?? 0)} ({d.trips ?? 0} trips)
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}

          {/* Recent bookings */}
          {/* Would load from API */}
        </SectionCard>
      </main>
    </div>
  );
}