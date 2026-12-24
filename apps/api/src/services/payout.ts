import { PayeeType, PayoutStatus, Prisma } from '@prisma/client';
import { prisma, Tx } from '../lib/prisma';
import { AuthUser } from '../middleware/auth';
import { conflict, notFound, unprocessable } from '../lib/errors';
import { D, dec, generateReference, isValidKenyanPhone, normalizePhone, round2 } from '../lib/utils';
import { notifyUser } from './notify';
import { emitToUser } from '../realtime/emitter';
import { b2cPayment, mpesaB2cConfigured, MpesaError, parseB2CResult } from './payments/mpesa';

type PayoutWithPayee = Prisma.PayoutGetPayload<{
  include: { driver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } }; company: { select: { id: true, name: true, phone: true } } };
}>;

const PAYOUT_INCLUDE = {
  driver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
  company: { select: { id: true, name: true, phone: true } },
} satisfies Prisma.PayoutInclude;

export function payoutRecipient(payout: PayoutWithPayee): { userId: string | null; name: string; phone: string | null } {
  if (payout.payeeType === 'DRIVER' && payout.driver) {
    return { userId: payout.driver.userId, name: `${payout.driver.user.firstName} ${payout.driver.user.lastName}`, phone: payout.destination || payout.driver.payoutPhone || payout.driver.user.phone };
  }
  if (payout.company) return { userId: null, name: payout.company.name, phone: payout.destination || payout.company.phone };
  return { userId: null, name: payout.payeeType, phone: payout.destination };
}

async function finalizePaid(tx: Tx, payout: PayoutWithPayee, providerRef: string, processedById: string | null): Promise<void> {
  const now = new Date();
  await tx.payout.update({ where: { id: payout.id }, data: { status: 'PAID', processedAt: now, processedById, providerRef, failureReason: null } });
  if (payout.payeeType === 'DRIVER') {
    await tx.driverEarning.updateMany({ where: { payoutId: payout.id }, data: { status: 'PAID' } });
  } else {
    await tx.companyEarning.updateMany({ where: { payoutId: payout.id }, data: { status: 'PAID' } });
  }
  const recipient = payoutRecipient(payout);
  await tx.transaction.create({
    data: {
      reference: generateReference('TXN', 5),
      userId: recipient.userId,
      type: 'PAYOUT',
      direction: 'DEBIT',
      amount: payout.amount,
      currency: payout.currency,
      description: `Payout ${payout.reference} to ${recipient.name} (${providerRef})`,
      metadata: { payoutId: payout.id, providerRef, payeeType: payout.payeeType, companyId: payout.companyId },
    },
  });
}

async function releaseEarnings(tx: Tx, payoutId: string): Promise<void> {
  await tx.driverEarning.updateMany({ where: { payoutId, status: { not: 'PAID' } }, data: { payoutId: null, status: 'AVAILABLE' } });
  await tx.companyEarning.updateMany({ where: { payoutId, status: { not: 'PAID' } }, data: { payoutId: null, status: 'AVAILABLE' } });
}

async function notifyPayout(payout: PayoutWithPayee, title: string, body: string, type: string) {
  if (payout.payeeType === 'DRIVER' && payout.driver) {
    emitToUser(payout.driver.userId, 'payout:update', { payoutId: payout.id, status: payout.status, reference: payout.reference });
    void notifyUser({ userId: payout.driver.userId, title, body, type, data: { payoutId: payout.id }, sms: true });
  } else if (payout.companyId) {
    const staff = await prisma.companyEmployee.findMany({ where: { companyId: payout.companyId, status: 'ACTIVE', role: { in: ['COMPANY_OWNER', 'ACCOUNTANT'] } }, select: { userId: true } });
    for (const s of staff) void notifyUser({ userId: s.userId, title, body, type, data: { payoutId: payout.id } });
  }
}

export interface CreatePayoutInput {
  payeeType: PayeeType;
  driverId?: string;
  companyId?: string;
  method?: string;
  destination?: string;
  amount?: number;
}

/**
 * Creates a payout covering all currently AVAILABLE, unassigned earnings of a driver or company.
 * Partial payouts are rejected to keep the earnings ledger consistent.
 */
export async function createPayout(admin: AuthUser, input: CreatePayoutInput): Promise<PayoutWithPayee> {
  const method = (input.method || 'MPESA').toUpperCase();
  const outcome = await prisma.$transaction(async (tx) => {
    let earnings: Prisma.DriverEarningGetPayload<object>[] | Prisma.CompanyEarningGetPayload<object>[] = [];
    let destination = input.destination ?? null;
    if (input.payeeType === 'DRIVER') {
      if (!input.driverId) throw unprocessable('driverId is required for driver payouts');
      const driver = await tx.driverProfile.findUnique({ where: { id: input.driverId }, include: { user: true } });
      if (!driver) throw notFound('Driver not found');
      earnings = await tx.driverEarning.findMany({ where: { driverId: driver.id, status: 'AVAILABLE', payoutId: null }, orderBy: { createdAt: 'asc' } });
      destination = destination || driver.payoutPhone || driver.user.phone;
      if (method === 'MPESA') {
        destination = normalizePhone(destination || '');
        if (!isValidKenyanPhone(destination)) throw unprocessable('Driver has no valid M-Pesa number. Provide a destination phone or update payout details.');
      }
    } else {
      if (!input.companyId) throw unprocessable('companyId is required for company payouts');
      const company = await tx.transportCompany.findUnique({ where: { id: input.companyId } });
      if (!company) throw notFound('Company not found');
      earnings = await tx.companyEarning.findMany({ where: { companyId: company.id, status: 'AVAILABLE', payoutId: null }, orderBy: { createdAt: 'asc' } });
      destination = destination || company.phone;
      if (method === 'MPESA') {
        destination = normalizePhone(destination || '');
        if (!isValidKenyanPhone(destination)) throw unprocessable('Company has no valid M-Pesa number. Provide a destination phone for the payout.');
      }
    }
    const available = round2(earnings.reduce((sum, e) => sum + dec(e.netAmount), 0));
    if (available <= 0) throw unprocessable('No available earnings to pay out');
    if (input.amount !== undefined && round2(input.amount) !== available) {
      throw unprocessable(`Payout amount must equal the total available earnings (KES ${available.toLocaleString('en-KE')}). Partial payouts are not supported.`);
    }
    const payout = await tx.payout.create({
      data: {
        reference: generateReference('PYT', 4),
        payeeType: input.payeeType,
        driverId: input.payeeType === 'DRIVER' ? input.driverId : null,
        companyId: input.payeeType === 'COMPANY' ? input.companyId : null,
        amount: D(available),
        currency: 'KES',
        method,
        destination,
        status: 'PENDING',
        requestedById: admin.id,
      },
      include: PAYOUT_INCLUDE,
    });
    const ids = earnings.map((e) => e.id);
    if (input.payeeType === 'DRIVER') {
      await tx.driverEarning.updateMany({ where: { id: { in: ids }, payoutId: null, status: 'AVAILABLE' }, data: { payoutId: payout.id } });
    } else {
      await tx.companyEarning.updateMany({ where: { id: { in: ids }, payoutId: null, status: 'AVAILABLE' }, data: { payoutId: payout.id } });
    }
    return payout;
  });
  return outcome;
}

/**
 * Sends a payout through M-Pesa B2C when configured. If B2C is not configured, admins must
 * pay the recipient manually and record the transaction with markPayoutPaid.
 */
export async function processPayout(admin: AuthUser, payoutId: string): Promise<PayoutWithPayee> {
  const payout = await prisma.payout.findUnique({ where: { id: payoutId }, include: PAYOUT_INCLUDE });
  if (!payout) throw notFound('Payout not found');
  if (payout.status !== 'PENDING') throw conflict(`Payout is ${payout.status} and cannot be processed`);
  if (payout.method !== 'MPESA') throw unprocessable('Only M-Pesa payouts can be processed automatically. Pay manually and record the reference.');
  if (!mpesaB2cConfigured()) throw unprocessable('M-Pesa B2C is not configured. Pay the recipient manually and record the reference using "Mark paid".');
  const recipient = payoutRecipient(payout);
  const phone = normalizePhone(payout.destination || recipient.phone || '');
  if (!isValidKenyanPhone(phone)) throw unprocessable('Payout destination is not a valid Kenyan phone number');

  const claimed = await prisma.payout.updateMany({ where: { id: payoutId, status: 'PENDING' }, data: { status: 'PROCESSING', failureReason: null } });
  if (claimed.count !== 1) throw conflict('Payout was already processed by another request');
  try {
    const result = await b2cPayment({ phone, amount: dec(payout.amount), remarks: `NexaMove payout ${payout.reference}`, occasion: payout.reference });
    const updated = await prisma.payout.update({ where: { id: payoutId }, data: { providerRef: result.conversationId || result.originatorConversationId }, include: PAYOUT_INCLUDE });
    return updated;
  } catch (err) {
    const message = err instanceof MpesaError ? err.message : 'M-Pesa B2C request failed';
    await prisma.payout.updateMany({ where: { id: payoutId, status: 'PROCESSING' }, data: { status: 'PENDING', failureReason: message, providerRef: null } });
    throw err;
  }
}

/** Records a payout that was completed outside the automated B2C flow. Requires the real transaction reference. */
export async function markPayoutPaid(admin: AuthUser, payoutId: string, providerRef: string): Promise<PayoutWithPayee> {
  const reference = providerRef.trim();
  if (!reference) throw unprocessable('A transaction reference is required to mark a payout as paid');
  const outcome = await prisma.$transaction(async (tx) => {
    const payout = await tx.payout.findUnique({ where: { id: payoutId }, include: PAYOUT_INCLUDE });
    if (!payout) throw notFound('Payout not found');
    if (!['PENDING', 'PROCESSING'].includes(payout.status)) throw conflict(`Payout is ${payout.status} and cannot be marked paid`);
    await finalizePaid(tx, payout, reference, admin.id);
    return tx.payout.findUniqueOrThrow({ where: { id: payoutId }, include: PAYOUT_INCLUDE });
  });
  await notifyPayout(outcome, 'Payout sent', `Your payout ${outcome.reference} of KES ${dec(outcome.amount).toLocaleString('en-KE')} has been sent. Reference: ${reference}.`, 'PAYOUT_COMPLETED');
  return outcome;
}

export async function failPayout(admin: AuthUser, payoutId: string, reason: string): Promise<PayoutWithPayee> {
  const outcome = await prisma.$transaction(async (tx) => {
    const payout = await tx.payout.findUnique({ where: { id: payoutId }, include: PAYOUT_INCLUDE });
    if (!payout) throw notFound('Payout not found');
    if (['PAID', 'FAILED', 'CANCELLED'].includes(payout.status)) throw conflict(`Payout is already ${payout.status}`);
    await releaseEarnings(tx, payoutId);
    await tx.payout.update({ where: { id: payoutId }, data: { status: 'FAILED', failureReason: reason.slice(0, 300), processedById: admin.id, processedAt: new Date() } });
    return tx.payout.findUniqueOrThrow({ where: { id: payoutId }, include: PAYOUT_INCLUDE });
  });
  await notifyPayout(outcome, 'Payout failed', `Payout ${outcome.reference} could not be completed. Your earnings remain available for the next payout.`, 'PAYOUT_FAILED');
  return outcome;
}

/** Handles M-Pesa B2C result callbacks and reconciles the payout. */
export async function handleB2CResultCallback(body: unknown): Promise<{ received: true; status: string }> {
  const parsed = parseB2CResult(body);
  if (!parsed) return { received: true, status: 'ignored' };
  const payout = await prisma.payout.findFirst({
    where: { payeeType: 'DRIVER', OR: [{ providerRef: parsed.conversationId ?? '__none__' }, { providerRef: parsed.originatorConversationId ?? '__none__' }] },
    include: PAYOUT_INCLUDE,
  });
  if (!payout) {
    console.warn('[mpesa:b2c] result for unknown payout', parsed.conversationId, parsed.originatorConversationId);
    return { received: true, status: 'unknown_payout' };
  }
  if (payout.status === 'PAID') return { received: true, status: 'already_processed' };
  if (payout.status !== 'PROCESSING') return { received: true, status: `ignored_status_${payout.status}` };
  if (parsed.resultCode === 0) {
    const reference = parsed.transactionId || parsed.conversationId || 'MPESA-B2C';
    const updated = await prisma.$transaction(async (tx) => {
      const fresh = await tx.payout.findUniqueOrThrow({ where: { id: payout.id }, include: PAYOUT_INCLUDE });
      await finalizePaid(tx, fresh, reference, null);
      return tx.payout.findUniqueOrThrow({ where: { id: payout.id }, include: PAYOUT_INCLUDE });
    });
    await notifyPayout(updated, 'Payout sent', `Your payout ${updated.reference} of KES ${dec(updated.amount).toLocaleString('en-KE')} has been sent via M-Pesa. Reference: ${reference}.`, 'PAYOUT_COMPLETED');
    return { received: true, status: 'paid' };
  }
  await prisma.$transaction(async (tx) => {
    await releaseEarnings(tx, payout.id);
    await tx.payout.update({ where: { id: payout.id }, data: { status: 'FAILED', failureReason: parsed.resultDesc || `B2C failed (code ${parsed.resultCode})`, processedAt: new Date() } });
  });
  await notifyPayout(payout, 'Payout failed', `Payout ${payout.reference} could not be completed: ${parsed.resultDesc || 'M-Pesa declined the transfer'}. Your earnings remain available.`, 'PAYOUT_FAILED');
  return { received: true, status: 'failed' };
}

export { PAYOUT_INCLUDE };
export type { PayoutWithPayee };
