import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

interface CompanyState {
  selectedCompanyId: string | null;
  setSelectedCompanyId: (id: string | null) => void;
}

export const useCompanyStore = create<CompanyState>()(
  persist(
    (set) => ({
      selectedCompanyId: null,
      setSelectedCompanyId: (id) => set({ selectedCompanyId: id }),
    }),
    { name: 'nexamove-company' },
  ),
);

export interface MyCompany {
  id: string;
  name: string;
  slug: string;
  status: string;
  logoUrl?: string | null;
  registrationNumber?: string;
  membership: { role: string; title?: string | null; permissions: string[] };
  effectivePermissions: string[];
}

export function useCompanyContext() {
  const selectedCompanyId = useCompanyStore((s) => s.selectedCompanyId);
  const setSelectedCompanyId = useCompanyStore((s) => s.setSelectedCompanyId);
  const query = useQuery({
    queryKey: ['companies', 'mine'],
    queryFn: () => apiGet<MyCompany[]>('/api/v1/companies/mine'),
    staleTime: 30_000,
  });
  const companies = query.data ?? [];
  const active = companies.find((c) => c.id === selectedCompanyId) ?? companies[0] ?? null;
  const companyId = active?.id ?? null;
  const can = (permission: string): boolean => {
    const list = active?.effectivePermissions ?? active?.membership?.permissions ?? [];
    return list.includes(permission);
  };
  return {
    companies,
    company: active,
    companyId,
    can,
    setSelectedCompanyId,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
