const kes0 = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', maximumFractionDigits: 0 });
const kes2 = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numFmt = new Intl.NumberFormat('en-KE');

export function formatKes(value: unknown, opts: { decimals?: boolean } = {}): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 'KES 0';
  return opts.decimals ? kes2.format(n) : kes0.format(Math.round(n));
}

/** Compact currency for chart axes and small stat cards: KES 12.4k / KES 1.2M */
export function formatKesCompact(value: unknown): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 'KES 0';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `KES ${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `KES ${(n / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}k`;
  return `KES ${Math.round(n)}`;
}

export function formatNumber(value: unknown): string {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? numFmt.format(n) : '0';
}

export function toDate(value: unknown): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateTime(value: unknown): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function formatDate(value: unknown): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatTime(value: unknown): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function timeAgo(value: unknown): string {
  const d = toDate(value);
  if (!d) return '—';
  const diff = Date.now() - d.getTime();
  const future = diff < 0;
  const abs = Math.abs(diff);
  const mins = Math.floor(abs / 60_000);
  let text: string;
  if (mins < 1) text = 'just now';
  else if (mins < 60) text = `${mins}m`;
  else if (mins < 1440) text = `${Math.floor(mins / 60)}h`;
  else if (mins < 43_200) text = `${Math.floor(mins / 1440)}d`;
  else text = formatDate(d);
  if (text === 'just now') return text;
  return future ? `in ${text}` : `${text} ago`;
}

export function formatBytes(bytes: unknown): string {
  const n = Number(bytes ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '0 KB';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function humanize(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value)
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function initials(first?: string | null, last?: string | null): string {
  return `${(first ?? '').trim().charAt(0)}${(last ?? '').trim().charAt(0)}`.toUpperCase() || '?';
}

export function maskPhone(phone?: string | null): string {
  if (!phone) return '—';
  const p = String(phone);
  if (p.length < 6) return p;
  return `${p.slice(0, 6)}•••${p.slice(-2)}`;
}

/** Normalise a Kenyan phone number to the 2547XXXXXXXX / 2541XXXXXXXX format the API expects. */
export function normalizeKenyanPhone(input: string): string {
  let digits = input.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (digits.startsWith('0')) digits = `254${digits.slice(1)}`;
  else if (/^[17]\d{8}$/.test(digits)) digits = `254${digits}`;
  return digits;
}

export function isValidKenyanPhone(input: string): boolean {
  return /^254[17]\d{8}$/.test(normalizeKenyanPhone(input));
}

// ---------------------------------------------------------------------------
// Status metadata used by badges and filters across every portal.
// ---------------------------------------------------------------------------

export type Tone = 'neutral' | 'navy' | 'green' | 'amber' | 'red' | 'blue' | 'violet';

export interface StatusMeta {
  label: string;
  tone: Tone;
  description?: string;
}

export const BOOKING_STATUS: Record<string, StatusMeta> = {
  PENDING_CONFIRMATION: { label: 'Awaiting payment', tone: 'amber', description: 'Payment has not been confirmed yet' },
  SEARCHING_FOR_DRIVER: { label: 'Finding driver', tone: 'blue', description: 'We are matching your booking with a verified driver' },
  DRIVER_ASSIGNED: { label: 'Driver assigned', tone: 'navy', description: 'A driver has accepted your booking' },
  DRIVER_ARRIVING: { label: 'Driver arriving', tone: 'navy', description: 'Your driver is on the way to the pickup point' },
  AT_PICKUP: { label: 'At pickup', tone: 'navy', description: 'Your driver has arrived at the pickup point' },
  LOADING: { label: 'Loading', tone: 'navy', description: 'Cargo is being loaded' },
  IN_TRANSIT: { label: 'In transit', tone: 'blue', description: 'Your cargo is on the move' },
  AT_DESTINATION: { label: 'At destination', tone: 'blue', description: 'Your driver has arrived at the destination' },
  UNLOADING: { label: 'Unloading', tone: 'blue', description: 'Cargo is being unloaded' },
  COMPLETED: { label: 'Completed', tone: 'green', description: 'Delivery completed' },
  CANCELLED: { label: 'Cancelled', tone: 'red', description: 'Booking was cancelled' },
  DISPUTED: { label: 'Disputed', tone: 'amber', description: 'A dispute is under review' },
};

export const PAYMENT_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Pending', tone: 'amber' },
  PROCESSING: { label: 'Processing', tone: 'blue' },
  SUCCEEDED: { label: 'Paid', tone: 'green' },
  FAILED: { label: 'Failed', tone: 'red' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  REFUNDED: { label: 'Refunded', tone: 'violet' },
  PARTIALLY_REFUNDED: { label: 'Part refunded', tone: 'violet' },
};

export const APPROVAL_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Pending review', tone: 'amber' },
  UNDER_REVIEW: { label: 'Under review', tone: 'blue' },
  APPROVED: { label: 'Approved', tone: 'green' },
  ACTIVE: { label: 'Active', tone: 'green' },
  REJECTED: { label: 'Rejected', tone: 'red' },
  SUSPENDED: { label: 'Suspended', tone: 'red' },
  REMOVED: { label: 'Removed', tone: 'neutral' },
  DRAFT: { label: 'Draft', tone: 'neutral' },
};

export const OFFER_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Awaiting response', tone: 'amber' },
  ACCEPTED: { label: 'Accepted', tone: 'green' },
  REJECTED: { label: 'Declined', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const DISPUTE_STATUS: Record<string, StatusMeta> = {
  OPEN: { label: 'Open', tone: 'amber' },
  UNDER_REVIEW: { label: 'Under review', tone: 'blue' },
  ESCALATED: { label: 'Escalated', tone: 'red' },
  RESOLVED: { label: 'Resolved', tone: 'green' },
  REJECTED: { label: 'Rejected', tone: 'neutral' },
};

export const REFUND_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Pending approval', tone: 'amber' },
  APPROVED: { label: 'Approved', tone: 'blue' },
  PROCESSING: { label: 'Processing', tone: 'blue' },
  COMPLETED: { label: 'Completed', tone: 'green' },
  REJECTED: { label: 'Rejected', tone: 'red' },
  FAILED: { label: 'Failed', tone: 'red' },
};

export const PAYOUT_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Pending', tone: 'amber' },
  PROCESSING: { label: 'Processing', tone: 'blue' },
  PAID: { label: 'Paid', tone: 'green' },
  FAILED: { label: 'Failed', tone: 'red' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const TICKET_STATUS: Record<string, StatusMeta> = {
  OPEN: { label: 'Open', tone: 'amber' },
  IN_PROGRESS: { label: 'In progress', tone: 'blue' },
  WAITING_CUSTOMER: { label: 'Waiting on you', tone: 'violet' },
  RESOLVED: { label: 'Resolved', tone: 'green' },
  CLOSED: { label: 'Closed', tone: 'neutral' },
};

export const SERVICE_LABELS: Record<string, string> = {
  CARGO: 'Cargo delivery',
  HOUSE_RELOCATION: 'House relocation',
  OFFICE_RELOCATION: 'Office relocation',
  PASSENGER: 'Passenger transport',
};

export const SERVICE_DESCRIPTIONS: Record<string, string> = {
  CARGO: 'Send parcels, goods and bulk cargo with verified pickup, van and truck operators.',
  HOUSE_RELOCATION: 'Move your home with vetted movers, packing support and careful handling.',
  OFFICE_RELOCATION: 'Relocate your office with minimal downtime and a coordinated crew.',
  PASSENGER: 'Book a professional driver for airport transfers, meetings and daily travel.',
};

export const VEHICLE_CATEGORY_LABELS: Record<string, string> = {
  MOTORCYCLE: 'Motorcycle',
  TUK_TUK: 'Tuk Tuk',
  PICKUP: 'Pickup',
  SMALL_VAN: 'Small Van',
  PANEL_VAN: 'Panel Van',
  CANTER: 'Canter',
  LIGHT_TRUCK: 'Light Truck',
  MEDIUM_TRUCK: 'Medium Truck',
  HEAVY_TRUCK: 'Heavy Truck',
  FLATBED_TRUCK: 'Flatbed Truck',
  REFRIGERATED_TRUCK: 'Refrigerated Truck',
  MOVING_VEHICLE: 'Moving Vehicle',
  PASSENGER_VEHICLE: 'Passenger Vehicle',
};

export function statusMeta(map: Record<string, StatusMeta>, key: unknown): StatusMeta {
  const k = String(key ?? '');
  return map[k] ?? { label: humanize(k), tone: 'neutral' };
}

export const TONE_CLASSES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  navy: 'bg-navy-50 text-navy-800 ring-navy-200',
  green: 'bg-volt-50 text-volt-800 ring-volt-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  blue: 'bg-sky-50 text-sky-800 ring-sky-200',
  violet: 'bg-violet-50 text-violet-800 ring-violet-200',
};

export const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-slate-400',
  navy: 'bg-navy-700',
  green: 'bg-volt-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  blue: 'bg-sky-500',
  violet: 'bg-violet-500',
};
