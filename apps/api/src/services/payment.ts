import { Payment, PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError, badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors';
import { D, dec, generateReference, isValidKenyanPhone, normalizePhone, round2 } from '../lib/utils';
import { AuthUser } from '../middleware/auth';
import { emitToBooking, emitToUser } from '../realtime/emitter';
import { notifyUser } from './notify';
import { activateBookingAfterPayment } from './booking';
import {
  MpesaError,
  mpesaConfigured,
  parseStkCallback,
  stkPush,
  stkQuery,
} from './payments/mpesa';

const isFinalSuccess = (status: PaymentStatus): boolean => ['SUCCEEDED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(status);

async function recordPaymentNote(paymentId: string, note: string, raw?: unknown): Promise<void> {
  await prisma.paymentStatusHistory.create({
    data: { paymentId, status: (await prisma.payment.findUnique({ where: { id: paymentId }, select: { status: true } }))?.status ?? 'PROCESSING', note, rawPayload: raw === undefined ? undefined : (raw as Prisma.InputJsonValue) },
  }).catch(() => undefined);
}

/**
 * Starts (or resumes) an M-Pesa STK Push for a PENDING_CONFIRMATION booking.
 * Payment confirmation is never accepted from the client; only verified Daraja callbacks
 * or a server-side STK Query can move a payment to SUCCEEDED.
 */
export async function initiateMpesaForBooking(user: AuthUser, bookingId: string, rawPhone?: string | null): Promise<Payment> {
  if (!mpesaConfigured()) throw new AppError(503, 'MPESA_NOT_CONFIGURED', 'M-Pesa is not configured yet. Choose cash or contact support.');
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { payments: { orderBy: { createdAt: 'desc' } } },
  });
  if (!booking || booking.customerId !== user.id) throw notFound('Booking not found');
  if (booking.paymentMethod !== 'MPESA') throw unprocessable('This booking is not set to pay via M-Pesa');
  const latest = booking.payments[0];
  if (booking.status !== 'PENDING_CONFIRMATION') {
    if (latest && ['PROCESSING', 'SUCCEEDED'].includes(latest.status)) return latest;
    throw conflict('This booking is no longer awaiting payment');
  }
  if (latest?.status === 'PROCESSING' && latest.checkoutRequestId) return latest;

  const phone = normalizePhone(rawPhone || latest?.phoneNumber || user.phone || '');
  if (!isValidKenyanPhone(phone)) throw unprocessable('Enter a valid Kenyan M-Pesa number, e.g. 0712 345 678');

  let payment = booking.payments.find((p) => p.status === 'PENDING' && !p.checkoutRequestId);
  if (!payment) {
    const reference = generateReference('PAY', 4);
    payment = await prisma.payment.create({
      data: {
        reference,
        bookingId: booking.id,
        customerId: user.id,
        amount: booking.totalAmount,
        currency: booking.currency,
        method: 'MPESA',
        provider: 'MPESA_DARAJA',
        status: 'PENDING',
        idempotencyKey: `${booking.id}:${reference}`,
        phoneNumber: phone,
        statusHistory: { create: { status: 'PENDING', note: 'M-Pesa payment attempt created' } },
      },
    });
  } else if (payment.phoneNumber !== phone) {
    payment = await prisma.payment.update({ where: { id: payment.id }, data: { phoneNumber: phone } });
  }

  try {
    const result = await stkPush({
      phone,
      amount: dec(payment.amount),
      accountReference: booking.reference,
      transactionDesc: 'NexaMove',
    });
    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: 'PROCESSING',
        providerRef: result.merchantRequestId,
        merchantRequestId: result.merchantRequestId,
        checkoutRequestId: result.checkoutRequestId,
        phoneNumber: phone,
        statusHistory: {
          create: { status: 'PROCESSING', note: 'STK Push sent; waiting for customer PIN entry', rawPayload: result.raw as Prisma.InputJsonValue },
        },
      },
    });
    emitToUser(user.id, 'payment:update', { paymentId: updated.id, status: updated.status, bookingId: booking.id });
    return updated;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'M-Pesa request failed';
    const raw = err instanceof MpesaError && err.raw ? (err.raw as Prisma.InputJsonValue) : undefined;
    await prisma.$transaction(async (tx) => {
      await tx.payment.update({ where: { id: payment!.id }, data: { status: 'FAILED', failureReason: message } });
      await tx.paymentStatusHistory.create({ data: { paymentId: payment!.id, status: 'FAILED', note: message, rawPayload: raw } });
    });
    emitToUser(user.id, 'payment:update', { paymentId: payment.id, status: 'FAILED', bookingId: booking.id });
    if (err instanceof MpesaError) throw new AppError(502, 'MPESA_INITIATION_FAILED', message);
    throw err;
  }
}

async function markFailed(payment: Payment, reason: string, raw?: unknown, status: PaymentStatus = 'FAILED'): Promise<void> {
  const changed = await prisma.$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: ['PENDING', 'PROCESSING'] } },
      data: { status, failureReason: reason },
    });
    if (updated.count === 1) {
      await tx.paymentStatusHistory.create({
        data: { paymentId: payment.id, status, note: reason, rawPayload: raw === undefined ? undefined : (raw as Prisma.InputJsonValue) },
      });
      return true;
    }
    return false;
  });
  if (changed) {
    emitToUser(payment.customerId, 'payment:update', { paymentId: payment.id, status, bookingId: payment.bookingId, reason });
    emitToBooking(payment.bookingId, 'payment:update', { paymentId: payment.id, status, bookingId: payment.bookingId });
    void notifyUser({
      userId: payment.customerId,
      title: 'Payment not completed',
      body: `Your M-Pesa payment for the booking could not be completed: ${reason}. You can retry payment from the booking page.`,
      type: 'PAYMENT_FAILED',
      data: { bookingId: payment.bookingId, paymentId: payment.id },
      sms: true,
    });
  }
}

/**
 * Marks a payment as SUCCEEDED after server-side verification and activates the booking for dispatch.
 * Idempotent: concurrent callbacks/reconciliations only produce one success transition.
 */
export async function markMpesaPaymentSucceeded(
  payment: Payment,
  verification: { receiptNumber: string; phoneNumber?: string; amount?: number; raw: Record<string, unknown> },
): Promise<{ payment: Payment; changed: boolean }> {
  const outcome = await prisma.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: ['PENDING', 'PROCESSING'] } },
      data: {
        status: 'SUCCEEDED',
        receiptNumber: verification.receiptNumber,
        paidAt: new Date(),
        verifiedAt: new Date(),
        failureReason: null,
        metadata: {
          ...(typeof payment.metadata === 'object' && payment.metadata ? (payment.metadata as Record<string, unknown>) : {}),
          verification,
        } as Prisma.InputJsonValue,
      },
    });
    if (claimed.count !== 1) {
      return { payment: await tx.payment.findUniqueOrThrow({ where: { id: payment.id } }), changed: false };
    }
    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: {
        statusHistory: {
          create: {
            status: 'SUCCEEDED',
            note: `M-Pesa payment verified (receipt ${verification.receiptNumber})`,
            rawPayload: verification.raw as Prisma.InputJsonValue,
          },
        },
      },
    });
    return { payment: updated, changed: true };
  });

  if (outcome.changed) {
    const booking = await activateBookingAfterPayment(outcome.payment.bookingId);
    const bookingRow = await prisma.booking.findUnique({ where: { id: payment.bookingId }, select: { reference: true, customerId: true } });
    emitToUser(payment.customerId, 'payment:update', { paymentId: payment.id, status: 'SUCCEEDED', bookingId: payment.bookingId, receiptNumber: verification.receiptNumber });
    emitToBooking(payment.bookingId, 'payment:update', { paymentId: payment.id, status: 'SUCCEEDED', bookingId: payment.bookingId });
    if (bookingRow) {
      void notifyUser({
        userId: bookingRow.customerId,
        title: 'Payment confirmed',
        body: `We received KES ${dec(payment.amount).toLocaleString('en-KE')} for booking ${bookingRow.reference}. Receipt: ${verification.receiptNumber}. ${booking === 'SEARCHING_FOR_DRIVER' ? 'We are now searching for a driver.' : ''}`,
        type: 'PAYMENT_CONFIRMATION',
        data: { bookingId: payment.bookingId, paymentId: payment.id, receiptNumber: verification.receiptNumber },
        sms: true,
      });
    }
  }
  return outcome;
}

/** Handles an M-Pesa STK callback. The callback is verified with STK Query before any booking is activated. */
export async function handleMpesaCallback(body: unknown): Promise<{ received: true; status: string }> {
  const cb = parseStkCallback(body);
  if (!cb || !cb.checkoutRequestId) {
    console.warn('[mpesa] ignoring malformed STK callback');
    return { received: true, status: 'ignored' };
  }
  const payment = await prisma.payment.findUnique({ where: { checkoutRequestId: cb.checkoutRequestId } });
  if (!payment) {
    console.warn('[mpesa] callback for unknown CheckoutRequestID', cb.checkoutRequestId);
    return { received: true, status: 'unknown_payment' };
  }
  if (isFinalSuccess(payment.status)) return { received: true, status: 'already_processed' };
  if (payment.merchantRequestId && cb.merchantRequestId && payment.merchantRequestId !== cb.merchantRequestId) {
    console.warn('[mpesa] MerchantRequestID mismatch for payment', payment.id);
    return { received: true, status: 'mismatch_ignored' };
  }

  if (cb.resultCode !== 0) {
    const booking = await prisma.booking.findUnique({ where: { id: payment.bookingId }, select: { status: true } });
    const failureStatus: PaymentStatus = booking?.status === 'CANCELLED' ? 'CANCELLED' : 'FAILED';
    await markFailed(payment, cb.resultDesc || `M-Pesa payment failed (code ${cb.resultCode})`, body, failureStatus);
    return { received: true, status: failureStatus === 'CANCELLED' ? 'cancelled' : 'failed' };
  }

  // Callback claims success: independently verify with Daraja STK Query.
  let query;
  try {
    query = await stkQuery(cb.checkoutRequestId);
  } catch (err) {
    await recordPaymentNote(payment.id, `Callback received but verification query failed: ${err instanceof Error ? err.message : 'unknown error'}`, body);
    return { received: true, status: 'verification_pending' };
  }
  if (query.resultCode === -1) {
    await recordPaymentNote(payment.id, 'Callback received; M-Pesa reports payment still processing', query.raw);
    return { received: true, status: 'verification_pending' };
  }
  if (query.resultCode !== 0) {
    await markFailed(payment, `M-Pesa verification failed: ${query.resultDesc || 'transaction was not successful'}`, query.raw);
    return { received: true, status: 'verification_failed' };
  }
  const paidAmount = query.amount ?? cb.amount;
  const expected = Math.round(dec(payment.amount));
  if (paidAmount === undefined || Math.round(Number(paidAmount)) !== expected) {
    await markFailed(payment, `Paid amount (${paidAmount ?? 'unknown'}) does not match expected amount (${expected})`, query.raw);
    return { received: true, status: 'amount_mismatch' };
  }
  const receipt = query.receiptNumber ?? cb.receiptNumber;
  if (!receipt) {
    await recordPaymentNote(payment.id, 'Callback verified but receipt number missing; awaiting reconciliation', query.raw);
    return { received: true, status: 'verification_pending' };
  }
  await markMpesaPaymentSucceeded(payment, {
    receiptNumber: receipt,
    phoneNumber: query.phoneNumber ?? cb.phoneNumber,
    amount: paidAmount,
    raw: query.raw,
  });
  return { received: true, status: 'completed' };
}

/**
 * Reconciles a stuck/pending M-Pesa payment with Daraja STK Query.
 * Callable by the payment owner or an administrator.
 */
export async function reconcileMpesaPayment(actor: AuthUser, paymentId: string): Promise<Record<string, unknown>> {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw notFound('Payment not found');
  const isAdmin = actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN';
  if (payment.customerId !== actor.id && !isAdmin) throw forbidden('You cannot access this payment');
  if (isFinalSuccess(payment.status)) return { payment, reconciled: false, status: payment.status };
  if (payment.method !== 'MPESA' || !payment.checkoutRequestId) throw badRequest('Payment has no M-Pesa checkout request to reconcile');
  if (!mpesaConfigured()) throw new AppError(503, 'MPESA_NOT_CONFIGURED', 'M-Pesa is not configured');

  let query;
  try {
    query = await stkQuery(payment.checkoutRequestId);
  } catch (err) {
    throw new AppError(502, 'MPESA_QUERY_FAILED', err instanceof Error ? err.message : 'Could not query M-Pesa');
  }
  if (query.resultCode === -1) {
    await recordPaymentNote(payment.id, 'Reconciliation: payment still processing at M-Pesa', query.raw);
    return { payment: await prisma.payment.findUnique({ where: { id: paymentId } }), reconciled: false, status: payment.status, providerMessage: query.resultDesc };
  }
  if (query.resultCode !== 0) {
    const booking = await prisma.booking.findUnique({ where: { id: payment.bookingId }, select: { status: true } });
    await markFailed(payment, `M-Pesa verification failed: ${query.resultDesc || 'unsuccessful transaction'}`, query.raw, booking?.status === 'CANCELLED' ? 'CANCELLED' : 'FAILED');
    return { payment: await prisma.payment.findUnique({ where: { id: paymentId } }), reconciled: true, status: (await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status };
  }
  const expected = Math.round(dec(payment.amount));
  if (query.amount === undefined || Math.round(query.amount) !== expected) {
    await markFailed(payment, `Paid amount (${query.amount ?? 'unknown'}) does not match expected amount (${expected})`, query.raw);
    return { payment: await prisma.payment.findUnique({ where: { id: paymentId } }), reconciled: true, status: 'FAILED' };
  }
  if (!query.receiptNumber) throw new AppError(502, 'MPESA_RECEIPT_MISSING', 'M-Pesa did not return a receipt number yet; try again shortly');
  const result = await markMpesaPaymentSucceeded(payment, { receiptNumber: query.receiptNumber, phoneNumber: query.phoneNumber, amount: query.amount, raw: query.raw });
  return { payment: result.payment, reconciled: result.changed, status: result.payment.status };
}

export async function getPaymentForUser(actor: AuthUser, paymentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { statusHistory: { orderBy: { createdAt: 'asc' } }, refunds: { orderBy: { createdAt: 'desc' } } },
  });
  if (!payment) throw notFound('Payment not found');
  const isAdmin = actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN';
  const isOwner = payment.customerId === actor.id;
  let isCompanyStaff = false;
  if (!isAdmin && !isOwner) {
    const booking = await prisma.booking.findUnique({ where: { id: payment.bookingId }, select: { companyId: true } });
    const membership = booking?.companyId ? actor.companyMemberships.find((m) => m.companyId === booking.companyId) : undefined;
    isCompanyStaff = Boolean(membership && membership.role !== 'DRIVER');
  }
  if (!isAdmin && !isOwner && !isCompanyStaff) throw forbidden('You cannot access this payment');
  return payment;
}

// ---------------------------------------------------------------------------
// Refund workflow
// ---------------------------------------------------------------------------

/** Creates a PENDING refund request for a booking (admin-initiated, e.g. goodwill or cancellation refunds). */
export async function createManualRefund(actor: AuthUser, bookingId: string, amount: number, reason: string) {
  const rounded = round2(amount);
  if (rounded <= 0) throw unprocessable('Refund amount must be greater than zero');
  const booking = await prisma.booking.findUnique({ where: { id: bookingId }, include: { payments: { orderBy: { createdAt: 'desc' } } } });
  if (!booking) throw notFound('Booking not found');
  const payment = booking.payments.find((p) => ['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(p.status));
  if (!payment) throw unprocessable('This booking has no verified payment available to refund');
  const completed = await prisma.refund.aggregate({ where: { paymentId: payment.id, status: 'COMPLETED' }, _sum: { amount: true } });
  const pending = await prisma.refund.aggregate({ where: { paymentId: payment.id, status: { in: ['PENDING', 'APPROVED', 'PROCESSING'] } }, _sum: { amount: true } });
  const capacity = round2(dec(payment.amount) - dec(completed._sum.amount) - dec(pending._sum.amount));
  if (rounded > capacity + 0.01) {
    throw unprocessable(`Refund exceeds the refundable balance of KES ${capacity.toLocaleString('en-KE')} on the original payment`);
  }
  const refund = await prisma.refund.create({
    data: {
      reference: generateReference('RFD', 4),
      paymentId: payment.id,
      bookingId,
      amount: D(rounded),
      reason: reason.slice(0, 500),
      status: 'PENDING',
      requestedById: actor.id,
    },
    include: {
      payment: { select: { reference: true, method: true, amount: true } },
      requestedBy: { select: { id: true, firstName: true, lastName: true } },
    },
  });
  emitToUser(booking.customerId, 'refund:update', { refundId: refund.id, status: 'PENDING', amount: rounded, bookingId });
  void notifyUser({
    userId: booking.customerId,
    title: 'Refund initiated',
    body: `A refund of KES ${rounded.toLocaleString('en-KE')} has been initiated for booking ${booking.reference}. We will notify you once it is completed.`,
    type: 'REFUND_UPDATE',
    data: { refundId: refund.id, bookingId },
  });
  return refund;
}

export async function approveRefund(actor: AuthUser, refundId: string) {
  const refund = await prisma.refund.findUnique({ where: { id: refundId } });
  if (!refund) throw notFound('Refund not found');
  if (refund.status !== 'PENDING') throw conflict(`Refund is ${refund.status} and cannot be approved`);
  return prisma.refund.update({ where: { id: refundId }, data: { status: 'APPROVED', approvedById: actor.id } });
}

export async function rejectRefund(actor: AuthUser, refundId: string, reason?: string) {
  const refund = await prisma.refund.findUnique({ where: { id: refundId } });
  if (!refund) throw notFound('Refund not found');
  if (!['PENDING', 'APPROVED'].includes(refund.status)) throw conflict(`Refund is ${refund.status} and cannot be rejected`);
  return prisma.refund.update({
    where: { id: refundId },
    data: { status: 'REJECTED', approvedById: actor.id, reason: reason ? `${refund.reason} | Rejected: ${reason}`.slice(0, 500) : refund.reason },
  });
}

/**
 * Completes a refund after the refund has actually been sent back through the payment channel
 * (e.g. M-Pesa reversal, bank transfer, or cash returned). A provider/transaction reference is mandatory
 * so the platform never records a refund that did not happen.
 */
export async function completeRefund(actor: AuthUser, refundId: string, providerRef: string, note?: string) {
  const reference = providerRef.trim();
  if (!reference) throw unprocessable('A provider/transaction reference is required to mark a refund completed');
  const outcome = await prisma.$transaction(async (tx) => {
    const refund = await tx.refund.findUnique({ where: { id: refundId }, include: { payment: true } });
    if (!refund) throw notFound('Refund not found');
    if (!['APPROVED', 'PENDING'].includes(refund.status)) throw conflict(`Refund is ${refund.status} and cannot be completed`);
    const otherCompleted = await tx.refund.aggregate({ where: { paymentId: refund.paymentId, status: 'COMPLETED', id: { not: refund.id } }, _sum: { amount: true } });
    const alreadyRefunded = dec(otherCompleted._sum.amount);
    const newTotal = round2(alreadyRefunded + dec(refund.amount));
    if (newTotal > dec(refund.payment.amount) + 0.01) throw unprocessable('Refund total would exceed the original payment amount');
    const paymentStatus: PaymentStatus = newTotal >= dec(refund.payment.amount) - 0.01 ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    await tx.payment.update({ where: { id: refund.paymentId }, data: { status: paymentStatus } });
    await tx.paymentStatusHistory.create({
      data: { paymentId: refund.paymentId, status: paymentStatus, note: `Refund ${refund.reference} completed with reference ${reference}${note ? ` (${note})` : ''}` },
    });
    const completed = await tx.refund.update({
      where: { id: refundId },
      data: { status: 'COMPLETED', processedAt: new Date(), approvedById: refund.approvedById ?? actor.id, providerRef: reference },
    });
    await tx.transaction.create({
      data: {
        reference: generateReference('TXN', 5),
        bookingId: refund.bookingId,
        paymentId: refund.paymentId,
        type: 'REFUND',
        direction: 'DEBIT',
        amount: refund.amount,
        currency: refund.payment.currency,
        description: `Refund ${refund.reference} (${reference})`,
        metadata: { refundId: refund.id },
      },
    });
    if (paymentStatus === 'REFUNDED') {
      const driverEarning = await tx.driverEarning.findUnique({ where: { bookingId: refund.bookingId } });
      if (driverEarning && driverEarning.status !== 'PAID' && driverEarning.payoutId === null) {
        await tx.driverEarning.update({ where: { id: driverEarning.id }, data: { status: 'REVERSED' } });
        await tx.driverProfile.update({ where: { id: driverEarning.driverId }, data: { totalEarnings: { decrement: driverEarning.netAmount } } });
      }
      const companyEarning = await tx.companyEarning.findUnique({ where: { bookingId: refund.bookingId } });
      if (companyEarning && companyEarning.status !== 'PAID' && companyEarning.payoutId === null) {
        await tx.companyEarning.update({ where: { id: companyEarning.id }, data: { status: 'REVERSED' } });
      }
    }
    return { refund: completed, paymentStatus, bookingId: refund.bookingId, customerId: refund.payment.customerId, amount: dec(refund.amount) };
  });
  emitToUser(outcome.customerId, 'refund:update', { refundId, status: 'COMPLETED', amount: outcome.amount, bookingId: outcome.bookingId });
  void notifyUser({
    userId: outcome.customerId,
    title: 'Refund completed',
    body: `A refund of KES ${outcome.amount.toLocaleString('en-KE')} has been processed to your original payment method. Reference: ${reference}.`,
    type: 'REFUND_COMPLETED',
    data: { refundId, bookingId: outcome.bookingId, providerRef: reference },
    sms: true,
  });
  return outcome;
}

export { mpesaConfigured };
