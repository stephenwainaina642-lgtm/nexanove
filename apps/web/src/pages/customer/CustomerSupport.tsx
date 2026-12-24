import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  LifeBuoy, Headphones, ShieldAlert, CheckCircle2, Clock, MapPin, Package, Receipt,
  ArrowRight, Button, EmptyState, Skeleton, SectionCard, StatCard, MiniStat,
} from '@/components/ui';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { formatKes, formatDateTime, formatNumber } from '@/lib/format';
import { BOOKING_STATUS, PAYMENT_STATUS, TICKET_STATUS, SERVICE_LABELS } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useAction } from '@/components/portal/shared';
import { SectionCard, EmptyState, Skeleton, StatCard, MiniStat } from '@/components/ui';

export function CustomerSupport() {
  const user = useAuthStore((s) => s.user)!;
  const navigate = useNavigate();

  const { data: tickets, isLoading, isError, refetch } = useQuery({
    queryKey: ['support-tickets', 'customer'],
    queryFn: () => apiGet<any[]>('/api/v1/support/tickets', { limit: 20 }),
    refetchInterval: 30_000,
  });

  if (isLoading) return <SectionCard><Skeleton key={0} className="h-[250px]" /><Skeleton key={1} className="h-[200px]" /></SectionCard>;

  const myTickets = tickets?.filter((t: any) => t.booking?.customerId === user.id || t.userId === user.id) ?? [];

  return (
    <div className="min-h-screen bg-canvas">
      <nav className="border-b border-navy-100 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <LifeBuoy className="h-4 w-4 text-navy-500" aria-hidden />
            <span className="font-medium text-navy-950">Support centre</span>
          </div>
          <Button variant="primary" size="sm" onClick={() => window.alert('Open new ticket')}>
            New ticket
          </Button>
        </div>
      </nav>

      <main className="px-4 pb-6">
        <SectionCard>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Open tickets" value={myTickets.filter((t: any) => t.status !== 'CLOSED').length} hint="Active conversations with support" icon={LifeBuoy} tone="navy" />
            <StatCard label="Closed tickets" value={myTickets.filter((t: any) => t.status === 'CLOSED').length} hint="Resolved conversations" icon={CheckCircle2} tone="green" />
            <StatCard label="Unread messages" value={myTickets.reduce((sum: number, t: any) => sum + (t.unreadCount ?? 0), 0)} hint="New replies waiting" icon={Headphones} tone="amber" />
          </div>
        </SectionCard>

        {isError ? (
          <ErrorBlock error={isError as any} onRetry={() => void refetch()} />
        ) : myTickets.length === 0 ? (
          <EmptyState
            icon={Headphones}
            title="No support tickets yet"
            description="Need help with a booking, payment or your account? Open a ticket and our support team will respond."
            action={<Button variant="primary" size="sm" onClick={() => window.alert('Open ticket')}>Open a ticket</Button>}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {myTickets.map((t: any) => (
              <div key={t.id} className="border rounded-xl border-navy-100 bg-navy-50 p-4 hover:bg-navy-50/30 transition">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-navy-900 truncate">{t.subject}</p>
                    <p className="text-xs text-slate-500 line-clamp-2">{t.description}</p>
                  </div>
                  <div>
                    <TicketStatusBadge status={t.status} />
                    <span className="text-xs text-slate-400">{formatDateTime(t.updatedAt ?? t.createdAt)}</span>
                  </div>
                </div>
                {t.booking && <p className="mt-1 text-xs text-slate-400">Related booking: {t.booking.reference}</p>}
                <p className="mt-1 text-xs text-slate-400">{t.messages?.length ?? 0} messages</p>
              </div>
            ))}
          </div>
        )}

        <div className="mt-6">
          <SectionCard title="Open a support ticket" description="Share as much detail as you can so we can resolve it quickly.">
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-2">
                <select
                  onChange={(e) => window.alert('Category selected: ' + e.target.value)}
                  className="input"
                >
                  <option value="BOOKING">Booking issue</option>
                  <option value="PAYMENT">Payment or refund</option>
                  <option value="DAMAGE">Damage or loss</option>
                  <option value="MISSING_ITEM">Missing item</option>
                  <option value="DRIVER">Driver or vehicle</option>
                  <option value="ACCOUNT">Account & profile</option>
                  <option value="EMERGENCY">Emergency</option>
                  <option value="OTHER">Something else</option>
                </select>
                <input
                  type="text"
                  placeholder="Brief summary of the issue"
                  className="input"
                />
              </div>
              <textarea
                placeholder="What happened? Include times, locations and any reference numbers…"
                rows={4}
                maxLength={4000}
                className="input resize-y"
                required
              />
              <div className="mt-4">
                <Button type="submit" onClick={() => { window.alert('Ticket submitted'); navigate('/app/support', { replace: true }); }}>Submit ticket</Button>
              </div>
            </div>
          </SectionCard>
        </div>
      </main>
    </div>
  );
}