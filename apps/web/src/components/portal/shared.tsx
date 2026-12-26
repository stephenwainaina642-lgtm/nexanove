import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Headphones,
  Home,
  LifeBuoy,
  Mail,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Send,
  ShieldAlert,
  Star,
  Users,
} from 'lucide-react';
import {
  apiGet,
  apiPost,
  errorMessage,
  fieldErrors,
  type FileAsset,
} from '@/lib/api';
import {
  BOOKING_STATUS,
  SERVICE_LABELS,
  VEHICLE_CATEGORY_LABELS,
  formatDateTime,
  formatKes,
  formatTime,
  statusMeta,
  timeAgo,
  DISPUTE_STATUS,
  TICKET_STATUS,
} from '@/lib/format';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { BookingStatusBadge, PaymentStatusBadge, Badge, TicketStatusBadge, MetaBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { InlineAlert, EmptyState, LoadingBlock } from '@/components/ui/Feedback';
import { Input, Select, Textarea, Checkbox, FormRow } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { UploadButton } from '@/components/UploadButton';
import { Avatar } from '@/components/ui/Avatar';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Rec = Record<string, any>;

export const SERVICE_ICONS: Record<string, typeof Package> = {
  CARGO: Package,
  HOUSE_RELOCATION: Home,
  OFFICE_RELOCATION: Building2,
  PASSENGER: Users,
};

export function ServiceIcon({ type, className }: { type: string; className?: string }) {
  const Icon = SERVICE_ICONS[type] ?? Package;
  return <Icon className={cn('h-4 w-4', className)} aria-hidden />;
}

export function serviceLabel(type?: string | null): string {
  return (type && SERVICE_LABELS[type]) || String(type ?? '—').replace(/_/g, ' ').toLowerCase();
}

export function vehicleLabel(category?: string | null): string {
  return (category && VEHICLE_CATEGORY_LABELS[category]) || String(category ?? '—').replace(/_/g, ' ');
}

export function ErrorBlock({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return <InlineAlert tone="error" title="Something went wrong">{errorMessage(error)}{onRetry && (
    <button type="button" onClick={onRetry} className="ml-2 font-semibold underline underline-offset-2">Try again</button>
  )}</InlineAlert>;
}

export function KeyValue({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium text-navy-950">{children}</dd>
    </div>
  );
}

export function SectionCard({
  title,
  description,
  actions,
  icon,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <Card className={cn('overflow-hidden', className)}>
      <CardHeader title={title} description={description} actions={actions} icon={icon} />
      <CardBody className={bodyClassName}>{children}</CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Booking card
// ---------------------------------------------------------------------------

export function BookingCard({ booking, to, footer }: { booking: Rec; to: string; footer?: ReactNode }) {
  const route = booking.pickupLabel && booking.destinationLabel;
  return (
    <Card className="group flex flex-col overflow-hidden transition hover:border-navy-200 hover:shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-50 px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-navy-50 text-navy-800">
            <ServiceIcon type={booking.serviceType} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-navy-950">{booking.reference}</p>
            <p className="truncate text-[11px] text-slate-500">
              {serviceLabel(booking.serviceType)} · {vehicleLabel(booking.vehicleCategory)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <BookingStatusBadge status={booking.status} />
          {booking.paymentStatus && <PaymentStatusBadge status={booking.paymentStatus} />}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 px-5 py-4">
        <div className="space-y-2 text-sm">
          <div className="flex items-start gap-2.5">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-navy-900" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-medium text-navy-950">{booking.pickupLabel}</p>
              {booking.pickupAddress && <p className="truncate text-xs text-slate-500">{booking.pickupAddress}</p>}
            </div>
          </div>
          <div className="ml-[3px] h-3 w-px bg-navy-200" aria-hidden />
          <div className="flex items-start gap-2.5">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-volt-500" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-medium text-navy-950">{booking.destinationLabel}</p>
              {booking.destinationAddress && <p className="truncate text-xs text-slate-500">{booking.destinationAddress}</p>}
            </div>
          </div>
        </div>
        <div className="mt-auto flex flex-wrap items-end justify-between gap-3 border-t border-navy-50 pt-3">
          <div className="text-xs text-slate-500">
            <p className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              {booking.isScheduled && booking.scheduledAt ? `Scheduled · ${formatDateTime(booking.scheduledAt)}` : formatDateTime(booking.createdAt)}
            </p>
            {route && typeof booking.distanceKm === 'number' && <p className="mt-1">{Number(booking.distanceKm).toFixed(1)} km route</p>}
          </div>
          <div className="flex items-center gap-3">
            <p className="text-base font-semibold tracking-tight text-navy-950">{formatKes(booking.totalAmount)}</p>
            <Link to={to} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-navy-900 px-3.5 text-[13px] font-medium text-white transition hover:bg-navy-800">
              View
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
        {footer}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

export function BookingTimeline({ history }: { history: Rec[] }) {
  if (!history || history.length === 0) {
    return <p className="text-sm text-slate-500">No status updates recorded yet.</p>;
  }
  return (
    <ol className="space-y-0">
      {history.map((h, i) => {
        const last = i === history.length - 1;
        const next = statusMeta(BOOKING_STATUS, h.toStatus);
        return (
          <li key={h.id ?? i} className="relative flex gap-3 pb-5 last:pb-0">
            {!last && <span className="absolute left-[7px] top-5 h-[calc(100%-12px)] w-px bg-navy-100" aria-hidden />}
            <span className={cn('mt-1.5 flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full ring-4', last ? 'bg-volt-500 ring-volt-50' : 'bg-navy-200 ring-white')} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[13px] font-semibold text-navy-950">{next.label}</p>
                <span className="text-[11px] text-slate-400">{formatDateTime(h.createdAt)}</span>
              </div>
              {h.note && <p className="mt-0.5 text-[13px] leading-relaxed text-slate-600">{h.note}</p>}
              <p className="mt-0.5 text-[11px] text-slate-400">
                {h.actor ? `${h.actor.firstName} ${h.actor.lastName} · ` : ''}{String(h.actorRole ?? '').replace(/_/g, ' ').toLowerCase()}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// In-app booking messaging
// ---------------------------------------------------------------------------

export function MessagesPanel({
  bookingId,
  disabled = false,
  disabledNote,
}: {
  bookingId: string;
  disabled?: boolean;
  disabledNote?: string;
}) {
  const me = useAuthStore((s) => s.user);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ['booking-messages', bookingId],
    queryFn: () => apiGet<{ conversation: Rec | null; messages: Rec[] }>(`/api/v1/bookings/${bookingId}/messages`),
    refetchInterval: 20_000,
  });
  const messages = query.data?.messages ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      await apiPost(`/api/v1/bookings/${bookingId}/messages`, { body });
      setText('');
      await query.refetch();
    } catch (err) {
      toast.error('Message not sent', errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col">
      <div className="max-h-[340px] min-h-[140px] space-y-3 overflow-y-auto rounded-xl bg-navy-50/50 p-3.5">
        {query.isLoading ? (
          <LoadingBlock label="Loading messages…" className="py-6" />
        ) : query.isError ? (
          <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />
        ) : !query.data?.conversation && messages.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <MessageSquare className="h-5 w-5 text-navy-300" aria-hidden />
            <p className="text-[13px] text-slate-500">
              {disabledNote ?? (disabled ? 'Chat is unavailable for this booking right now.' : 'No messages yet. Say hello to coordinate the pickup.')}
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const mine = m.senderId === me?.id || m.sender?.id === me?.id;
            return (
              <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
                <div className={cn('max-w-[85%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed shadow-sm', mine ? 'rounded-br-md bg-navy-900 text-white' : 'rounded-bl-md bg-white text-navy-950 ring-1 ring-navy-100')}>
                  {!mine && <p className="mb-0.5 text-[11px] font-semibold text-navy-500">{m.sender ? `${m.sender.firstName} ${m.sender.lastName}` : 'Participant'}</p>}
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={cn('mt-1 text-[10px]', mine ? 'text-navy-200' : 'text-slate-400')}>{formatTime(m.createdAt)}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
      {!disabled && (
        <form onSubmit={send} className="mt-3 flex items-end gap-2">
          <Input
            aria-label="Message"
            placeholder="Type a message…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            className="flex-1"
            autoComplete="off"
          />
          <Button type="submit" variant="primary" size="md" loading={sending} disabled={!text.trim()} className="shrink-0 px-4">
            {!sending && <Send className="h-4 w-4" aria-hidden />}
            Send
          </Button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)} aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn('h-3.5 w-3.5', n <= Math.round(value) ? 'fill-amber-400 text-amber-400' : 'text-navy-200')} aria-hidden />
      ))}
    </span>
  );
}

const REVIEW_TAGS = ['On time', 'Careful handling', 'Professional', 'Great communication', 'Clean vehicle', 'Friendly'];

export function ReviewModal({
  open,
  onClose,
  bookingId,
  title = 'Rate your experience',
  description,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  bookingId: string;
  title?: string;
  description?: string;
  onDone?: () => void;
}) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const queryClient = useQueryClient();

  useEffect(() => {
    if (open) {
      setRating(5);
      setComment('');
      setTags([]);
      setError('');
    }
  }, [open]);

  const toggleTag = (tag: string) => setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiPost(`/api/v1/bookings/${bookingId}/reviews`, { rating, comment: comment.trim() || undefined, tags: tags.length ? tags : undefined });
      toast.success('Thanks for your feedback', 'Your review has been posted.');
      await queryClient.invalidateQueries();
      onClose();
      onDone?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="nexamove-review-form" variant="primary" loading={saving}>Submit review</Button>
        </>
      }
    >
      <form id="nexamove-review-form" onSubmit={submit} className="space-y-4">
        <div>
          <p className="label">Your rating</p>
          <div className="flex items-center gap-1.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} star${n > 1 ? 's' : ''}`} className="rounded-lg p-1 transition hover:scale-110">
                <Star className={cn('h-7 w-7', n <= rating ? 'fill-amber-400 text-amber-400' : 'text-navy-200')} aria-hidden />
              </button>
            ))}
            <span className="ml-2 text-sm font-medium text-navy-800">{rating}/5</span>
          </div>
        </div>
        <div>
          <p className="label">What stood out? (optional)</p>
          <div className="flex flex-wrap gap-2">
            {REVIEW_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => toggleTag(tag)}
                className={cn(
                  'rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition',
                  tags.includes(tag) ? 'bg-navy-900 text-white ring-navy-900' : 'bg-white text-navy-700 ring-navy-200 hover:bg-navy-50',
                )}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>
        <Textarea label="Comment (optional)" placeholder="Share a few details about the trip…" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} rows={4} />
        {error && <InlineAlert tone="error">{error}</InlineAlert>}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Dispute modal
// ---------------------------------------------------------------------------

const DISPUTE_CATEGORIES = [
  { value: 'DAMAGE', label: 'Damage to items' },
  { value: 'MISSING_ITEM', label: 'Missing item' },
  { value: 'LATE_DELIVERY', label: 'Late delivery' },
  { value: 'PAYMENT', label: 'Payment issue' },
  { value: 'DRIVER_CONDUCT', label: 'Driver conduct' },
  { value: 'OTHER', label: 'Other' },
];

export function DisputeModal({
  open,
  onClose,
  bookingId,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  bookingId: string;
  onDone?: () => void;
}) {
  const [category, setCategory] = useState('DAMAGE');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<FileAsset[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const queryClient = useQueryClient();

  useEffect(() => {
    if (open) {
      setCategory('DAMAGE');
      setDescription('');
      setFiles([]);
      setError('');
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (description.trim().length < 10) {
      setError('Please describe the issue in at least 10 characters.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiPost(`/api/v1/bookings/${bookingId}/disputes`, {
        category,
        description: description.trim(),
        evidenceFileIds: files.length ? files.map((f) => f.id) : undefined,
      });
      toast.success('Dispute submitted', 'Our team will review it and get back to you.');
      await queryClient.invalidateQueries();
      onClose();
      onDone?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Raise a dispute"
      description="Tell us what went wrong. You can attach photos or documents as evidence."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="nexamove-dispute-form" variant="danger" loading={saving}>Submit dispute</Button>
        </>
      }
    >
      <form id="nexamove-dispute-form" onSubmit={submit} className="space-y-4">
        <Select label="What is the issue about?" value={category} onChange={(e) => setCategory(e.target.value)} options={DISPUTE_CATEGORIES} />
        <Textarea
          label="Describe what happened"
          placeholder="Include dates, items affected and anything the driver should know…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={5}
          maxLength={3000}
          hint={`${description.trim().length}/3000 characters (minimum 10)`}
        />
        <div>
          <p className="label">Evidence (optional)</p>
          <div className="flex flex-wrap items-center gap-2">
            <UploadButton purpose="EVIDENCE" bookingId={bookingId} label="Attach photo or document" onUploaded={(asset) => setFiles((prev) => [...prev, asset])} />
            {files.map((f) => (
              <span key={f.id} className="inline-flex items-center gap-2 rounded-full bg-navy-50 px-3 py-1.5 text-xs text-navy-800">
                {f.fileName}
                <button type="button" onClick={() => setFiles((prev) => prev.filter((x) => x.id !== f.id))} className="text-slate-400 hover:text-red-600" aria-label={`Remove ${f.fileName}`}>
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
        {error && <InlineAlert tone="error">{error}</InlineAlert>}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Support centre (customer, driver & company portals)
// ---------------------------------------------------------------------------

const TICKET_CATEGORIES = [
  { value: 'BOOKING', label: 'Booking issue' },
  { value: 'PAYMENT', label: 'Payment or refund' },
  { value: 'DAMAGE', label: 'Damage or loss' },
  { value: 'MISSING_ITEM', label: 'Missing item' },
  { value: 'DRIVER', label: 'Driver or vehicle' },
  { value: 'ACCOUNT', label: 'Account & profile' },
  { value: 'EMERGENCY', label: 'Emergency' },
  { value: 'OTHER', label: 'Something else' },
];

const PRIORITIES = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Normal' },
  { value: 'HIGH', label: 'High' },
  { value: 'URGENT', label: 'Urgent' },
];

const TONE_TEXT: Record<string, string> = {
  amber: 'text-amber-700 bg-amber-50 ring-amber-200',
  blue: 'text-sky-700 bg-sky-50 ring-sky-200',
  green: 'text-volt-800 bg-volt-50 ring-volt-200',
  red: 'text-red-700 bg-red-50 ring-red-200',
  neutral: 'text-slate-600 bg-slate-100 ring-slate-200',
  navy: 'text-navy-800 bg-navy-50 ring-navy-200',
  violet: 'text-violet-700 bg-violet-50 ring-violet-200',
};

export function SupportCenter({ intro, allowEmergency = true }: { intro?: string; allowEmergency?: boolean }) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);

  const faqs = useQuery({
    queryKey: ['support-faqs'],
    queryFn: () => apiGet<{ articles: Rec[]; contact: Rec }>('/api/v1/support/faqs', undefined, { auth: false }),
    staleTime: 5 * 60_000,
  });
  const tickets = useQuery({
    queryKey: ['support-tickets'],
    queryFn: () => apiGet<Rec[]>('/api/v1/support/tickets'),
    refetchInterval: 30_000,
  });
  const bookings = useQuery({
    queryKey: ['bookings', 'for-support'],
    queryFn: () => apiGet<Rec[]>('/api/v1/bookings', { limit: 25 }),
  });

  const list = Array.isArray(tickets.data) ? tickets.data : [];
  const selected = list.find((t) => t.id === selectedId) ?? null;
  const contact = faqs.data?.contact ?? {};
  const articles = Array.isArray(faqs.data?.articles) ? faqs.data!.articles : [];

  const sendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected || !reply.trim()) return;
    setSending(true);
    try {
      await apiPost(`/api/v1/support/tickets/${selected.id}/messages`, { body: reply.trim() });
      setReply('');
      await queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
    } catch (err) {
      toast.error('Reply not sent', errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {intro && <p className="-mt-2 max-w-2xl text-sm leading-relaxed text-slate-500">{intro}</p>}

      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <CardHeader
              title="Your support tickets"
              description="Track replies and history for every conversation with our team."
              icon={<LifeBuoy className="h-4 w-4" aria-hidden />}
              actions={
                <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                  New ticket
                </Button>
              }
            />
            {tickets.isLoading ? (
              <LoadingBlock label="Loading tickets…" />
            ) : tickets.isError ? (
              <div className="p-5"><ErrorBlock error={tickets.error} onRetry={() => void tickets.refetch()} /></div>
            ) : list.length === 0 ? (
              <EmptyState
                icon={Headphones}
                title="No support tickets yet"
                description="Need help with a booking, payment or your account? Open a ticket and our support team will respond."
                action={<Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>Open a ticket</Button>}
              />
            ) : (
              <ul className="divide-y divide-navy-50">
                {list.map((t) => {
                  const active = selectedId === t.id;
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => { setSelectedId(active ? null : t.id); setReply(''); }}
                        className={cn('flex w-full flex-col gap-2 px-5 py-4 text-left transition sm:px-6', active ? 'bg-navy-50/60' : 'hover:bg-navy-50/40')}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-slate-500">{t.reference}</span>
                            <TicketStatusBadge status={t.status} />
                            {t.emergency && <Badge tone="red">Emergency</Badge>}
                          </div>
                          <span className="text-[11px] text-slate-400">{timeAgo(t.updatedAt ?? t.createdAt)}</span>
                        </div>
                        <p className="text-sm font-semibold text-navy-950">{t.subject}</p>
                        <p className="line-clamp-1 text-[13px] text-slate-500">{t.description}</p>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                          <span>{(t.category ?? '').replace(/_/g, ' ').toLowerCase()}</span>
                          {t.booking && <span>Booking {t.booking.reference}</span>}
                          <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" aria-hidden />{(t.messages ?? []).length} message{(t.messages ?? []).length === 1 ? '' : 's'}</span>
                        </div>
                      </button>
                      {active && (
                        <div className="border-t border-navy-50 bg-white px-5 pb-5 pt-4 sm:px-6">
                          <div className="space-y-3">
                            {(t.messages ?? []).map((m: Rec) => {
                              const staff = m.isStaff || m.sender?.role === 'ADMIN' || m.sender?.role === 'SUPER_ADMIN';
                              return (
                                <div key={m.id} className={cn('rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed', staff ? 'bg-volt-50 text-navy-950 ring-1 ring-volt-100' : 'bg-navy-50 text-navy-900')}>
                                  <p className="mb-1 text-[11px] font-semibold text-slate-500">
                                    {staff ? 'NexaMove Support' : `${m.sender?.firstName ?? 'You'} ${m.sender?.lastName ?? ''}`} · {formatDateTime(m.createdAt)}
                                  </p>
                                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                                </div>
                              );
                            })}
                          </div>
                          {t.status === 'CLOSED' ? (
                            <p className="mt-4 rounded-xl bg-navy-50 px-3.5 py-2.5 text-[13px] text-slate-500">This ticket is closed. Open a new ticket if you still need help.</p>
                          ) : (
                            <form onSubmit={sendReply} className="mt-4 flex items-end gap-2">
                              <Input aria-label="Reply" placeholder="Write a reply…" value={reply} onChange={(e) => setReply(e.target.value)} className="flex-1" maxLength={4000} />
                              <Button type="submit" variant="primary" size="md" loading={sending} disabled={!reply.trim()} className="shrink-0 px-4">Reply</Button>
                            </form>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Contact support" description="We typically respond within a few hours." icon={<Headphones className="h-4 w-4" aria-hidden />} />
            <CardBody className="space-y-2.5">
              {contact.phone && (
                <a href={`tel:${contact.phone}`} className="flex items-center gap-3 rounded-xl border border-navy-100 px-3.5 py-3 text-sm text-navy-900 transition hover:bg-navy-50">
                  <Phone className="h-4 w-4 text-navy-500" aria-hidden />
                  <span className="min-w-0"><span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">Call us</span>{contact.phone}</span>
                </a>
              )}
              {contact.email && (
                <a href={`mailto:${contact.email}`} className="flex items-center gap-3 rounded-xl border border-navy-100 px-3.5 py-3 text-sm text-navy-900 transition hover:bg-navy-50">
                  <Mail className="h-4 w-4 text-navy-500" aria-hidden />
                  <span className="min-w-0"><span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">Email</span>{contact.email}</span>
                </a>
              )}
              {contact.whatsapp && (
                <a href={`https://wa.me/${String(contact.whatsapp).replace(/[^\d]/g, '')}`} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl border border-navy-100 px-3.5 py-3 text-sm text-navy-900 transition hover:bg-navy-50">
                  <MessageSquare className="h-4 w-4 text-volt-600" aria-hidden />
                  <span className="min-w-0"><span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">WhatsApp</span>{contact.whatsapp}</span>
                </a>
              )}
              {!contact.phone && !contact.email && !contact.whatsapp && <p className="text-sm text-slate-500">Contact details will appear here once support channels are configured.</p>}
              {!allowEmergency && <p className="pt-1 text-xs leading-relaxed text-slate-500">For an emergency during a trip, contact the driver directly from the booking page or call our 24/7 line.</p>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Frequently asked questions" />
            {faqs.isLoading ? (
              <LoadingBlock label="Loading help articles…" />
            ) : articles.length === 0 ? (
              <div className="px-5 py-6 text-sm text-slate-500">Help articles are being prepared. Open a ticket if you need assistance.</div>
            ) : (
              <div className="divide-y divide-navy-50">
                {articles.map((a) => (
                  <details key={a.id} className="group px-5 py-3.5">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[13px] font-semibold text-navy-950">
                      <span>{a.title}</span>
                      <span className="text-slate-400 transition group-open:rotate-45">+</span>
                    </summary>
                    <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-slate-600">{a.body}</p>
                    {a.category && <span className="mt-2 inline-block rounded-full bg-navy-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-navy-500">{a.category}</span>}
                  </details>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <NewTicketModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        bookings={Array.isArray(bookings.data) ? bookings.data : []}
        onCreated={(ticket) => {
          setCreateOpen(false);
          setSelectedId(ticket.id);
          void queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
        }}
      />
    </div>
  );
}

function NewTicketModal({
  open,
  onClose,
  bookings,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  bookings: Rec[];
  onCreated: (ticket: Rec) => void;
}) {
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('BOOKING');
  const [description, setDescription] = useState('');
  const [bookingId, setBookingId] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [emergency, setEmergency] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setSubject('');
      setCategory('BOOKING');
      setDescription('');
      setBookingId('');
      setPriority('MEDIUM');
      setEmergency(false);
      setError('');
      setErrors({});
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setErrors({});
    try {
      const ticket = await apiPost<Rec>('/api/v1/support/tickets', {
        subject: subject.trim(),
        category: emergency ? 'EMERGENCY' : category,
        description: description.trim(),
        bookingId: bookingId || undefined,
        priority: emergency ? 'URGENT' : priority,
        emergency,
      });
      toast.success('Ticket created', `Reference ${ticket.reference}. We will be in touch shortly.`);
      onCreated(ticket);
    } catch (err) {
      setError(errorMessage(err));
      setErrors(fieldErrors(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Open a support ticket"
      description="Share as much detail as you can so we can resolve it quickly."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="nexamove-ticket-form" variant="primary" loading={saving}>Submit ticket</Button>
        </>
      }
    >
      <form id="nexamove-ticket-form" onSubmit={submit} className="space-y-4">
        <FormRow>
          <Input label="Subject" placeholder="Brief summary of the issue" value={subject} onChange={(e) => setSubject(e.target.value)} error={errors.subject} maxLength={160} required />
          <Select label="Category" value={emergency ? 'EMERGENCY' : category} onChange={(e) => { setCategory(e.target.value); if (e.target.value === 'EMERGENCY') setEmergency(true); }} options={TICKET_CATEGORIES} disabled={emergency} error={errors.category} />
        </FormRow>
        <FormRow>
          <Select
            label="Related booking (optional)"
            value={bookingId}
            onChange={(e) => setBookingId(e.target.value)}
            placeholder="Not related to a specific booking"
            options={bookings.map((b) => ({ value: b.id, label: `${b.reference} · ${b.pickupLabel} → ${b.destinationLabel}` }))}
            error={errors.bookingId}
          />
          <Select label="Priority" value={emergency ? 'URGENT' : priority} onChange={(e) => setPriority(e.target.value)} options={PRIORITIES} disabled={emergency} />
        </FormRow>
        <Textarea label="Describe the issue" placeholder="What happened? Include times, locations and any reference numbers…" value={description} onChange={(e) => setDescription(e.target.value)} rows={5} maxLength={4000} error={errors.description} required />
        <Checkbox
          label="This is an emergency"
          hint="Use for safety incidents or urgent matters during an active trip. Emergency tickets are escalated immediately and the support team may call you."
          checked={emergency}
          onChange={(e) => { setEmergency(e.target.checked); if (e.target.checked) setCategory('EMERGENCY'); }}
        />
        {error && <InlineAlert tone="error">{error}</InlineAlert>}
      </form>
    </Modal>
  );
}

// Small shared helper to show request errors for actions inside modals.
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<void>, success?: { title: string; body?: string }) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (success) toast.success(success.title, success.body);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      toast.error('Action failed', errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

export { Avatar, ShieldAlert, CheckCircle2, MapPin, TicketStatusBadge, MetaBadge, DISPUTE_STATUS, TICKET_STATUS, TONE_TEXT };
