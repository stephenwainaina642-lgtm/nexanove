import { Textarea } from '@/components/ui/Field';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiPost, errorMessage } from '@/lib/api';
import { toast } from '@/stores/toast';
import { Building2 } from 'lucide-react';
import { SectionCard } from '@/components/portal/shared';
import { Input } from '@/components/ui/Field';
import { Button, buttonClasses } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

export function CompanyRegisterPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [form, setForm] = useState<Record<string, any>>({
    name: '',
    registrationNumber: '',
    email: '',
    phone: '',
    address: '',
    description: '',
  });

  const [saving, setSaving] = useState(false);
  const [, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);

    try {
      const resp = await apiPost<any>('/api/v1/companies/register', {
        name: form.name.trim(),
        registrationNumber: form.registrationNumber.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
        description: form.description.trim(),
      });
      toast.success('Company registered', resp?.message ?? 'Company registered successfully.');
      setSaving(false);
      setForm({ name: '', registrationNumber: '', email: '', phone: '', address: '', description: '' });
      // Invalidate companies mine and navigate to company overview
      void queryClient.invalidateQueries({ queryKey: ['companies', 'mine'] });
      setTimeout(() => navigate('/company'), 1500);
    } catch (err: any) {
      setError(errorMessage(err));
      toast.error('Company registration failed', errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Building2 className="h-4 w-4 text-navy-500" aria-hidden /> Company registration
          </div>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-slate-500">Company registration</p>
            <p className="mt-1 text-sm text-slate-500">Register your company to manage vehicles, drivers and bookings.</p>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Company name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. SafeMove Logistics"
                required
              />
              <Input
                label="Registration number"
                value={form.registrationNumber}
                onChange={(e) => setForm({ ...form, registrationNumber: e.target.value })}
                placeholder="e.g. CB/12345/2024"
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                type="email"
                placeholder="company@domain.com"
                required
              />
              <Input
                label="Phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="2547XXXXXXXX"
                maxLength={15}
                required
              />
            </div>

            <Textarea
              label="Address"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="e.g. Westlands, Nairobi"
              rows={2}
              required
            />

            <Textarea
              label="Description"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Brief description of your company's services"
              rows={2}
            />

            <div className="mt-6">
              <Button type="submit" disabled={saving} className={cn(buttonClasses('primary', 'md', 'w-full py-3 rounded-2xl font-medium text-navy-950 transition hover:bg-navy-800 disabled:opacity-50 disabled:pointer-events-none'))}>
                {saving ? 'Registering…' : 'Register company'}
              </Button>
              <Button variant="outline" type="button" onClick={() => window.history.back()}>Cancel</Button>
            </div>
          </form>
        </SectionCard>
      </main>
    </div>
  );
}