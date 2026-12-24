import { Router } from 'express';
import { z } from 'zod';
import { PayeeType, Prisma, PromotionType, RefundStatus, ServiceType, VehicleCategory } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticate, requireAdmin } from '../middleware/auth';
import { parseQuery, validate } from '../middleware/validate';
import { badRequest, conflict, notFound, unprocessable } from '../lib/errors';
import { addDays, D, dec, generateReference, round2, startOfDay, toCsv } from '../lib/utils';
import { audit } from '../lib/audit';
import { approveRefund, completeRefund, createManualRefund, reconcileMpesaPayment, rejectRefund } from '../services/payment';
import { createPayout, failPayout, markPayoutPaid, processPayout, PAYOUT_INCLUDE } from '../services/payout';
import { emitToUser } from '../realtime/emitter';
import { notifyUser } from '../services/notify';

const router = Router();
router.use(authenticate, requireAdmin);

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const dateRangeSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
});

function parseRange(fromRaw?: string, toRaw?: string): { from: Date; to: Date } {
  const to = toRaw ? new Date(toRaw) : new Date();
  const from = fromRaw ? new Date(fromRaw) : addDays(startOfDay(new Date()), -29);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw badRequest('Invalid date range');
  if (from.getTime() > to.getTime()) throw badRequest('"from" must be before "to"');
  // Make an end date like 2026-12-31 inclusive of the whole day.
  if (toRaw && /^\d{4}-\d{2}-\d{2}$/.test(toRaw)) to.setUTCHours(23, 59, 59, 999);
  return { from, to };
}

function sendCsv(res: import('express').Response, filename: string, csv: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function paginate<T = any>(
  model: { count: (args: any) => Promise<number>; findMany: (args: any) => Promise<any> },
  args: { where?: any; include?: any; select?: any; orderBy?: any },
  page: number,
  limit: number,
): Promise<{ items: T[]; pagination: { page: number; limit: number; total: number; pages: number } }> {
  const total = await model.count({ where: args.where });
  const items = (await model.findMany({ ...args, skip: (page - 1) * limit, take: limit })) as T[];
  return { items, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
}

// ===========================================================================
// Payments
// ===========================================================================

router.get('/payments', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({
    status: z.enum(['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELLED']).optional(),
    method: z.enum(['MPESA', 'CASH', 'CARD', 'BUSINESS_ACCOUNT']).optional(),
    search: z.string().trim().max(120).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
  }));
  const where: Prisma.PaymentWhereInput = {};
  if (q.status) where.status = q.status;
  if (q.method) where.method = q.method;
  if (q.search) {
    where.OR = [
      { reference: { contains: q.search, mode: 'insensitive' } },
      { receiptNumber: { contains: q.search, mode: 'insensitive' } },
      { booking: { reference: { contains: q.search, mode: 'insensitive' } } },
      { customer: { firstName: { contains: q.search, mode: 'insensitive' } } },
      { customer: { lastName: { contains: q.search, mode: 'insensitive' } } },
    ];
  }
  if (q.from || q.to) {
    const { from, to } = parseRange(q.from, q.to);
    where.createdAt = { gte: from, lte: to };
  }
  const result = await paginate(prisma.payment, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      booking: { select: { id: true, reference: true, status: true, serviceType: true } },
      customer: { select: { id: true, firstName: true, lastName: true, phone: true } },
      _count: { select: { refunds: true } },
    },
  }, q.page, q.limit);
  res.json({
    data: {
      items: result.items.map((p) => ({ ...p, amount: dec(p.amount) })),
      pagination: result.pagination,
    },
  });
});

router.get('/payments/:id', async (req, res) => {
  const payment = await prisma.payment.findUnique({
    where: { id: String(req.params.id) },
    include: {
      customer: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
      booking: { select: { id: true, reference: true, status: true, serviceType: true, paymentMethod: true } },
      statusHistory: { orderBy: { createdAt: 'asc' } },
      refunds: { orderBy: { createdAt: 'desc' }, include: { requestedBy: { select: { firstName: true, lastName: true } }, approvedBy: { select: { firstName: true, lastName: true } } } },
      transactions: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!payment) throw notFound('Payment not found');
  res.json({
    data: {
      ...payment,
      amount: dec(payment.amount),
      refunds: payment.refunds.map((r) => ({ ...r, amount: dec(r.amount) })),
      transactions: payment.transactions.map((t) => ({ ...t, amount: dec(t.amount) })),
    },
  });
});

router.post('/payments/:id/reconcile', async (req, res) => {
  const result = await reconcileMpesaPayment(req.user!, String(req.params.id));
  await audit({ action: 'ADMIN_PAYMENT_RECONCILED', entityType: 'Payment', entityId: String(req.params.id), metadata: { status: result.status }, req });
  res.json({ data: result });
});

// ===========================================================================
// Refunds
// ===========================================================================

router.get('/refunds', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ status: z.nativeEnum(RefundStatus).optional() }));
  const where: Prisma.RefundWhereInput = {};
  if (q.status) where.status = q.status;
  const result = await paginate(prisma.refund, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      booking: { select: { id: true, reference: true, status: true, paymentMethod: true } },
      payment: { select: { id: true, reference: true, method: true, status: true, amount: true, receiptNumber: true } },
      requestedBy: { select: { id: true, firstName: true, lastName: true, role: true } },
      approvedBy: { select: { id: true, firstName: true, lastName: true } },
      dispute: { select: { id: true, reference: true } },
    },
  }, q.page, q.limit);
  res.json({
    data: {
      items: result.items.map((r) => ({ ...r, amount: dec(r.amount), payment: { ...r.payment, amount: dec(r.payment.amount) } })),
      pagination: result.pagination,
    },
  });
});

router.post('/refunds', validate({ body: z.object({ bookingId: z.string().min(1), amount: z.number().positive().max(10_000_000), reason: z.string().trim().min(3).max(500) }) }), async (req, res) => {
  const input = req.body as { bookingId: string; amount: number; reason: string };
  const refund = await createManualRefund(req.user!, input.bookingId, input.amount, input.reason);
  await audit({ action: 'ADMIN_REFUND_CREATED', entityType: 'Refund', entityId: refund.id, metadata: { bookingId: input.bookingId, amount: input.amount }, req });
  res.status(201).json({ data: refund });
});

router.post('/refunds/:id/approve', async (req, res) => {
  const refund = await approveRefund(req.user!, String(req.params.id));
  await audit({ action: 'ADMIN_REFUND_APPROVED', entityType: 'Refund', entityId: refund.id, req });
  res.json({ data: refund });
});

router.post('/refunds/:id/reject', validate({ body: z.object({ reason: z.string().trim().max(300).optional() }) }), async (req, res) => {
  const { reason } = req.body as { reason?: string };
  const refund = await prisma.refund.findUnique({ where: { id: String(req.params.id) }, include: { payment: { select: { customerId: true } }, booking: { select: { reference: true } } } });
  if (!refund) throw notFound('Refund not found');
  const updated = await rejectRefund(req.user!, String(req.params.id), reason);
  await audit({ action: 'ADMIN_REFUND_REJECTED', entityType: 'Refund', entityId: refund.id, metadata: { reason: reason ?? null }, req });
  void notifyUser({ userId: refund.payment.customerId, title: 'Refund request declined', body: `Your refund request for booking ${refund.booking.reference} was declined.${reason ? ` Reason: ${reason}` : ''}`, type: 'REFUND_UPDATE', data: { refundId: refund.id } });
  res.json({ data: updated });
});

router.post('/refunds/:id/complete', validate({ body: z.object({ providerRef: z.string().trim().min(2).max(100), note: z.string().trim().max(300).optional() }) }), async (req, res) => {
  const input = req.body as { providerRef: string; note?: string };
  const refundRow = await prisma.refund.findUnique({ where: { id: String(req.params.id) }, select: { paymentId: true } });
  const result = await completeRefund(req.user!, String(req.params.id), input.providerRef, input.note);
  if (refundRow) emitToUser(result.customerId, 'refund:update', { refundId: String(req.params.id), status: 'COMPLETED', bookingId: result.bookingId });
  await audit({ action: 'ADMIN_REFUND_COMPLETED', entityType: 'Refund', entityId: String(req.params.id), metadata: { providerRef: input.providerRef }, req });
  res.json({ data: result });
});

// ===========================================================================
// Payouts
// ===========================================================================

router.get('/payouts/eligible', async (_req, res) => {
  const [driverGroups, companyGroups] = await Promise.all([
    prisma.driverEarning.groupBy({ by: ['driverId'], where: { status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true }, _count: { _all: true } }),
    prisma.companyEarning.groupBy({ by: ['companyId'], where: { status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true }, _count: { _all: true } }),
  ]);
  const [drivers, companies] = await Promise.all([
    prisma.driverProfile.findMany({ where: { id: { in: driverGroups.map((g) => g.driverId) }, deletedAt: null }, include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } }, company: { select: { id: true, name: true } } } }),
    prisma.transportCompany.findMany({ where: { id: { in: companyGroups.map((g) => g.companyId) }, deletedAt: null } }),
  ]);
  res.json({
    data: {
      drivers: driverGroups.map((g) => {
        const d = drivers.find((x) => x.id === g.driverId);
        return {
          driverId: g.driverId,
          name: d ? `${d.user.firstName} ${d.user.lastName}` : 'Unknown driver',
          phone: d?.payoutPhone ?? d?.user.phone ?? null,
          companyName: d?.company?.name ?? null,
          amount: round2(dec(g._sum.netAmount)),
          trips: g._count._all,
        };
      }).filter((d) => d.amount > 0),
      companies: companyGroups.map((g) => {
        const c = companies.find((x) => x.id === g.companyId);
        return {
          companyId: g.companyId,
          name: c?.name ?? 'Unknown company',
          phone: c?.phone ?? null,
          amount: round2(dec(g._sum.netAmount)),
          trips: g._count._all,
        };
      }).filter((c) => c.amount > 0),
    },
  });
});

router.get('/payouts', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({
    status: z.enum(['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED']).optional(),
    payeeType: z.nativeEnum(PayeeType).optional(),
  }));
  const where: Prisma.PayoutWhereInput = {};
  if (q.status) where.status = q.status;
  if (q.payeeType) where.payeeType = q.payeeType;
  const result = await paginate(prisma.payout, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      ...PAYOUT_INCLUDE,
      requestedBy: { select: { id: true, firstName: true, lastName: true, role: true } },
      processedBy: { select: { id: true, firstName: true, lastName: true } },
      _count: { select: { earnings: true, companyEarnings: true } },
    },
  }, q.page, q.limit);
  res.json({
    data: {
      items: result.items.map((p) => ({ ...p, amount: dec(p.amount) })),
      pagination: result.pagination,
    },
  });
});

router.post('/payouts', validate({ body: z.object({ payeeType: z.nativeEnum(PayeeType), driverId: z.string().optional(), companyId: z.string().optional(), method: z.enum(['MPESA', 'BANK']).default('MPESA'), destination: z.string().trim().max(60).optional() }) }), async (req, res) => {
  const input = req.body as { payeeType: PayeeType; driverId?: string; companyId?: string; method: 'MPESA' | 'BANK'; destination?: string };
  const payout = await createPayout(req.user!, input);
  await audit({ action: 'ADMIN_PAYOUT_CREATED', entityType: 'Payout', entityId: payout.id, metadata: { payeeType: payout.payeeType, amount: dec(payout.amount) }, req });
  res.status(201).json({ data: { ...payout, amount: dec(payout.amount) } });
});

router.post('/payouts/:id/process', async (req, res) => {
  const payout = await processPayout(req.user!, String(req.params.id));
  await audit({ action: 'ADMIN_PAYOUT_PROCESSING', entityType: 'Payout', entityId: payout.id, req });
  res.json({ data: { ...payout, amount: dec(payout.amount) } });
});

router.post('/payouts/:id/mark-paid', validate({ body: z.object({ providerRef: z.string().trim().min(2).max(100) }) }), async (req, res) => {
  const { providerRef } = req.body as { providerRef: string };
  const payout = await markPayoutPaid(req.user!, String(req.params.id), providerRef);
  await audit({ action: 'ADMIN_PAYOUT_PAID', entityType: 'Payout', entityId: payout.id, metadata: { providerRef }, req });
  res.json({ data: { ...payout, amount: dec(payout.amount) } });
});

router.post('/payouts/:id/fail', validate({ body: z.object({ reason: z.string().trim().min(3).max(300) }) }), async (req, res) => {
  const { reason } = req.body as { reason: string };
  const payout = await failPayout(req.user!, String(req.params.id), reason);
  await audit({ action: 'ADMIN_PAYOUT_FAILED', entityType: 'Payout', entityId: payout.id, metadata: { reason }, req });
  res.json({ data: { ...payout, amount: dec(payout.amount) } });
});

// ===========================================================================
// Transactions & finance summary
// ===========================================================================

router.get('/transactions', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ type: z.enum(['PAYMENT', 'COMMISSION', 'DRIVER_EARNING', 'COMPANY_EARNING', 'REFUND', 'PAYOUT', 'ADJUSTMENT', 'CANCELLATION_FEE']).optional() }));
  const where: Prisma.TransactionWhereInput = {};
  if (q.type) where.type = q.type;
  const result = await paginate(prisma.transaction, {
    where,
    orderBy: { createdAt: 'desc' },
    include: { user: { select: { id: true, firstName: true, lastName: true } }, booking: { select: { id: true, reference: true } } },
  }, q.page, q.limit);
  res.json({ data: { items: result.items.map((t) => ({ ...t, amount: dec(t.amount) })), pagination: result.pagination } });
});

router.get('/finance/summary', async (_req, res) => {
  const [collected, refundsCompleted, refundsPending, commissionTotal, payoutsPaid, payoutsPending, driverEarnings, companyEarnings, cashCollected, mpesaCollected, failedCount, paymentCounts] = await Promise.all([
    prisma.payment.aggregate({ where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } }, _sum: { amount: true } }),
    prisma.refund.aggregate({ where: { status: 'COMPLETED' }, _sum: { amount: true } }),
    prisma.refund.aggregate({ where: { status: { in: ['PENDING', 'APPROVED', 'PROCESSING'] } }, _sum: { amount: true } }),
    prisma.commission.aggregate({ _sum: { amount: true } }),
    prisma.payout.aggregate({ where: { status: 'PAID' }, _sum: { amount: true } }),
    prisma.payout.aggregate({ where: { status: { in: ['PENDING', 'PROCESSING'] } }, _sum: { amount: true } }),
    prisma.driverEarning.groupBy({ by: ['status'], where: { status: { not: 'REVERSED' } }, _sum: { netAmount: true } }),
    prisma.companyEarning.groupBy({ by: ['status'], where: { status: { not: 'REVERSED' } }, _sum: { netAmount: true } }),
    prisma.payment.aggregate({ where: { method: 'CASH', status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } }, _sum: { amount: true } }),
    prisma.payment.aggregate({ where: { method: 'MPESA', status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } }, _sum: { amount: true } }),
    prisma.payment.count({ where: { status: 'FAILED' } }),
    prisma.payment.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  const earningSum = (groups: { status: string; _sum: { netAmount: Prisma.Decimal | null } }[], status: string): number =>
    round2(dec(groups.find((g) => g.status === status)?._sum.netAmount));

  const collectedTotal = round2(dec(collected._sum.amount));
  const refundedTotal = round2(dec(refundsCompleted._sum.amount));
  res.json({
    data: {
      collected: collectedTotal,
      cashCollected: round2(dec(cashCollected._sum.amount)),
      mpesaCollected: round2(dec(mpesaCollected._sum.amount)),
      refundsCompleted: refundedTotal,
      refundsPending: round2(dec(refundsPending._sum.amount)),
      netCollected: round2(collectedTotal - refundedTotal),
      commissionEarned: round2(dec(commissionTotal._sum.amount)),
      payoutsPaid: round2(dec(payoutsPaid._sum.amount)),
      payoutsPending: round2(dec(payoutsPending._sum.amount)),
      driverEarnings: { available: earningSum(driverEarnings, 'AVAILABLE'), paid: earningSum(driverEarnings, 'PAID') },
      companyEarnings: { available: earningSum(companyEarnings, 'AVAILABLE'), paid: earningSum(companyEarnings, 'PAID') },
      paymentsFailed: failedCount,
      paymentCounts: Object.fromEntries(paymentCounts.map((g) => [g.status, g._count._all])),
    },
  });
});

// ===========================================================================
// Pricing configuration
// ===========================================================================

const pricingFields = {
  name: z.string().trim().min(2).max(120),
  isActive: z.boolean(),
  currency: z.string().trim().length(3),
  baseFare: z.number().min(0).max(10_000_000),
  perKmRate: z.number().min(0).max(1_000_000),
  perHourRate: z.number().min(0).max(1_000_000),
  perDayRate: z.number().min(0).max(10_000_000),
  minimumPrice: z.number().min(0).max(10_000_000),
  vehicleSurcharge: z.number().min(0).max(10_000_000),
  weightIncludedKg: z.number().min(0).max(100_000),
  perKgRate: z.number().min(0).max(10_000),
  perFloorSurcharge: z.number().min(0).max(1_000_000),
  noElevatorSurcharge: z.number().min(0).max(1_000_000),
  loadingFee: z.number().min(0).max(10_000_000),
  unloadingFee: z.number().min(0).max(10_000_000),
  packingFee: z.number().min(0).max(10_000_000),
  dismantlingFee: z.number().min(0).max(10_000_000),
  assemblyFee: z.number().min(0).max(10_000_000),
  storageFee: z.number().min(0).max(10_000_000),
  waitingPerMinRate: z.number().min(0).max(100_000),
  insuranceRatePercent: z.number().min(0).max(100),
  scheduledDiscountPercent: z.number().min(0).max(90),
  returnTripFactor: z.number().min(0).max(5),
  demandMultiplier: z.number().min(0.1).max(10),
  cancellationFee: z.number().min(0).max(1_000_000),
  taxPercent: z.number().min(0).max(100).nullable(),
  effectiveFrom: z.string().datetime().nullable(),
};

const pricingCreateSchema = z.object({
  serviceType: z.nativeEnum(ServiceType),
  vehicleCategory: z.nativeEnum(VehicleCategory),
  ...Object.fromEntries(Object.entries(pricingFields).map(([k, s]) => [k, s.optional()])) as { [K in keyof typeof pricingFields]: z.ZodOptional<(typeof pricingFields)[K]> },
  name: pricingFields.name,
  baseFare: pricingFields.baseFare,
  perKmRate: pricingFields.perKmRate,
  minimumPrice: pricingFields.minimumPrice,
});
const pricingUpdateSchema = z.object(Object.fromEntries(Object.entries(pricingFields).map(([k, s]) => [k, s.optional()])) as { [K in keyof typeof pricingFields]: z.ZodOptional<(typeof pricingFields)[K]> });

const PRICING_NUMERIC_KEYS = [
  'baseFare', 'perKmRate', 'perHourRate', 'perDayRate', 'minimumPrice', 'vehicleSurcharge', 'weightIncludedKg', 'perKgRate',
  'perFloorSurcharge', 'noElevatorSurcharge', 'loadingFee', 'unloadingFee', 'packingFee', 'dismantlingFee', 'assemblyFee', 'storageFee',
  'waitingPerMinRate', 'insuranceRatePercent', 'scheduledDiscountPercent', 'returnTripFactor', 'demandMultiplier', 'cancellationFee',
] as const;

router.get('/pricing-configs', async (_req, res) => {
  const configs = await prisma.pricingConfiguration.findMany({
    orderBy: [{ serviceType: 'asc' }, { vehicleCategory: 'asc' }],
    include: { serviceConfig: { select: { name: true } }, vehicleConfig: { select: { name: true } }, _count: { select: { quotes: true, bookings: true } } },
  });
  res.json({ data: configs });
});

router.post('/pricing-configs', validate({ body: pricingCreateSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof pricingCreateSchema>;
  const existing = await prisma.pricingConfiguration.findUnique({ where: { serviceType_vehicleCategory: { serviceType: input.serviceType, vehicleCategory: input.vehicleCategory } } });
  if (existing) throw conflict('A pricing configuration already exists for this service and vehicle category. Edit the existing one instead.');
  const config = await prisma.pricingConfiguration.create({
    data: {
      serviceType: input.serviceType,
      vehicleCategory: input.vehicleCategory,
      name: input.name,
      isActive: input.isActive ?? true,
      currency: input.currency ?? 'KES',
      baseFare: D(input.baseFare),
      perKmRate: D(input.perKmRate),
      minimumPrice: D(input.minimumPrice),
      ...Object.fromEntries(PRICING_NUMERIC_KEYS.filter((k) => k !== 'baseFare' && k !== 'perKmRate' && k !== 'minimumPrice' && input[k] !== undefined).map((k) => [k, input[k]])),
      ...(input.taxPercent !== undefined ? { taxPercent: input.taxPercent } : {}),
      ...(input.effectiveFrom ? { effectiveFrom: new Date(input.effectiveFrom) } : {}),
    },
  });
  await audit({ action: 'PRICING_CONFIG_CREATED', entityType: 'PricingConfiguration', entityId: config.id, metadata: { serviceType: config.serviceType, vehicleCategory: config.vehicleCategory }, req });
  res.status(201).json({ data: config });
});

router.patch('/pricing-configs/:id', validate({ body: pricingUpdateSchema }), async (req, res) => {
  const existing = await prisma.pricingConfiguration.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) throw notFound('Pricing configuration not found');
  const input = req.body as z.infer<typeof pricingUpdateSchema>;
  const data: Prisma.PricingConfigurationUpdateInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.currency !== undefined) data.currency = input.currency.toUpperCase();
  for (const key of PRICING_NUMERIC_KEYS) if (input[key] !== undefined) data[key] = input[key];
  if (input.taxPercent !== undefined) data.taxPercent = input.taxPercent;
  if (input.effectiveFrom !== undefined) data.effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : null;
  const config = await prisma.pricingConfiguration.update({ where: { id: existing.id }, data });
  await audit({ action: 'PRICING_CONFIG_UPDATED', entityType: 'PricingConfiguration', entityId: existing.id, metadata: { changes: Object.keys(input) }, req });
  res.json({ data: config });
});

// ===========================================================================
// Promotions
// ===========================================================================

const promotionFields = {
  code: z.string().trim().min(3).max(24).regex(/^[A-Za-z0-9_-]+$/, 'Code may contain letters, numbers, dashes and underscores'),
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  type: z.nativeEnum(PromotionType),
  value: z.number().positive().max(1_000_000),
  minBookingAmount: z.number().min(0).max(10_000_000).optional(),
  maxDiscount: z.number().positive().max(1_000_000).nullable().optional(),
  serviceTypes: z.array(z.nativeEnum(ServiceType)).max(4).optional(),
  vehicleCategories: z.array(z.nativeEnum(VehicleCategory)).max(13).optional(),
  validFrom: z.string().datetime(),
  validUntil: z.string().datetime(),
  usageLimit: z.number().int().positive().max(1_000_000).nullable().optional(),
  perUserLimit: z.number().int().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
};
const promotionSchema = z.object(promotionFields);
const promotionUpdateSchema = z.object(promotionFields).partial();

router.get('/promotions', async (_req, res) => {
  const promotions = await prisma.promotion.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { redemptions: true } } } });
  res.json({ data: promotions });
});

router.post('/promotions', validate({ body: promotionSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof promotionSchema>;
  if (input.type === 'PERCENTAGE' && input.value > 100) throw unprocessable('Percentage discount cannot exceed 100%');
  const validFrom = new Date(input.validFrom);
  const validUntil = new Date(input.validUntil);
  if (validUntil <= validFrom) throw unprocessable('validUntil must be after validFrom');
  const code = input.code.toUpperCase();
  if (await prisma.promotion.findUnique({ where: { code } })) throw conflict('A promotion with this code already exists');
  const promotion = await prisma.promotion.create({
    data: {
      code,
      title: input.title,
      description: input.description ?? null,
      type: input.type,
      value: D(input.value),
      minBookingAmount: D(input.minBookingAmount ?? 0),
      maxDiscount: input.maxDiscount ? D(input.maxDiscount) : null,
      serviceTypes: input.serviceTypes ?? [],
      vehicleCategories: input.vehicleCategories ?? [],
      validFrom,
      validUntil,
      usageLimit: input.usageLimit ?? null,
      perUserLimit: input.perUserLimit ?? 1,
      isActive: input.isActive ?? true,
    },
  });
  await audit({ action: 'PROMOTION_CREATED', entityType: 'Promotion', entityId: promotion.id, metadata: { code: promotion.code }, req });
  res.status(201).json({ data: promotion });
});

router.patch('/promotions/:id', validate({ body: promotionUpdateSchema }), async (req, res) => {
  const existing = await prisma.promotion.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) throw notFound('Promotion not found');
  const input = req.body as z.infer<typeof promotionUpdateSchema>;
  const code = input.code?.toUpperCase();
  if (input.type === 'PERCENTAGE' && input.value !== undefined && input.value > 100) throw unprocessable('Percentage discount cannot exceed 100%');
  const data: Prisma.PromotionUpdateInput = {};
  if (code !== undefined && code !== existing.code) {
    if (await prisma.promotion.findUnique({ where: { code } })) throw conflict('A promotion with this code already exists');
    data.code = code;
  }
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.type !== undefined) data.type = input.type;
  if (input.value !== undefined) data.value = D(input.value);
  if (input.minBookingAmount !== undefined) data.minBookingAmount = D(input.minBookingAmount);
  if (input.maxDiscount !== undefined) data.maxDiscount = input.maxDiscount ? D(input.maxDiscount) : null;
  if (input.serviceTypes !== undefined) data.serviceTypes = input.serviceTypes;
  if (input.vehicleCategories !== undefined) data.vehicleCategories = input.vehicleCategories;
  if (input.validFrom !== undefined) data.validFrom = new Date(input.validFrom);
  if (input.validUntil !== undefined) data.validUntil = new Date(input.validUntil);
  if (input.usageLimit !== undefined) data.usageLimit = input.usageLimit;
  if (input.perUserLimit !== undefined) data.perUserLimit = input.perUserLimit;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  const nextValidFrom = input.validFrom ? new Date(input.validFrom) : existing.validFrom;
  const nextValidUntil = input.validUntil ? new Date(input.validUntil) : existing.validUntil;
  if (nextValidUntil <= nextValidFrom) throw unprocessable('validUntil must be after validFrom');
  const updated = await prisma.promotion.update({ where: { id: existing.id }, data });
  if (updated.type === 'PERCENTAGE' && dec(updated.value) > 100) throw unprocessable('Percentage discount cannot exceed 100%');
  await audit({ action: 'PROMOTION_UPDATED', entityType: 'Promotion', entityId: existing.id, metadata: { changes: Object.keys(input) }, req });
  res.json({ data: updated });
});

router.delete('/promotions/:id', async (req, res) => {
  const existing = await prisma.promotion.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) throw notFound('Promotion not found');
  const updated = await prisma.promotion.update({ where: { id: existing.id }, data: { isActive: false } });
  await audit({ action: 'PROMOTION_DEACTIVATED', entityType: 'Promotion', entityId: existing.id, req });
  res.json({ data: updated });
});

// ===========================================================================
// Regions
// ===========================================================================

const regionFields = {
  code: z.string().trim().min(2).max(30).regex(/^[A-Za-z0-9_ ]+$/, 'Code may contain letters, numbers, underscores and spaces'),
  name: z.string().trim().min(2).max(100),
  county: z.string().trim().min(2).max(80),
  centerLat: z.number().min(-90).max(90),
  centerLng: z.number().min(-180).max(180),
  radiusKm: z.number().int().min(1).max(500),
  isActive: z.boolean().optional(),
};
const regionSchema = z.object(regionFields);
const regionUpdateSchema = z.object(regionFields).partial();
const regionCode = (value: string): string => value.toUpperCase().replace(/\s+/g, '_');

router.get('/regions', async (_req, res) => {
  const regions = await prisma.operatingRegion.findMany({ orderBy: { name: 'asc' } });
  res.json({ data: regions });
});

router.post('/regions', validate({ body: regionSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof regionSchema>;
  const code = regionCode(input.code);
  if (await prisma.operatingRegion.findUnique({ where: { code } })) throw conflict('A region with this code already exists');
  const region = await prisma.operatingRegion.create({
    data: {
      code,
      name: input.name,
      county: input.county,
      centerLat: input.centerLat,
      centerLng: input.centerLng,
      radiusKm: input.radiusKm,
      isActive: input.isActive ?? true,
    },
  });
  await audit({ action: 'REGION_CREATED', entityType: 'OperatingRegion', entityId: region.id, metadata: { code: region.code }, req });
  res.status(201).json({ data: region });
});

router.patch('/regions/:id', validate({ body: regionUpdateSchema }), async (req, res) => {
  const existing = await prisma.operatingRegion.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) throw notFound('Region not found');
  const input = req.body as z.infer<typeof regionUpdateSchema>;
  const data: Prisma.OperatingRegionUpdateInput = {};
  if (input.code !== undefined) {
    const code = regionCode(input.code);
    if (code !== existing.code) {
      if (await prisma.operatingRegion.findUnique({ where: { code } })) throw conflict('A region with this code already exists');
      data.code = code;
    }
  }
  if (input.name !== undefined) data.name = input.name;
  if (input.county !== undefined) data.county = input.county;
  if (input.centerLat !== undefined) data.centerLat = input.centerLat;
  if (input.centerLng !== undefined) data.centerLng = input.centerLng;
  if (input.radiusKm !== undefined) data.radiusKm = input.radiusKm;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  const updated = await prisma.operatingRegion.update({ where: { id: existing.id }, data });
  await audit({ action: 'REGION_UPDATED', entityType: 'OperatingRegion', entityId: existing.id, req });
  res.json({ data: updated });
});

// ===========================================================================
// Reports & exports
// ===========================================================================

router.get('/reports/overview', async (req, res) => {
  const q = parseQuery(req, dateRangeSchema);
  const { from, to } = parseRange(q.from, q.to);
  const range = { gte: from, lte: to };

  const [bookingsByStatus, bookingsByService, bookingsByVehicle, paymentsAgg, commissionsAgg, refundsAgg, payoutsAgg, newCustomers, newDrivers, newCompanies, topDrivers, topCompanies, bookingRows, paymentRows, ratingAgg] = await Promise.all([
    prisma.booking.groupBy({ by: ['status'], where: { createdAt: range }, _count: { _all: true } }),
    prisma.booking.groupBy({ by: ['serviceType'], where: { createdAt: range }, _count: { _all: true }, _sum: { totalAmount: true }, _avg: { totalAmount: true } }),
    prisma.booking.groupBy({ by: ['vehicleCategory'], where: { createdAt: range }, _count: { _all: true }, _sum: { totalAmount: true } }),
    prisma.payment.aggregate({ where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, paidAt: range }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.commission.aggregate({ where: { createdAt: range }, _sum: { amount: true } }),
    prisma.refund.aggregate({ where: { status: 'COMPLETED', processedAt: range }, _sum: { amount: true } }),
    prisma.payout.aggregate({ where: { status: 'PAID', processedAt: range }, _sum: { amount: true } }),
    prisma.user.count({ where: { role: 'CUSTOMER', createdAt: range } }),
    prisma.driverProfile.count({ where: { createdAt: range } }),
    prisma.transportCompany.count({ where: { createdAt: range } }),
    prisma.booking.groupBy({ by: ['driverId'], where: { driverId: { not: null }, createdAt: range, status: 'COMPLETED' }, _count: { _all: true }, _sum: { totalAmount: true, providerEarning: true }, orderBy: { _sum: { providerEarning: 'desc' } }, take: 10 }),
    prisma.booking.groupBy({ by: ['companyId'], where: { companyId: { not: null }, createdAt: range, status: 'COMPLETED' }, _count: { _all: true }, _sum: { totalAmount: true, providerEarning: true }, orderBy: { _sum: { providerEarning: 'desc' } }, take: 10 }),
    prisma.booking.findMany({ where: { createdAt: range }, select: { createdAt: true, status: true } }),
    prisma.payment.findMany({ where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, paidAt: range }, select: { paidAt: true, amount: true } }),
    prisma.review.aggregate({ where: { direction: 'CUSTOMER_TO_DRIVER', createdAt: range }, _avg: { rating: true }, _count: { _all: true } }),
  ]);

  const driverIds = topDrivers.map((t) => t.driverId).filter((v): v is string => Boolean(v));
  const companyIds = topCompanies.map((t) => t.companyId).filter((v): v is string => Boolean(v));
  const [driverRows, companyRows] = await Promise.all([
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, include: { user: { select: { firstName: true, lastName: true } } } }) : Promise.resolve([]),
    companyIds.length ? prisma.transportCompany.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);

  const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
  const days: { date: string; bookings: number; completed: number; revenue: number }[] = [];
  const cursor = startOfDay(from);
  const end = startOfDay(to);
  for (let i = 0; i < 370 && cursor <= end; i++) {
    const key = dayKey(cursor);
    days.push({
      date: key,
      bookings: bookingRows.filter((b) => dayKey(b.createdAt) === key).length,
      completed: bookingRows.filter((b) => dayKey(b.createdAt) === key && b.status === 'COMPLETED').length,
      revenue: round2(paymentRows.filter((p) => p.paidAt && dayKey(p.paidAt) === key).reduce((s, p) => s + dec(p.amount), 0)),
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const totalBookings = bookingsByStatus.reduce((s, g) => s + g._count._all, 0);
  const completed = bookingsByStatus.find((g) => g.status === 'COMPLETED')?._count._all ?? 0;
  const cancelled = bookingsByStatus.find((g) => g.status === 'CANCELLED')?._count._all ?? 0;
  const paidTotal = round2(dec(paymentsAgg._sum.amount));

  res.json({
    data: {
      range: { from, to },
      summary: {
        totalBookings,
        completed,
        cancelled,
        completionRate: totalBookings > 0 ? Math.round((completed / totalBookings) * 100) : 0,
        cancellationRate: totalBookings > 0 ? Math.round((cancelled / totalBookings) * 100) : 0,
        grossRevenue: paidTotal,
        netRevenue: round2(paidTotal - dec(refundsAgg._sum.amount)),
        refunds: round2(dec(refundsAgg._sum.amount)),
        commission: round2(dec(commissionsAgg._sum.amount)),
        payoutsPaid: round2(dec(payoutsAgg._sum.amount)),
        averageBookingValue: totalBookings > 0 ? round2(paidTotal / (paymentsAgg._count._all || 1)) : 0,
        successfulPayments: paymentsAgg._count._all,
        averageRating: ratingAgg._avg.rating ? Number(ratingAgg._avg.rating.toFixed(2)) : null,
        newCustomers,
        newDrivers,
        newCompanies,
      },
      bookingsByStatus: bookingsByStatus.map((g) => ({ status: g.status, count: g._count._all })),
      bookingsByService: bookingsByService.map((g) => ({ serviceType: g.serviceType, count: g._count._all, value: round2(dec(g._sum.totalAmount)), average: round2(dec(g._avg.totalAmount)) })),
      bookingsByVehicle: bookingsByVehicle.map((g) => ({ vehicleCategory: g.vehicleCategory, count: g._count._all, value: round2(dec(g._sum.totalAmount)) })),
      topDrivers: topDrivers.map((t) => {
        const d = driverRows.find((x) => x.id === t.driverId);
        return { driverId: t.driverId, name: d ? `${d.user.firstName} ${d.user.lastName}` : 'Unknown', trips: t._count._all, grossValue: round2(dec(t._sum.totalAmount)), earnings: round2(dec(t._sum.providerEarning)) };
      }),
      topCompanies: topCompanies.map((t) => ({
        companyId: t.companyId, name: companyRows.find((c) => c.id === t.companyId)?.name ?? 'Unknown', trips: t._count._all, grossValue: round2(dec(t._sum.totalAmount)), earnings: round2(dec(t._sum.providerEarning)),
      })),
      daily: days,
    },
  });
});

router.get('/reports/export', async (req, res) => {
  const q = parseQuery(req, dateRangeSchema.extend({ type: z.enum(['bookings', 'payments', 'drivers', 'companies', 'payouts', 'refunds', 'transactions']).default('bookings') }));
  const { from, to } = parseRange(q.from, q.to);
  const range = { gte: from, lte: to };
  const stamp = `${from.toISOString().slice(0, 10)}_to_${to.toISOString().slice(0, 10)}`;

  if (q.type === 'bookings') {
    const rows = await prisma.booking.findMany({
      where: { createdAt: range },
      orderBy: { createdAt: 'asc' },
      include: { customer: { select: { firstName: true, lastName: true, phone: true } }, driver: { include: { user: { select: { firstName: true, lastName: true } } } }, company: { select: { name: true } } },
    });
    const csv = toCsv(
      ['Reference', 'Status', 'Service', 'Vehicle', 'Customer', 'Customer phone', 'Driver', 'Company', 'Pickup', 'Destination', 'Distance km', 'Subtotal', 'Discount', 'Tax', 'Total', 'Platform fee', 'Provider earning', 'Commission rate', 'Payment method', 'Payment status', 'Created at', 'Completed at', 'Cancelled at'],
      rows.map((b) => [b.reference, b.status, b.serviceType, b.vehicleCategory, `${b.customer.firstName} ${b.customer.lastName}`, b.customer.phone ?? '', b.driver ? `${b.driver.user.firstName} ${b.driver.user.lastName}` : '', b.company?.name ?? '', b.pickupLabel, b.destinationLabel, dec(b.distanceKm), dec(b.subtotal), dec(b.discountAmount), dec(b.taxAmount), dec(b.totalAmount), dec(b.platformFee), dec(b.providerEarning), dec(b.commissionRate), b.paymentMethod, b.paymentStatus, b.createdAt.toISOString(), b.completedAt?.toISOString() ?? '', b.cancelledAt?.toISOString() ?? '']),
    );
    sendCsv(res, `nexamove-bookings-${stamp}.csv`, csv);
    return;
  }
  if (q.type === 'payments') {
    const rows = await prisma.payment.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, include: { booking: { select: { reference: true } }, customer: { select: { firstName: true, lastName: true } } } });
    const csv = toCsv(
      ['Reference', 'Booking', 'Customer', 'Method', 'Provider', 'Status', 'Amount', 'Receipt', 'Phone', 'Failure reason', 'Paid at', 'Verified at', 'Created at'],
      rows.map((p) => [p.reference, p.booking.reference, `${p.customer.firstName} ${p.customer.lastName}`, p.method, p.provider, p.status, dec(p.amount), p.receiptNumber ?? '', p.phoneNumber ?? '', p.failureReason ?? '', p.paidAt?.toISOString() ?? '', p.verifiedAt?.toISOString() ?? '', p.createdAt.toISOString()]),
    );
    sendCsv(res, `nexamove-payments-${stamp}.csv`, csv);
    return;
  }
  if (q.type === 'drivers') {
    const rows = await prisma.driverProfile.findMany({ where: { createdAt: range, deletedAt: null }, orderBy: { createdAt: 'asc' }, include: { user: { select: { firstName: true, lastName: true, phone: true, email: true } }, company: { select: { name: true } }, availability: true } });
    const csv = toCsv(
      ['Driver ID', 'Name', 'Phone', 'Email', 'Company', 'Approval status', 'Licence number', 'Licence expiry', 'Rating', 'Rating count', 'Completed trips', 'Cancelled trips', 'Total offers', 'Accepted offers', 'Total earnings', 'Online', 'Created at'],
      rows.map((d) => [d.id, `${d.user.firstName} ${d.user.lastName}`, d.user.phone ?? '', d.user.email ?? '', d.company?.name ?? '', d.approvalStatus, d.licenseNumber, d.licenseExpiry.toISOString().slice(0, 10), dec(d.ratingAvg), d.ratingCount, d.completedTrips, d.cancelledTrips, d.totalOffers, d.acceptedOffers, dec(d.totalEarnings), d.availability?.isOnline ? 'YES' : 'NO', d.createdAt.toISOString()]),
    );
    sendCsv(res, `nexamove-drivers-${stamp}.csv`, csv);
    return;
  }
  if (q.type === 'companies') {
    const rows = await prisma.transportCompany.findMany({ where: { createdAt: range, deletedAt: null }, orderBy: { createdAt: 'asc' }, include: { owner: { select: { firstName: true, lastName: true, phone: true } }, _count: { select: { drivers: true, vehicles: true, bookings: true } } } });
    const csv = toCsv(
      ['Company ID', 'Name', 'Registration', 'Status', 'Email', 'Phone', 'Owner', 'Owner phone', 'Drivers', 'Vehicles', 'Bookings', 'Created at', 'Approved at'],
      rows.map((c) => [c.id, c.name, c.registrationNumber, c.status, c.email, c.phone, `${c.owner.firstName} ${c.owner.lastName}`, c.owner.phone ?? '', c._count.drivers, c._count.vehicles, c._count.bookings, c.createdAt.toISOString(), c.approvedAt?.toISOString() ?? '']),
    );
    sendCsv(res, `nexamove-companies-${stamp}.csv`, csv);
    return;
  }
  if (q.type === 'payouts') {
    const rows = await prisma.payout.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, include: PAYOUT_INCLUDE });
    const csv = toCsv(
      ['Reference', 'Payee type', 'Payee', 'Amount', 'Method', 'Destination', 'Status', 'Provider ref', 'Failure reason', 'Created at', 'Processed at'],
      rows.map((p) => [p.reference, p.payeeType, p.payeeType === 'DRIVER' && p.driver ? `${p.driver.user.firstName} ${p.driver.user.lastName}` : p.company?.name ?? '', dec(p.amount), p.method, p.destination ?? '', p.status, p.providerRef ?? '', p.failureReason ?? '', p.createdAt.toISOString(), p.processedAt?.toISOString() ?? '']),
    );
    sendCsv(res, `nexamove-payouts-${stamp}.csv`, csv);
    return;
  }
  if (q.type === 'refunds') {
    const rows = await prisma.refund.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, include: { booking: { select: { reference: true } }, payment: { select: { reference: true, method: true } } } });
    const csv = toCsv(
      ['Reference', 'Booking', 'Payment', 'Method', 'Amount', 'Status', 'Reason', 'Provider ref', 'Created at', 'Processed at'],
      rows.map((r) => [r.reference, r.booking.reference, r.payment.reference, r.payment.method, dec(r.amount), r.status, r.reason, r.providerRef ?? '', r.createdAt.toISOString(), r.processedAt?.toISOString() ?? '']),
    );
    sendCsv(res, `nexamove-refunds-${stamp}.csv`, csv);
    return;
  }
  const rows = await prisma.transaction.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, include: { booking: { select: { reference: true } }, user: { select: { firstName: true, lastName: true } } } });
  const csv = toCsv(
    ['Reference', 'Type', 'Direction', 'Amount', 'Currency', 'Booking', 'User', 'Description', 'Created at'],
    rows.map((t) => [t.reference, t.type, t.direction, dec(t.amount), t.currency, t.booking?.reference ?? '', t.user ? `${t.user.firstName} ${t.user.lastName}` : '', t.description, t.createdAt.toISOString()]),
  );
  sendCsv(res, `nexamove-transactions-${stamp}.csv`, csv);
});

// ===========================================================================
// Audit logs
// ===========================================================================

router.get('/audit-logs', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ action: z.string().trim().max(80).optional(), entityType: z.string().trim().max(60).optional(), actorId: z.string().optional() }));
  const where: Prisma.AuditLogWhereInput = {};
  if (q.action) where.action = { contains: q.action, mode: 'insensitive' };
  if (q.entityType) where.entityType = q.entityType;
  if (q.actorId) where.actorId = q.actorId;
  const result = await paginate(prisma.auditLog, {
    where,
    orderBy: { createdAt: 'desc' },
    include: { actor: { select: { id: true, firstName: true, lastName: true, role: true } } },
  }, q.page, q.limit);
  res.json({ data: result });
});

export default router;
