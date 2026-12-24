import type { ReactNode } from 'react';
import {
  APPROVAL_STATUS,
  BOOKING_STATUS,
  DISPUTE_STATUS,
  OFFER_STATUS,
  PAYMENT_STATUS,
  PAYOUT_STATUS,
  REFUND_STATUS,
  TICKET_STATUS,
  TONE_CLASSES,
  TONE_DOT,
  statusMeta,
  type StatusMeta,
  type Tone,
} from '@/lib/format';
import { cn } from '@/lib/cn';

export function Badge({
  tone = 'neutral',
  dot = false,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset', TONE_CLASSES[tone], className)}>
      {dot && <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TONE_DOT[tone])} aria-hidden />}
      {children}
    </span>
  );
}

export function MetaBadge({ meta, dot = true, className }: { meta: StatusMeta; dot?: boolean; className?: string }) {
  return (
    <Badge tone={meta.tone} dot={dot} className={className}>
      {meta.label}
    </Badge>
  );
}

export function BookingStatusBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(BOOKING_STATUS, status)} className={className} />;
}
export function PaymentStatusBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(PAYMENT_STATUS, status)} className={className} />;
}
export function ApprovalBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(APPROVAL_STATUS, status)} className={className} />;
}
export function OfferStatusBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(OFFER_STATUS, status)} className={className} />;
}
export function DisputeStatusBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(DISPUTE_STATUS, status)} className={className} />;
}
export function RefundStatusBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(REFUND_STATUS, status)} className={className} />;
}
export function PayoutStatusBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(PAYOUT_STATUS, status)} className={className} />;
}
export function TicketStatusBadge({ status, className }: { status: string; className?: string }) {
  return <MetaBadge meta={statusMeta(TICKET_STATUS, status)} className={className} />;
}
