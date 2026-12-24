import { Router } from 'express';
import { z } from 'zod';
import { BookingStatus, DocumentStatus, Prisma, Role, TicketPriority, TicketStatus, UserStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticate, requireAdmin } from '../middleware/auth';
import { parseQuery, validate } from '../middleware/validate';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors';
import { addDays, D, dec, generateReference, isValidKenyanPhone, normalizePhone, round2, startOfDay } from '../lib/utils';
import { ACTIVE_BOOKING_STATUSES } from '../lib/constants';
import { hashPassword } from '../lib/password';
import { audit } from '../lib/audit';
import { getAllSettings, getSetting, setSetting } from '../lib/settings';
import { cancelBooking, getBookingForUser } from '../services/booking';
import { dispatchOfferToNextDriver, manualAssignDriver, runDispatchTick } from '../services/dispatch';
import { reconcileMpesaPayment } from '../services/payment';
import { emitToUser, emitToAdmins } from '../realtime/emitter';
import { notifyUser } from '../services/notify';
import { ticketInclude } from './support';

const router = Router();
router.use(authenticate, requireAdmin);

const ACTIVE = [...ACTIVE_BOOKING_STATUSES];
const SUPER_ADMIN_ONLY = (role: Role): void => {
  if (role !== Role.SUPER_ADMIN) throw forbidden('This action requires a super administrator');
};

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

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
// Dashboard
// ===========================================================================

router.get('/dashboard', async (_req, res) => {
  const now = new Date();
  const todayStart = startOfDay(now);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const freshCutoff = new Date(now.getTime() - 10 * 60_000);

  const [
    usersByRole, driversByStatus, vehiclesByStatus, companiesByStatus, bookingsByStatus,
    todayBookings, revenueToday, revenueMonth, revenueTotal, commissionToday, commissionMonth, commissionTotal,
    pendingPayoutAgg, availableDriverAgg, availableCompanyAgg, openDisputes, openTickets, urgentTickets,
    onlineDrivers, recentBookings, recentAudit, pendingDrivers, pendingVehicles, pendingCompanies, openDisputeRows, urgentTicketRows,
    bookingRows, paidRows, failedPayments, newUsersWeek,
  ] = await Promise.all([
    prisma.user.groupBy({ by: ['role'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.driverProfile.groupBy({ by: ['approvalStatus'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.vehicle.groupBy({ by: ['approvalStatus'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.transportCompany.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.booking.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.booking.count({ where: { createdAt: { gte: todayStart } } }),
    prisma.payment.aggregate({ where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, paidAt: { gte: todayStart } }, _sum: { amount: true } }),
    prisma.payment.aggregate({ where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, paidAt: { gte: monthStart } }, _sum: { amount: true } }),
    prisma.payment.aggregate({ where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } }, _sum: { amount: true } }),
    prisma.commission.aggregate({ where: { createdAt: { gte: todayStart } }, _sum: { amount: true } }),
    prisma.commission.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { amount: true } }),
    prisma.commission.aggregate({ _sum: { amount: true } }),
    prisma.payout.aggregate({ where: { status: { in: ['PENDING', 'PROCESSING'] } }, _sum: { amount: true } }),
    prisma.driverEarning.aggregate({ where: { status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.companyEarning.aggregate({ where: { status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.dispute.count({ where: { status: { in: ['OPEN', 'UNDER_REVIEW', 'ESCALATED'] } } }),
    prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'] } } }),
    prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] }, OR: [{ emergency: true }, { priority: 'URGENT' }] } }),
    prisma.driverAvailability.count({ where: { isOnline: true, lastHeartbeatAt: { gte: freshCutoff } } }),
    prisma.booking.findMany({
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { customer: { select: { firstName: true, lastName: true } }, driver: { include: { user: { select: { firstName: true, lastName: true } } } }, company: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 8, include: { actor: { select: { firstName: true, lastName: true, role: true } } } }),
    prisma.driverProfile.findMany({ where: { approvalStatus: 'PENDING', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 5, include: { user: { select: { firstName: true, lastName: true, phone: true } } } }),
    prisma.vehicle.findMany({ where: { approvalStatus: 'PENDING', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 5, include: { owner: { select: { firstName: true, lastName: true } }, company: { select: { name: true } } } }),
    prisma.transportCompany.findMany({ where: { status: 'PENDING', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 5 }),
    prisma.dispute.findMany({ where: { status: { in: ['OPEN', 'UNDER_REVIEW', 'ESCALATED'] } }, orderBy: { createdAt: 'asc' }, take: 5, include: { booking: { select: { reference: true } }, raisedBy: { select: { firstName: true, lastName: true } } } }),
    prisma.supportTicket.findMany({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] }, OR: [{ emergency: true }, { priority: 'URGENT' }] }, orderBy: { createdAt: 'asc' }, take: 5, include: { user: { select: { firstName: true, lastName: true } } } }),
    prisma.booking.findMany({ where: { createdAt: { gte: addDays(todayStart, -13) } }, select: { createdAt: true, totalAmount: true, status: true } }),
    prisma.payment.findMany({ where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, paidAt: { gte: addDays(todayStart, -13) } }, select: { paidAt: true, amount: true } }),
    prisma.payment.count({ where: { status: 'FAILED', createdAt: { gte: addDays(todayStart, -6) } } }),
    prisma.user.count({ where: { createdAt: { gte: addDays(todayStart, -6) }, deletedAt: null } }),
  ]);

  const countBy = (groups: { _count: { _all: number } }[]): number => groups.reduce((s, g) => s + g._count._all, 0);
  const statusCounts = (groups: { status: string; _count: { _all: number } }[]) => Object.fromEntries(groups.map((g) => [g.status, g._count._all]));

  const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
  const trend = Array.from({ length: 14 }, (_, i) => addDays(todayStart, i - 13)).map((day) => {
    const key = dayKey(day);
    const dayBookings = bookingRows.filter((b) => dayKey(b.createdAt) === key);
    const dayPaid = paidRows.filter((p) => p.paidAt && dayKey(p.paidAt) === key);
    return {
      date: key,
      bookings: dayBookings.length,
      completed: dayBookings.filter((b) => b.status === 'COMPLETED').length,
      revenue: round2(dayPaid.reduce((s, p) => s + dec(p.amount), 0)),
    };
  });

  const bookingCounts = statusCounts(bookingsByStatus as { status: string; _count: { _all: number } }[]);

  res.json({
    data: {
      users: {
        total: countBy(usersByRole),
        byRole: Object.fromEntries(usersByRole.map((g) => [g.role, g._count._all])),
        newThisWeek: newUsersWeek,
      },
      drivers: {
        total: countBy(driversByStatus),
        byStatus: Object.fromEntries(driversByStatus.map((g) => [g.approvalStatus, g._count._all])),
        onlineNow: onlineDrivers,
      },
      vehicles: {
        total: countBy(vehiclesByStatus),
        byStatus: Object.fromEntries(vehiclesByStatus.map((g) => [g.approvalStatus, g._count._all])),
      },
      companies: {
        total: countBy(companiesByStatus),
        byStatus: Object.fromEntries(companiesByStatus.map((g) => [g.status, g._count._all])),
      },
      bookings: {
        total: countBy(bookingsByStatus),
        today: todayBookings,
        active: (bookingCounts.DRIVER_ASSIGNED ?? 0) + (bookingCounts.DRIVER_ARRIVING ?? 0) + (bookingCounts.AT_PICKUP ?? 0) + (bookingCounts.LOADING ?? 0) + (bookingCounts.IN_TRANSIT ?? 0) + (bookingCounts.AT_DESTINATION ?? 0) + (bookingCounts.UNLOADING ?? 0),
        searching: bookingCounts.SEARCHING_FOR_DRIVER ?? 0,
        awaitingPayment: bookingCounts.PENDING_CONFIRMATION ?? 0,
        completed: bookingCounts.COMPLETED ?? 0,
        cancelled: bookingCounts.CANCELLED ?? 0,
        disputed: bookingCounts.DISPUTED ?? 0,
        byStatus: bookingCounts,
      },
      revenue: {
        today: round2(dec(revenueToday._sum.amount)),
        month: round2(dec(revenueMonth._sum.amount)),
        total: round2(dec(revenueTotal._sum.amount)),
        commissionToday: round2(dec(commissionToday._sum.amount)),
        commissionMonth: round2(dec(commissionMonth._sum.amount)),
        commissionTotal: round2(dec(commissionTotal._sum.amount)),
      },
      liabilities: {
        pendingPayouts: round2(dec(pendingPayoutAgg._sum.amount)),
        availableDriverEarnings: round2(dec(availableDriverAgg._sum.netAmount)),
        availableCompanyEarnings: round2(dec(availableCompanyAgg._sum.netAmount)),
      },
      paymentsFailedThisWeek: failedPayments,
      disputesOpen: openDisputes,
      ticketsOpen: openTickets,
      ticketsUrgent: urgentTickets,
      trend,
      queues: {
        pendingDrivers,
        pendingVehicles,
        pendingCompanies,
        openDisputes: openDisputeRows,
        urgentTickets: urgentTicketRows,
      },
      recentBookings: recentBookings.map((b) => ({
        id: b.id, reference: b.reference, status: b.status, serviceType: b.serviceType,
        pickupLabel: b.pickupLabel, destinationLabel: b.destinationLabel, totalAmount: dec(b.totalAmount),
        createdAt: b.createdAt, customerName: `${b.customer.firstName} ${b.customer.lastName}`,
        driverName: b.driver ? `${b.driver.user.firstName} ${b.driver.user.lastName}` : null, companyName: b.company?.name ?? null,
      })),
      recentAudit: recentAudit.map((a) => ({
        id: a.id, action: a.action, entityType: a.entityType, entityId: a.entityId, createdAt: a.createdAt,
        actorName: a.actor ? `${a.actor.firstName} ${a.actor.lastName}` : 'System', actorRole: a.actor?.role ?? a.actorRole,
      })),
    },
  });
});

// ===========================================================================
// Users
// ===========================================================================

const usersQuery = paginationSchema.extend({
  role: z.nativeEnum(Role).optional(),
  status: z.nativeEnum(UserStatus).optional(),
  search: z.string().trim().max(120).optional(),
});

router.get('/users', async (req, res) => {
  const q = parseQuery(req, usersQuery);
  const where: Prisma.UserWhereInput = {};
  if (q.role) where.role = q.role;
  if (q.status) where.status = q.status;
  if (q.search) {
    where.OR = [
      { firstName: { contains: q.search, mode: 'insensitive' } },
      { lastName: { contains: q.search, mode: 'insensitive' } },
      { email: { contains: q.search, mode: 'insensitive' } },
      { phone: { contains: q.search } },
    ];
  }
  const result = await paginate(prisma.user, {
    where,
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, firstName: true, lastName: true, email: true, phone: true, role: true, status: true, avatarUrl: true,
      phoneVerifiedAt: true, emailVerifiedAt: true, createdAt: true, updatedAt: true,
      driverProfile: { select: { id: true, approvalStatus: true, companyId: true, ratingAvg: true } },
      _count: { select: { bookingsAsCustomer: true, companyEmployees: true } },
    },
  }, q.page, q.limit);
  res.json({ data: result });
});

router.get('/users/:id', async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: String(req.params.id) },
    select: {
      id: true, firstName: true, lastName: true, email: true, phone: true, role: true, status: true, avatarUrl: true,
      phoneVerifiedAt: true, emailVerifiedAt: true, createdAt: true, updatedAt: true, emergencyContactName: true, emergencyContactPhone: true,
      customerProfile: true,
      driverProfile: { include: { company: { select: { id: true, name: true } }, availability: true, assignedVehicles: true, documents: { orderBy: { createdAt: 'desc' } } } },
      companyEmployees: { include: { company: { select: { id: true, name: true, status: true } } } },
      addresses: true,
    },
  });
  if (!user) throw notFound('User not found');
  const [bookingCount, spendAgg, recentBookings, recentAudit] = await Promise.all([
    prisma.booking.count({ where: { customerId: user.id } }),
    prisma.payment.aggregate({ where: { customerId: user.id, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } }, _sum: { amount: true } }),
    prisma.booking.findMany({ where: { customerId: user.id }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, reference: true, status: true, serviceType: true, pickupLabel: true, destinationLabel: true, totalAmount: true, createdAt: true } }),
    prisma.auditLog.findMany({ where: { entityId: user.id }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, action: true, entityType: true, createdAt: true } }),
  ]);
  res.json({
    data: {
      user,
      stats: { bookings: bookingCount, totalSpent: round2(dec(spendAgg._sum.amount)) },
      recentBookings: recentBookings.map((b) => ({ ...b, totalAmount: dec(b.totalAmount) })),
      recentAudit,
    },
  });
});

const createUserSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(160).optional(),
  phone: z
    .string()
    .trim()
    .transform(normalizePhone)
    .refine(isValidKenyanPhone, 'Enter a valid Kenyan phone number, e.g. 0712 345 678')
    .optional(),
  password: z.string().min(8).max(128).regex(/[A-Za-z]/).regex(/[0-9]/),
  role: z.enum(['ADMIN', 'SUPER_ADMIN', 'CUSTOMER']).default('CUSTOMER'),
});

router.post('/users', validate({ body: createUserSchema }), async (req, res) => {
  SUPER_ADMIN_ONLY(req.user!.role);
  const input = req.body as z.infer<typeof createUserSchema>;
  if (input.role !== 'CUSTOMER') SUPER_ADMIN_ONLY(req.user!.role);
  const existing = await prisma.user.findFirst({
    where: { OR: [...(input.email ? [{ email: input.email }] : []), ...(input.phone ? [{ phone: input.phone }] : [])] },
  });
  if (existing) throw conflict('A user with that email or phone already exists');
  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email ?? null,
      phone: input.phone ?? null,
      passwordHash,
      role: input.role as Role,
      status: UserStatus.ACTIVE,
      phoneVerifiedAt: input.phone ? new Date() : null,
      emailVerifiedAt: input.email ? new Date() : null,
      ...(input.role === 'CUSTOMER' ? { customerProfile: { create: {} } } : {}),
    },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, role: true, status: true, createdAt: true },
  });
  await audit({ action: 'ADMIN_USER_CREATED', entityType: 'User', entityId: user.id, metadata: { role: user.role, email: user.email, phone: user.phone }, req });
  res.status(201).json({ data: user });
});

const updateUserSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().toLowerCase().email().max(160).nullable().optional(),
  phone: z
    .string()
    .trim()
    .transform(normalizePhone)
    .refine(isValidKenyanPhone, 'Enter a valid Kenyan phone number, e.g. 0712 345 678')
    .nullable()
    .optional(),
});

router.patch('/users/:id', validate({ body: updateUserSchema }), async (req, res) => {
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!target) throw notFound('User not found');
  if ((target.role === Role.ADMIN || target.role === Role.SUPER_ADMIN) && req.user!.role !== Role.SUPER_ADMIN) {
    throw forbidden('Only a super administrator can modify administrator accounts');
  }
  const input = req.body as z.infer<typeof updateUserSchema>;
  if (input.email !== undefined && input.email !== null) {
    const taken = await prisma.user.findUnique({ where: { email: input.email } });
    if (taken && taken.id !== target.id) throw conflict('That email address is already in use');
  }
  if (input.phone !== undefined && input.phone !== null) {
    const taken = await prisma.user.findUnique({ where: { phone: input.phone } });
    if (taken && taken.id !== target.id) throw conflict('That phone number is already in use');
  }
  const updated = await prisma.user.update({
    where: { id: target.id },
    data: {
      ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
      ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
    },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, role: true, status: true },
  });
  await audit({ action: 'ADMIN_USER_UPDATED', entityType: 'User', entityId: target.id, metadata: { changes: Object.keys(input) }, req });
  res.json({ data: updated });
});

router.post('/users/:id/suspend', validate({ body: z.object({ reason: z.string().trim().max(300).optional() }) }), async (req, res) => {
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!target) throw notFound('User not found');
  if (target.id === req.user!.id) throw conflict('You cannot suspend your own account');
  if ((target.role === Role.ADMIN || target.role === Role.SUPER_ADMIN) && req.user!.role !== Role.SUPER_ADMIN) throw forbidden('Only a super administrator can suspend an administrator');
  const { reason } = req.body as { reason?: string };
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: target.id }, data: { status: UserStatus.SUSPENDED } });
    await tx.refreshToken.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } });
    const driver = await tx.driverProfile.findUnique({ where: { userId: target.id } });
    if (driver) {
      await tx.driverAvailability.updateMany({ where: { driverId: driver.id }, data: { isOnline: false, isAvailable: true } });
      await tx.dispatchOffer.updateMany({ where: { driverId: driver.id, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
    }
  });
  await audit({ action: 'ADMIN_USER_SUSPENDED', entityType: 'User', entityId: target.id, metadata: { reason: reason ?? null }, req });
  res.json({ data: { success: true } });
});

router.post('/users/:id/reactivate', async (req, res) => {
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!target) throw notFound('User not found');
  if ((target.role === Role.ADMIN || target.role === Role.SUPER_ADMIN) && req.user!.role !== Role.SUPER_ADMIN) throw forbidden('Only a super administrator can reactivate an administrator');
  const updated = await prisma.user.update({
    where: { id: target.id },
    data: { status: UserStatus.ACTIVE, phoneVerifiedAt: target.phoneVerifiedAt ?? (target.phone ? new Date() : null), deletedAt: null },
    select: { id: true, status: true },
  });
  await audit({ action: 'ADMIN_USER_REACTIVATED', entityType: 'User', entityId: target.id, req });
  res.json({ data: updated });
});

router.post('/users/:id/role', validate({ body: z.object({ role: z.enum(['CUSTOMER', 'ADMIN', 'SUPER_ADMIN']) }) }), async (req, res) => {
  SUPER_ADMIN_ONLY(req.user!.role);
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) }, include: { driverProfile: true, companyEmployees: { where: { status: 'ACTIVE' } }, _count: { select: { companiesOwned: true } } } });
  if (!target) throw notFound('User not found');
  if (target.id === req.user!.id) throw conflict('You cannot change your own role');
  const { role } = req.body as { role: 'CUSTOMER' | 'ADMIN' | 'SUPER_ADMIN' };
  if (role === 'CUSTOMER' && (target.driverProfile || target.companyEmployees.length > 0 || target._count.companiesOwned > 0)) {
    throw conflict('This user is linked to a driver profile or company. Remove those links before changing to a customer.');
  }
  const updated = await prisma.user.update({ where: { id: target.id }, data: { role: role as Role, ...(role === 'CUSTOMER' ? { status: target.status === UserStatus.PENDING_VERIFICATION ? UserStatus.ACTIVE : target.status } : {}) }, select: { id: true, role: true } });
  await audit({ action: 'ADMIN_USER_ROLE_CHANGED', entityType: 'User', entityId: target.id, metadata: { from: target.role, to: role }, req });
  res.json({ data: updated });
});

// ===========================================================================
// Drivers
// ===========================================================================

router.get('/drivers', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ status: z.enum(['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED']).optional(), search: z.string().trim().max(120).optional() }));
  const where: Prisma.DriverProfileWhereInput = { deletedAt: null };
  if (q.status) where.approvalStatus = q.status;
  if (q.search) {
    where.OR = [
      { licenseNumber: { contains: q.search, mode: 'insensitive' } },
      { user: { firstName: { contains: q.search, mode: 'insensitive' } } },
      { user: { lastName: { contains: q.search, mode: 'insensitive' } } },
      { user: { phone: { contains: q.search } } },
    ];
  }
  const result = await paginate(prisma.driverProfile, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, status: true, avatarUrl: true } },
      company: { select: { id: true, name: true } },
      availability: true,
      assignedVehicles: { where: { deletedAt: null }, select: { id: true, registrationNumber: true, make: true, model: true, category: true, approvalStatus: true } },
      _count: { select: { documents: true, bookings: true } },
    },
  }, q.page, q.limit);
  res.json({ data: result });
});

router.get('/drivers/:id', async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({
    where: { id: String(req.params.id) },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, status: true, avatarUrl: true, createdAt: true } },
      company: { select: { id: true, name: true, status: true } },
      availability: true,
      documents: { orderBy: { createdAt: 'desc' } },
      assignedVehicles: { where: { deletedAt: null }, include: { documents: { orderBy: { createdAt: 'desc' } }, categoryConfig: true } },
      approvedBy: { select: { id: true, firstName: true, lastName: true } },
      offers: { orderBy: { offeredAt: 'desc' }, take: 10, include: { booking: { select: { reference: true, status: true } } } },
    },
  });
  if (!driver || driver.deletedAt) throw notFound('Driver not found');
  const [bookings, earningsAgg, availableAgg, recentBookings] = await Promise.all([
    prisma.booking.groupBy({ by: ['status'], where: { driverId: driver.id }, _count: { _all: true } }),
    prisma.driverEarning.aggregate({ where: { driverId: driver.id, status: { not: 'REVERSED' } }, _sum: { netAmount: true } }),
    prisma.driverEarning.aggregate({ where: { driverId: driver.id, status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.booking.findMany({ where: { driverId: driver.id }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, reference: true, status: true, serviceType: true, totalAmount: true, providerEarning: true, createdAt: true } }),
  ]);
  res.json({
    data: {
      driver,
      stats: {
        bookingsByStatus: Object.fromEntries(bookings.map((b) => [b.status, b._count._all])),
        totalEarnings: round2(dec(earningsAgg._sum.netAmount)),
        availableEarnings: round2(dec(availableAgg._sum.netAmount)),
      },
      recentBookings: recentBookings.map((b) => ({ ...b, totalAmount: dec(b.totalAmount), providerEarning: dec(b.providerEarning) })),
    },
  });
});

router.post('/drivers/:id/approve', async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: String(req.params.id) }, include: { user: true } });
  if (!driver || driver.deletedAt) throw notFound('Driver not found');
  if (driver.approvalStatus === 'APPROVED') throw conflict('Driver is already approved');
  if (driver.licenseExpiry.getTime() <= Date.now()) throw unprocessable('Cannot approve a driver whose licence has expired');
  if (driver.user.status !== UserStatus.ACTIVE) throw unprocessable('The driver account is not active');
  const updated = await prisma.$transaction(async (tx) => {
    const d = await tx.driverProfile.update({ where: { id: driver.id }, data: { approvalStatus: 'APPROVED', approvedAt: new Date(), approvedById: req.user!.id, rejectionReason: null } });
    await tx.driverAvailability.upsert({ where: { driverId: driver.id }, create: { driverId: driver.id, isOnline: false, isAvailable: true, serviceAreas: [] }, update: {} });
    return d;
  });
  await audit({ action: 'DRIVER_APPROVED', entityType: 'DriverProfile', entityId: driver.id, req });
  void notifyUser({ userId: driver.userId, title: 'Driver account approved', body: 'Congratulations! Your NexaMove driver account has been approved. Add an approved vehicle and go online to start receiving bookings.', type: 'ACCOUNT_APPROVED', data: {} });
  res.json({ data: updated });
});

router.post('/drivers/:id/reject', validate({ body: z.object({ reason: z.string().trim().min(3).max(500) }) }), async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: String(req.params.id) } });
  if (!driver || driver.deletedAt) throw notFound('Driver not found');
  const { reason } = req.body as { reason: string };
  const updated = await prisma.$transaction(async (tx) => {
    await tx.driverAvailability.updateMany({ where: { driverId: driver.id }, data: { isOnline: false, isAvailable: true } });
    await tx.dispatchOffer.updateMany({ where: { driverId: driver.id, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
    return tx.driverProfile.update({ where: { id: driver.id }, data: { approvalStatus: 'REJECTED', rejectionReason: reason, approvedAt: null, approvedById: req.user!.id } });
  });
  await audit({ action: 'DRIVER_REJECTED', entityType: 'DriverProfile', entityId: driver.id, metadata: { reason }, req });
  void notifyUser({ userId: driver.userId, title: 'Driver application needs changes', body: `Your driver application was not approved: ${reason}`, type: 'ACCOUNT_REJECTED', data: {}, sms: true });
  res.json({ data: updated });
});

router.post('/drivers/:id/suspend', validate({ body: z.object({ reason: z.string().trim().max(500).optional() }) }), async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: String(req.params.id) } });
  if (!driver || driver.deletedAt) throw notFound('Driver not found');
  const active = await prisma.booking.count({ where: { driverId: driver.id, status: { in: [...ACTIVE, 'SEARCHING_FOR_DRIVER'] } } });
  if (active > 0) throw conflict('This driver has an active booking. Reassign the booking before suspending.');
  const { reason } = req.body as { reason?: string };
  const updated = await prisma.$transaction(async (tx) => {
    await tx.driverAvailability.updateMany({ where: { driverId: driver.id }, data: { isOnline: false, isAvailable: true } });
    await tx.dispatchOffer.updateMany({ where: { driverId: driver.id, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
    return tx.driverProfile.update({ where: { id: driver.id }, data: { approvalStatus: 'SUSPENDED', rejectionReason: reason ?? 'Suspended by NexaMove' } });
  });
  await audit({ action: 'DRIVER_SUSPENDED', entityType: 'DriverProfile', entityId: driver.id, metadata: { reason: reason ?? null }, req });
  res.json({ data: updated });
});

router.post('/drivers/:id/documents/:documentId/review', validate({ body: z.object({ decision: z.enum(['APPROVED', 'REJECTED']), reason: z.string().trim().max(300).optional() }) }), async (req, res) => {
  const doc = await prisma.driverDocument.findUnique({ where: { id: String(req.params.documentId) } });
  if (!doc || doc.driverId !== String(req.params.id)) throw notFound('Document not found');
  const { decision, reason } = req.body as { decision: 'APPROVED' | 'REJECTED'; reason?: string };
  if (decision === 'REJECTED' && !reason) throw unprocessable('A rejection reason is required');
  const updated = await prisma.driverDocument.update({
    where: { id: doc.id },
    data: { status: decision as DocumentStatus, reviewedById: req.user!.id, reviewedAt: new Date(), rejectionReason: decision === 'REJECTED' ? reason : null },
  });
  await audit({ action: `DRIVER_DOCUMENT_${decision}`, entityType: 'DriverDocument', entityId: doc.id, metadata: { driverId: doc.driverId, type: doc.type, reason: reason ?? null }, req });
  res.json({ data: updated });
});

// ===========================================================================
// Vehicles
// ===========================================================================

router.get('/vehicles', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']).optional(), search: z.string().trim().max(120).optional() }));
  const where: Prisma.VehicleWhereInput = { deletedAt: null };
  if (q.status) where.approvalStatus = q.status;
  if (q.search) {
    where.OR = [
      { registrationNumber: { contains: q.search, mode: 'insensitive' } },
      { make: { contains: q.search, mode: 'insensitive' } },
      { model: { contains: q.search, mode: 'insensitive' } },
      { owner: { firstName: { contains: q.search, mode: 'insensitive' } } },
      { owner: { lastName: { contains: q.search, mode: 'insensitive' } } },
    ];
  }
  const result = await paginate(prisma.vehicle, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      categoryConfig: true,
      owner: { select: { id: true, firstName: true, lastName: true, phone: true } },
      company: { select: { id: true, name: true } },
      assignedDriver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
      documents: { orderBy: { createdAt: 'desc' } },
    },
  }, q.page, q.limit);
  res.json({ data: result });
});

router.post('/vehicles/:id/approve', async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.id) } });
  if (!vehicle || vehicle.deletedAt) throw notFound('Vehicle not found');
  if (vehicle.approvalStatus === 'APPROVED') throw conflict('Vehicle is already approved');
  const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data: { approvalStatus: 'APPROVED', approvedAt: new Date(), approvedById: req.user!.id, rejectionReason: null, isAvailable: true } });
  await audit({ action: 'VEHICLE_APPROVED', entityType: 'Vehicle', entityId: vehicle.id, req });
  if (vehicle.ownerId) void notifyUser({ userId: vehicle.ownerId, title: 'Vehicle approved', body: `Your vehicle ${vehicle.make} ${vehicle.model} (${vehicle.registrationNumber}) has been approved and can now be used for bookings.`, type: 'ACCOUNT_APPROVED', data: {} });
  res.json({ data: updated });
});

router.post('/vehicles/:id/reject', validate({ body: z.object({ reason: z.string().trim().min(3).max(500) }) }), async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.id) } });
  if (!vehicle || vehicle.deletedAt) throw notFound('Vehicle not found');
  const { reason } = req.body as { reason: string };
  const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data: { approvalStatus: 'REJECTED', rejectionReason: reason, approvedAt: null, approvedById: req.user!.id, isAvailable: false } });
  await audit({ action: 'VEHICLE_REJECTED', entityType: 'Vehicle', entityId: vehicle.id, metadata: { reason }, req });
  if (vehicle.ownerId) void notifyUser({ userId: vehicle.ownerId, title: 'Vehicle needs changes', body: `Vehicle ${vehicle.registrationNumber} was not approved: ${reason}`, type: 'ACCOUNT_REJECTED', data: {}, sms: true });
  res.json({ data: updated });
});

router.post('/vehicles/:id/suspend', validate({ body: z.object({ reason: z.string().trim().max(500).optional() }) }), async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.id) } });
  if (!vehicle || vehicle.deletedAt) throw notFound('Vehicle not found');
  const active = await prisma.booking.count({ where: { vehicleId: vehicle.id, status: { in: [...ACTIVE, 'SEARCHING_FOR_DRIVER'] } } });
  if (active > 0) throw conflict('This vehicle is on an active booking and cannot be suspended right now.');
  const { reason } = req.body as { reason?: string };
  const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data: { approvalStatus: 'SUSPENDED', rejectionReason: reason ?? 'Suspended by NexaMove', isAvailable: false } });
  await audit({ action: 'VEHICLE_SUSPENDED', entityType: 'Vehicle', entityId: vehicle.id, metadata: { reason: reason ?? null }, req });
  res.json({ data: updated });
});

router.post('/vehicles/:id/documents/:documentId/review', validate({ body: z.object({ decision: z.enum(['APPROVED', 'REJECTED']), reason: z.string().trim().max(300).optional() }) }), async (req, res) => {
  const doc = await prisma.vehicleDocument.findUnique({ where: { id: String(req.params.documentId) } });
  if (!doc || doc.vehicleId !== String(req.params.id)) throw notFound('Document not found');
  const { decision, reason } = req.body as { decision: 'APPROVED' | 'REJECTED'; reason?: string };
  if (decision === 'REJECTED' && !reason) throw unprocessable('A rejection reason is required');
  const updated = await prisma.vehicleDocument.update({
    where: { id: doc.id },
    data: { status: decision as DocumentStatus, reviewedById: req.user!.id, reviewedAt: new Date(), rejectionReason: decision === 'REJECTED' ? reason : null },
  });
  await audit({ action: `VEHICLE_DOCUMENT_${decision}`, entityType: 'VehicleDocument', entityId: doc.id, metadata: { vehicleId: doc.vehicleId, type: doc.type }, req });
  res.json({ data: updated });
});

// ===========================================================================
// Companies
// ===========================================================================

router.get('/companies', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']).optional(), search: z.string().trim().max(120).optional() }));
  const where: Prisma.TransportCompanyWhereInput = { deletedAt: null };
  if (q.status) where.status = q.status;
  if (q.search) {
    where.OR = [
      { name: { contains: q.search, mode: 'insensitive' } },
      { registrationNumber: { contains: q.search, mode: 'insensitive' } },
      { email: { contains: q.search, mode: 'insensitive' } },
    ];
  }
  const result = await paginate(prisma.transportCompany, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      owner: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
      _count: { select: { drivers: true, vehicles: true, employees: true, bookings: true } },
    },
  }, q.page, q.limit);
  res.json({ data: result });
});

router.get('/companies/:id', async (req, res) => {
  const company = await prisma.transportCompany.findUnique({
    where: { id: String(req.params.id) },
    include: {
      owner: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
      employees: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } } } },
      drivers: { where: { deletedAt: null }, include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } }, availability: true } },
      vehicles: { where: { deletedAt: null }, include: { categoryConfig: true, assignedDriver: { include: { user: { select: { firstName: true, lastName: true } } } } } },
    },
  });
  if (!company || company.deletedAt) throw notFound('Company not found');
  const [bookingsByStatus, earningsAgg, availableAgg, paidAgg, recentBookings] = await Promise.all([
    prisma.booking.groupBy({ by: ['status'], where: { companyId: company.id }, _count: { _all: true } }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, status: { not: 'REVERSED' } }, _sum: { netAmount: true, grossAmount: true, commissionAmount: true } }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, status: 'PAID' }, _sum: { netAmount: true } }),
    prisma.booking.findMany({ where: { companyId: company.id }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, reference: true, status: true, serviceType: true, totalAmount: true, providerEarning: true, createdAt: true } }),
  ]);
  res.json({
    data: {
      company,
      stats: {
        bookingsByStatus: Object.fromEntries(bookingsByStatus.map((b) => [b.status, b._count._all])),
        grossEarnings: round2(dec(earningsAgg._sum.grossAmount)),
        netEarnings: round2(dec(earningsAgg._sum.netAmount)),
        commissionPaid: round2(dec(earningsAgg._sum.commissionAmount)),
        availableEarnings: round2(dec(availableAgg._sum.netAmount)),
        paidOut: round2(dec(paidAgg._sum.netAmount)),
      },
      recentBookings: recentBookings.map((b) => ({ ...b, totalAmount: dec(b.totalAmount), providerEarning: dec(b.providerEarning) })),
    },
  });
});

router.post('/companies/:id/approve', async (req, res) => {
  const company = await prisma.transportCompany.findUnique({ where: { id: String(req.params.id) } });
  if (!company || company.deletedAt) throw notFound('Company not found');
  if (company.status === 'APPROVED') throw conflict('Company is already approved');
  const updated = await prisma.transportCompany.update({ where: { id: company.id }, data: { status: 'APPROVED', approvedAt: new Date(), rejectionReason: null } });
  await audit({ action: 'COMPANY_APPROVED', entityType: 'TransportCompany', entityId: company.id, req });
  const staff = await prisma.companyEmployee.findMany({ where: { companyId: company.id, status: 'ACTIVE' }, select: { userId: true } });
  for (const s of staff) void notifyUser({ userId: s.userId, title: 'Company approved', body: `${company.name} has been approved on NexaMove. You can now add drivers and vehicles and start accepting bookings.`, type: 'ACCOUNT_APPROVED', data: {} });
  res.json({ data: updated });
});

router.post('/companies/:id/reject', validate({ body: z.object({ reason: z.string().trim().min(3).max(500) }) }), async (req, res) => {
  const company = await prisma.transportCompany.findUnique({ where: { id: String(req.params.id) } });
  if (!company || company.deletedAt) throw notFound('Company not found');
  const { reason } = req.body as { reason: string };
  const updated = await prisma.transportCompany.update({ where: { id: company.id }, data: { status: 'REJECTED', rejectionReason: reason, approvedAt: null } });
  await audit({ action: 'COMPANY_REJECTED', entityType: 'TransportCompany', entityId: company.id, metadata: { reason }, req });
  void notifyUser({ userId: company.ownerId, title: 'Company verification needs changes', body: `Your company ${company.name} was not approved: ${reason}`, type: 'ACCOUNT_REJECTED', data: {}, sms: true });
  res.json({ data: updated });
});

router.post('/companies/:id/suspend', validate({ body: z.object({ reason: z.string().trim().max(500).optional() }) }), async (req, res) => {
  const company = await prisma.transportCompany.findUnique({ where: { id: String(req.params.id) } });
  if (!company || company.deletedAt) throw notFound('Company not found');
  const active = await prisma.booking.count({ where: { companyId: company.id, status: { in: [...ACTIVE, 'SEARCHING_FOR_DRIVER'] } } });
  if (active > 0) throw conflict('This company has active bookings. Reassign or resolve them before suspending.');
  const { reason } = req.body as { reason?: string };
  const driverIds = (await prisma.driverProfile.findMany({ where: { companyId: company.id }, select: { id: true } })).map((d) => d.id);
  const updated = await prisma.$transaction(async (tx) => {
    if (driverIds.length) {
      await tx.driverAvailability.updateMany({ where: { driverId: { in: driverIds } }, data: { isOnline: false, isAvailable: true } });
      await tx.dispatchOffer.updateMany({ where: { driverId: { in: driverIds }, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
    }
    return tx.transportCompany.update({ where: { id: company.id }, data: { status: 'SUSPENDED', rejectionReason: reason ?? 'Suspended by NexaMove' } });
  });
  await audit({ action: 'COMPANY_SUSPENDED', entityType: 'TransportCompany', entityId: company.id, metadata: { reason: reason ?? null }, req });
  res.json({ data: updated });
});

// ===========================================================================
// Bookings
// ===========================================================================

router.get('/bookings', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({
    status: z.nativeEnum(BookingStatus).optional(),
    serviceType: z.string().optional(),
    paymentStatus: z.string().optional(),
    search: z.string().trim().max(120).optional(),
    companyId: z.string().optional(),
    driverId: z.string().optional(),
  }));
  const where: Prisma.BookingWhereInput = {};
  if (q.status) where.status = q.status;
  if (q.serviceType) where.serviceType = q.serviceType as Prisma.EnumServiceTypeFilter['equals'];
  if (q.paymentStatus) where.paymentStatus = q.paymentStatus as Prisma.EnumPaymentStatusFilter['equals'];
  if (q.companyId) where.companyId = q.companyId;
  if (q.driverId) where.driverId = q.driverId;
  if (q.search) {
    where.OR = [
      { reference: { contains: q.search, mode: 'insensitive' } },
      { pickupLabel: { contains: q.search, mode: 'insensitive' } },
      { destinationLabel: { contains: q.search, mode: 'insensitive' } },
      { customer: { firstName: { contains: q.search, mode: 'insensitive' } } },
      { customer: { lastName: { contains: q.search, mode: 'insensitive' } } },
      { customer: { phone: { contains: q.search } } },
    ];
  }
  const result = await paginate(prisma.booking, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      customer: { select: { id: true, firstName: true, lastName: true, phone: true } },
      driver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
      vehicle: { select: { make: true, model: true, registrationNumber: true } },
      company: { select: { id: true, name: true } },
    },
  }, q.page, q.limit);
  res.json({
    data: {
      items: result.items.map((b) => ({
        ...b, totalAmount: dec(b.totalAmount), providerEarning: dec(b.providerEarning), platformFee: dec(b.platformFee), distanceKm: dec(b.distanceKm),
      })),
      pagination: result.pagination,
    },
  });
});

router.get('/bookings/:id', async (req, res) => {
  const booking = await getBookingForUser(req.user!, String(req.params.id));
  res.json({ data: booking });
});

router.post('/bookings/:id/assign', validate({ body: z.object({ driverId: z.string().min(1), vehicleId: z.string().optional() }) }), async (req, res) => {
  const input = req.body as { driverId: string; vehicleId?: string };
  const result = await manualAssignDriver({ bookingId: String(req.params.id), driverId: input.driverId, vehicleId: input.vehicleId, actor: req.user! });
  await audit({ action: 'ADMIN_BOOKING_ASSIGNED', entityType: 'Booking', entityId: String(req.params.id), metadata: { driverId: input.driverId, vehicleId: input.vehicleId ?? null }, req });
  res.json({ data: result });
});

router.post('/bookings/:id/cancel', validate({ body: z.object({ reason: z.string().trim().min(3).max(500) }) }), async (req, res) => {
  const { reason } = req.body as { reason: string };
  const result = await cancelBooking(req.user!, String(req.params.id), reason);
  await audit({ action: 'ADMIN_BOOKING_CANCELLED', entityType: 'Booking', entityId: String(req.params.id), metadata: { reason }, req });
  res.json({ data: result });
});

router.post('/bookings/:id/redispatch', async (req, res) => {
  const bookingId = String(req.params.id);
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${bookingId})::bigint)`;
    const booking = await tx.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw notFound('Booking not found');
    if (booking.status === 'PENDING_CONFIRMATION') throw conflict('Booking is awaiting payment confirmation and cannot be dispatched yet');
    if (!['SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING'].includes(booking.status)) {
      throw conflict(`Booking cannot be re-dispatched while ${booking.status}`);
    }
    const now = new Date();
    await tx.dispatchOffer.updateMany({ where: { bookingId, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: now } });
    if (booking.driverId) {
      await tx.driverAssignment.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'REASSIGNED', endedAt: now } });
      await tx.driverAvailability.updateMany({ where: { driverId: booking.driverId }, data: { isAvailable: true } });
      if (booking.vehicleId) await tx.vehicle.update({ where: { id: booking.vehicleId }, data: { isAvailable: true } });
      const previous = await tx.driverProfile.findUnique({ where: { id: booking.driverId }, select: { userId: true } });
      if (previous) emitToUser(previous.userId, 'booking:unassigned', { bookingId });
    }
    await tx.booking.update({ where: { id: bookingId }, data: { status: 'SEARCHING_FOR_DRIVER', driverId: null, vehicleId: null, companyId: null, acceptedOfferId: null, nextDispatchAt: now } });
    await tx.bookingStatusHistory.create({ data: { bookingId, fromStatus: booking.status, toStatus: 'SEARCHING_FOR_DRIVER', actorId: req.user!.id, actorRole: 'ADMIN', note: 'Re-dispatched by administrator' } });
    return { previousStatus: booking.status };
  });
  const dispatched = await dispatchOfferToNextDriver(bookingId);
  await audit({ action: 'ADMIN_BOOKING_REDISPATCHED', entityType: 'Booking', entityId: bookingId, metadata: { previousStatus: outcome.previousStatus }, req });
  res.json({ data: { bookingId, status: 'SEARCHING_FOR_DRIVER', offerCreated: Boolean(dispatched) } });
});

router.post('/bookings/:id/payments/:paymentId/reconcile', async (req, res) => {
  const payment = await prisma.payment.findUnique({ where: { id: String(req.params.paymentId) } });
  if (!payment || payment.bookingId !== String(req.params.id)) throw notFound('Payment not found for this booking');
  const result = await reconcileMpesaPayment(req.user!, String(req.params.paymentId));
  await audit({ action: 'ADMIN_PAYMENT_RECONCILED', entityType: 'Payment', entityId: String(req.params.paymentId), metadata: { result: result.status }, req });
  res.json({ data: result });
});

// ===========================================================================
// Disputes
// ===========================================================================

router.get('/disputes', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ status: z.enum(['OPEN', 'UNDER_REVIEW', 'ESCALATED', 'RESOLVED', 'REJECTED']).optional() }));
  const where: Prisma.DisputeWhereInput = {};
  if (q.status) where.status = q.status;
  const result = await paginate(prisma.dispute, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      booking: { select: { id: true, reference: true, status: true, totalAmount: true, pickupLabel: true, destinationLabel: true, customerId: true } },
      raisedBy: { select: { id: true, firstName: true, lastName: true, phone: true, role: true } },
      resolvedBy: { select: { id: true, firstName: true, lastName: true } },
      refunds: true,
      _count: { select: { evidence: true } },
    },
  }, q.page, q.limit);
  res.json({
    data: {
      items: result.items.map((d) => ({ ...d, booking: { ...d.booking, totalAmount: dec(d.booking.totalAmount) }, refundAmount: d.refundAmount === null ? null : dec(d.refundAmount), refunds: (d.refunds as { amount: number | string }[]).map((r) => ({ ...r, amount: dec(r.amount) })) })),
      pagination: result.pagination,
    },
  });
});

router.get('/disputes/:id', async (req, res) => {
  const dispute = await prisma.dispute.findUnique({
    where: { id: String(req.params.id) },
    include: {
      booking: { include: { customer: { select: { id: true, firstName: true, lastName: true, phone: true } }, driver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } }, payments: { orderBy: { createdAt: 'desc' } }, photos: { orderBy: { createdAt: 'asc' } } } },
      raisedBy: { select: { id: true, firstName: true, lastName: true, phone: true, role: true } },
      resolvedBy: { select: { id: true, firstName: true, lastName: true } },
      evidence: { orderBy: { createdAt: 'asc' } },
      refunds: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!dispute) throw notFound('Dispute not found');
  res.json({
    data: {
      ...dispute,
      refundAmount: dispute.refundAmount === null ? null : dec(dispute.refundAmount),
      refunds: dispute.refunds.map((r) => ({ ...r, amount: dec(r.amount) })),
      booking: {
        ...dispute.booking,
        totalAmount: dec(dispute.booking.totalAmount),
        taxAmount: dec(dispute.booking.taxAmount),
        discountAmount: dec(dispute.booking.discountAmount),
        payments: dispute.booking.payments.map((p) => ({ ...p, amount: dec(p.amount) })),
      },
    },
  });
});

const disputeUpdateSchema = z.object({
  status: z.enum(['OPEN', 'UNDER_REVIEW', 'ESCALATED', 'RESOLVED', 'REJECTED']).optional(),
  resolutionNotes: z.string().trim().max(3000).optional(),
  refundAmount: z.number().min(0).max(10_000_000).optional(),
});

router.patch('/disputes/:id', validate({ body: disputeUpdateSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof disputeUpdateSchema>;
  const outcome = await prisma.$transaction(async (tx) => {
    const dispute = await tx.dispute.findUnique({ where: { id: String(req.params.id) }, include: { booking: true, refunds: true } });
    if (!dispute) throw notFound('Dispute not found');
    if (['RESOLVED', 'REJECTED'].includes(dispute.status)) throw conflict('This dispute is already closed');
    const finalStatus = input.status === 'RESOLVED' || input.status === 'REJECTED';
    if (finalStatus && !input.resolutionNotes && !dispute.resolutionNotes) throw unprocessable('Resolution notes are required when closing a dispute');
    const data: Prisma.DisputeUpdateInput = {};
    if (input.status) data.status = input.status;
    if (input.resolutionNotes !== undefined) data.resolutionNotes = input.resolutionNotes;
    if (finalStatus) {
      data.resolvedBy = { connect: { id: req.user!.id } };
      data.resolvedAt = new Date();
    }

    // Create a pending refund request when a refund amount is specified and not yet recorded.
    let refundCreated: { id: string; reference: string; amount: number } | null = null;
    if (input.refundAmount !== undefined && input.refundAmount > 0) {
      const existingPending = dispute.refunds.filter((r) => !['REJECTED', 'FAILED'].includes(r.status));
      const alreadyAccounted = existingPending.reduce((s, r) => s + dec(r.amount), 0);
      const delta = round2(input.refundAmount - alreadyAccounted);
      if (delta > 0) {
        const payment = await tx.payment.findFirst({
          where: { bookingId: dispute.bookingId, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] } },
          orderBy: { createdAt: 'desc' },
        });
        if (!payment) throw unprocessable('This booking has no verified payment available to refund');
        const completedOthers = await tx.refund.aggregate({ where: { paymentId: payment.id, status: 'COMPLETED' }, _sum: { amount: true } });
        const pendingOthers = await tx.refund.aggregate({ where: { paymentId: payment.id, status: { in: ['PENDING', 'APPROVED', 'PROCESSING'] } }, _sum: { amount: true } });
        const capacity = round2(dec(payment.amount) - dec(completedOthers._sum.amount) - dec(pendingOthers._sum.amount));
        if (delta > capacity + 0.01) throw unprocessable(`Refund exceeds the refundable balance of KES ${capacity.toLocaleString('en-KE')} on the original payment`);
        const refund = await tx.refund.create({
          data: {
            reference: generateReference('RFD', 4),
            paymentId: payment.id,
            bookingId: dispute.bookingId,
            disputeId: dispute.id,
            amount: D(delta),
            reason: `Dispute ${dispute.reference}: ${input.resolutionNotes ?? dispute.resolutionNotes ?? 'Resolution refund'}`.slice(0, 500),
            status: 'PENDING',
            requestedById: req.user!.id,
          },
        });
        refundCreated = { id: refund.id, reference: refund.reference, amount: delta };
      }
      data.refundAmount = D(input.refundAmount);
    }
    const updated = await tx.dispute.update({ where: { id: dispute.id }, data, include: { refunds: true, booking: { select: { customerId: true, reference: true, status: true, completedAt: true } } } });

    // Restore the booking from DISPUTED to a terminal state once the dispute is closed.
    let bookingRestored: BookingStatus | null = null;
    if (finalStatus && dispute.booking.status === 'DISPUTED') {
      bookingRestored = dispute.booking.completedAt ? 'COMPLETED' : 'CANCELLED';
      await tx.booking.update({ where: { id: dispute.bookingId }, data: { status: bookingRestored } });
      await tx.bookingStatusHistory.create({
        data: { bookingId: dispute.bookingId, fromStatus: 'DISPUTED', toStatus: bookingRestored, actorId: req.user!.id, actorRole: 'ADMIN', note: `Dispute ${dispute.reference} ${input.status === 'REJECTED' ? 'rejected' : 'resolved'}` },
      });
    }
    return { updated, refundCreated, bookingRestored, customerId: dispute.booking.customerId };
  });

  await audit({ action: 'ADMIN_DISPUTE_UPDATED', entityType: 'Dispute', entityId: String(req.params.id), metadata: { status: outcome.updated.status, refundCreated: outcome.refundCreated?.reference ?? null }, req });
  void notifyUser({
    userId: outcome.customerId,
    title: outcome.updated.status === 'RESOLVED' ? 'Dispute resolved' : outcome.updated.status === 'REJECTED' ? 'Dispute closed' : 'Dispute update',
    body: `Dispute ${outcome.updated.reference} is now ${outcome.updated.status.replace('_', ' ').toLowerCase()}.${outcome.updated.resolutionNotes ? ` ${outcome.updated.resolutionNotes.slice(0, 220)}` : ''}`,
    type: 'DISPUTE_UPDATE',
    data: { disputeId: outcome.updated.id, bookingId: outcome.updated.bookingId },
  });
  if (outcome.refundCreated) emitToAdmins('refund:new', outcome.refundCreated);
  res.json({
    data: {
      dispute: { ...outcome.updated, refundAmount: outcome.updated.refundAmount === null ? null : dec(outcome.updated.refundAmount), refunds: outcome.updated.refunds.map((r) => ({ ...r, amount: dec(r.amount) })) },
      refundCreated: outcome.refundCreated,
      bookingStatus: outcome.bookingRestored,
    },
  });
});

// ===========================================================================
// Support tickets
// ===========================================================================

router.get('/support/tickets', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({
    status: z.nativeEnum(TicketStatus).optional(),
    priority: z.nativeEnum(TicketPriority).optional(),
    search: z.string().trim().max(120).optional(),
  }));
  const where: Prisma.SupportTicketWhereInput = {};
  if (q.status) where.status = q.status;
  if (q.priority) where.priority = q.priority;
  if (q.search) {
    where.OR = [
      { reference: { contains: q.search, mode: 'insensitive' } },
      { subject: { contains: q.search, mode: 'insensitive' } },
      { user: { firstName: { contains: q.search, mode: 'insensitive' } } },
      { user: { lastName: { contains: q.search, mode: 'insensitive' } } },
    ];
  }
  const result = await paginate(prisma.supportTicket, {
    where,
    orderBy: [{ emergency: 'desc' }, { priority: 'desc' }, { updatedAt: 'desc' }],
    include: { user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, role: true } }, booking: { select: { id: true, reference: true, status: true } }, assignedTo: { select: { id: true, firstName: true, lastName: true } }, _count: { select: { messages: true } } },
  }, q.page, q.limit);
  res.json({ data: result });
});

router.get('/support/tickets/:id', async (req, res) => {
  const ticket = await prisma.supportTicket.findUnique({ where: { id: String(req.params.id) }, include: ticketInclude });
  if (!ticket) throw notFound('Support ticket not found');
  res.json({ data: ticket });
});

router.post('/support/tickets/:id/messages', validate({ body: z.object({ body: z.string().trim().min(1).max(4000) }) }), async (req, res) => {
  const ticket = await prisma.supportTicket.findUnique({ where: { id: String(req.params.id) } });
  if (!ticket) throw notFound('Support ticket not found');
  if (ticket.status === 'CLOSED') throw conflict('Closed tickets cannot receive new messages');
  const { body } = req.body as { body: string };
  const [message] = await prisma.$transaction([
    prisma.supportMessage.create({ data: { ticketId: ticket.id, senderId: req.user!.id, body, isStaff: true }, include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } } }),
    prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: ticket.status === 'OPEN' ? 'IN_PROGRESS' : 'WAITING_CUSTOMER', assignedToId: ticket.assignedToId ?? req.user!.id } }),
  ]);
  emitToUser(ticket.userId, 'support:reply', { ticketId: ticket.id, reference: ticket.reference });
  void notifyUser({ userId: ticket.userId, title: `Support replied to ${ticket.reference}`, body: body.slice(0, 180), type: 'SUPPORT_REPLY', data: { ticketId: ticket.id } });
  res.status(201).json({ data: message });
});

router.patch('/support/tickets/:id', validate({ body: z.object({ status: z.nativeEnum(TicketStatus).optional(), priority: z.nativeEnum(TicketPriority).optional(), assignedToId: z.string().nullable().optional() }) }), async (req, res) => {
  const ticket = await prisma.supportTicket.findUnique({ where: { id: String(req.params.id) } });
  if (!ticket) throw notFound('Support ticket not found');
  const input = req.body as { status?: TicketStatus; priority?: TicketPriority; assignedToId?: string | null };
  const closing = input.status === 'RESOLVED' || input.status === 'CLOSED';
  const updated = await prisma.supportTicket.update({
    where: { id: ticket.id },
    data: {
      ...(input.status ? { status: input.status } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.assignedToId !== undefined ? { assignedToId: input.assignedToId } : {}),
      ...(closing ? { resolvedAt: new Date() } : input.status ? { resolvedAt: null } : {}),
    },
    include: ticketInclude,
  });
  if (closing) {
    void notifyUser({ userId: ticket.userId, title: `Ticket ${ticket.reference} ${input.status === 'RESOLVED' ? 'resolved' : 'closed'}`, body: `Your support ticket "${ticket.subject}" has been marked ${input.status?.toLowerCase()}. Thank you for using NexaMove.`, type: 'SUPPORT_UPDATE', data: { ticketId: ticket.id }, sms: input.status === 'RESOLVED' });
  }
  res.json({ data: updated });
});

// ===========================================================================
// Dispatch control
// ===========================================================================

router.post('/dispatch/tick', async (req, res) => {
  const result = await runDispatchTick();
  res.json({ data: result });
});

// ===========================================================================
// Settings, help articles, reviews
// ===========================================================================

router.get('/settings', async (_req, res) => {
  res.json({ data: await getAllSettings() });
});

router.put('/settings/:key', validate({ body: z.object({ value: z.record(z.unknown()) }) }), async (req, res) => {
  const key = String(req.params.key);
  const { value } = req.body as { value: Record<string, unknown> };
  if (!/^[a-z0-9_]{2,50}$/.test(key)) throw unprocessable('Invalid setting key');
  const current = await getSetting<Record<string, unknown>>(key);
  // Merge with existing values so partial updates are safe and unknown keys are rejected.
  const unknownKeys = Object.keys(value).filter((k) => !(k in current));
  if (unknownKeys.length && Object.keys(current).length > 0) throw unprocessable(`Unknown setting keys: ${unknownKeys.join(', ')}`);
  const merged = { ...current, ...value };
  await setSetting(key, merged, { updatedById: req.user!.id, category: key });
  await audit({ action: 'SETTING_UPDATED', entityType: 'SystemSetting', entityId: key, metadata: { keys: Object.keys(value) }, req });
  res.json({ data: { key, value: merged } });
});

const helpSchema = z.object({
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/, 'Slug may contain lowercase letters, numbers and dashes only'),
  title: z.string().trim().min(3).max(160),
  category: z.string().trim().min(2).max(60),
  body: z.string().trim().min(10).max(20000),
  sortOrder: z.number().int().min(0).max(999).default(0),
  isPublished: z.boolean().default(true),
});

router.get('/help-articles', async (_req, res) => {
  const articles = await prisma.helpArticle.findMany({ orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }] });
  res.json({ data: articles });
});

router.post('/help-articles', validate({ body: helpSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof helpSchema>;
  if (await prisma.helpArticle.findUnique({ where: { slug: input.slug } })) throw conflict('An article with this slug already exists');
  const article = await prisma.helpArticle.create({ data: input });
  res.status(201).json({ data: article });
});

router.patch('/help-articles/:id', validate({ body: helpSchema.partial() }), async (req, res) => {
  const existing = await prisma.helpArticle.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) throw notFound('Article not found');
  const input = req.body as Partial<z.infer<typeof helpSchema>>;
  if (input.slug && input.slug !== existing.slug) {
    const taken = await prisma.helpArticle.findUnique({ where: { slug: input.slug } });
    if (taken) throw conflict('An article with this slug already exists');
  }
  const updated = await prisma.helpArticle.update({ where: { id: existing.id }, data: input });
  res.json({ data: updated });
});

router.delete('/help-articles/:id', async (req, res) => {
  const existing = await prisma.helpArticle.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) throw notFound('Article not found');
  await prisma.helpArticle.delete({ where: { id: existing.id } });
  res.json({ data: { success: true } });
});

router.get('/reviews', async (req, res) => {
  const q = parseQuery(req, paginationSchema.extend({ direction: z.enum(['CUSTOMER_TO_DRIVER', 'DRIVER_TO_CUSTOMER']).optional(), minRating: z.coerce.number().int().min(1).max(5).optional() }));
  const where: Prisma.ReviewWhereInput = {};
  if (q.direction) where.direction = q.direction;
  if (q.minRating) where.rating = { gte: q.minRating };
  const result = await paginate(prisma.review, {
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      author: { select: { id: true, firstName: true, lastName: true, role: true } },
      subject: { select: { id: true, firstName: true, lastName: true, role: true } },
      booking: { select: { id: true, reference: true, serviceType: true } },
    },
  }, q.page, q.limit);
  res.json({ data: result });
});

export default router;
