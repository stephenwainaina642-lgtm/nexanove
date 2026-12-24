import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Building2, ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
  formatKes, formatNumber, formatDateTime,
} from '@/components/ui';
import { apiGet, apiPatch } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useCompanyStore } from '@/stores/company';
import { cn } from '@/lib/cn';

export function CompanyProfile() {
  const user = useAuthStore((s) => s.user)!;
  const { company } = useCompanyStore();
  const queryClient = useQueryClient();

  const { data: profile, isLoading } = useQuery({
    queryKey: ['companies', company?.id || 'mine'],
    queryFn: () => apiGet<any>(`/api/v1/companies/${company?.id || 'mine'}`),
    staleTime: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[300px]" /></SectionCard>;

  const companyData = profile?.data || {};

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Building2 className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Company profile</span>
          </div>
          <Link to="/company" className="text-[12px] font-medium text-navy-600 hover:text-navy-900">Back to companies</Link>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard label="Company name" value={companyData.name || '—'} icon={Building2} tone="navy" />
            <StatCard label="Registration number" value={companyData.registrationNumber || '—'} icon={Package} tone="navy" />
            <StatCard label="Membership" value={companyData.membership?.role || '—'} icon={Users} tone={companyData.membership?.role === 'COMPANY_OWNER' ? 'green' : 'navy'} />
            <StatCard label="Status" value={companyData.status || '—'} icon={CheckCircle2} tone={companyData.status === 'ACTIVE' ? 'green' : 'red'} />
          </div>

          {/* Company details */}
          <div className="mt-6">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Company details</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-sm text-slate-500">Email</p>
                <p className="mt-1 font-medium text-navy-900">{companyData.email || '—'}</p>
              </div>
              <div>
                <p className="text-sm text-slate-500">Phone</p>
                <p className="mt-1 font-medium text-navy-900">{companyData.phone ? maskPhone(companyData.phone) : '—'}</p>
              </div>
              <div>
                <p className="text-sm text-slate-500">Address</p>
                <p className="mt-1 font-medium text-navy-900">{companyData.address || '—'}</p>
              </div>
              <div>
                <p className="text-sm text-slate-500">Description</p>
                <p className="mt-1 font-medium text-navy-900">{companyData.description || '—'}</p>
              </div>
            </div>
          </div>

          {/* Edit company form */}
          {/* Would show edit form when user clicks edit button */}
          <div className="mt-6">
            <Button variant="outline" size="sm" onClick={() => window.alert('Edit company form opens')}>Edit company profile</Button>
          </div>
        </SectionCard>
      </main>
    </div>
  );
}