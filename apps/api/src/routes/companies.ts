import { Router, Request } from 'express';
import { z } from 'zod';
import { Prisma, Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AuthUser, authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors';
import { addDays, dec, isValidKenyanPhone, normalizePhone, round2, slugify, startOfDay, toCsv } from '../lib/utils';
import { assertCompanyPermission, COMPANY_PERMISSIONS, COMPANY_ROLES, hasCompanyPermission, type CompanyPermission } from '../lib/permissions';
import { ACTIVE_BOOKING_STATUSES } from '../lib/constants';
import { getBookingDetail, presentBooking } from '../services/booking';
import { listDispatchPool, manualAssignDriver } from '../services/dispatch';
import { createPayout } from '../services/payout';
import { audit } from '../lib/audit';

const router = Router();
router.use(authenticate);

const ACTIVE = [...ACTIVE_BOOKING_STATUSES];

type Membership = AuthUser['companyMemberships'][number];

async function assertCompanyAccess(user: AuthUser, companyId: string, permission: CompanyPermission) {
  const membership = user.companyMemberships.find((m) => m.companyId === companyId && m.status === 'ACTIVE');
  if (!membership) throw forbidden('You do not belong to this company');
  assertCompanyPermission(membership, permission);
  const company = await prisma.transportCompany.findUnique({ where: { id: companyId } });
  if (!company || company.deletedAt) throw notFound('Company not found');
  return { company, membership };
}

function requireApprovedCompany(status: string): void {
  if (status !== 'APPROVED') {
    throw forbidden('Your company must be approved by NexaMove before performing this action. Check your verification status under Company profile.');
  }
}

const phoneField = z
  .string()
  .trim()
  .transform(normalizePhone)
  .refine(isValidKenyanPhone, 'Enter a valid Kenyan phone number, e.g. 0712 345 678');

// ---------------------------------------------------------------------------
// Registration & membership
// ---------------------------------------------------------------------------

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  registrationNumber: z.string().trim().min(4).max(40),
  email: z.string().trim().toLowerCase().email().max(160),
  phone: phoneField,
  address: z.string().trim().max(250).optional(),
  description: z.string().trim().max(1500).optional(),
});

router.post('/register', validate({ body: registerSchema }), async (req, res) => {
  const user = req.user!;
  const input = req.body as z.infer<typeof registerSchema>;
  const owned = await prisma.transportCompany.findFirst({ where: { ownerId: user.id, deletedAt: null } });
  if (owned) throw conflict('You already own a registered company');
  if (user.driverProfile) throw forbidden('Driver accounts cannot register a transport company. Use a separate account.');
  const existingReg = await prisma.transportCompany.findUnique({ where: { registrationNumber: input.registrationNumber.toUpperCase() } });
  if (existingReg) throw conflict('A company with this registration number already exists');
  let baseSlug = slugify(input.name) || 'company';
  let slug = baseSlug;
  let suffix = 1;
  while (await prisma.transportCompany.findUnique({ where: { slug } })) {
    slug = `${baseSlug}-${suffix++}`;
  }
  const company = await prisma.$transaction(async (tx) => {
    const created = await tx.transportCompany.create({
      data: {
        name: input.name,
        slug,
        registrationNumber: input.registrationNumber.toUpperCase(),
        email: input.email,
        phone: input.phone,
        address: input.address ?? null,
        description: input.description ?? null,
        ownerId: user.id,
        status: 'PENDING',
      },
    });
    await tx.companyEmployee.create({ data: { companyId: created.id, userId: user.id, role: Role.COMPANY_OWNER, title: 'Owner', permissions: [...COMPANY_PERMISSIONS], status: 'ACTIVE' } });
    await tx.user.update({ where: { id: user.id }, data: { role: Role.COMPANY_OWNER } });
    return created;
  });
  await audit({ actorId: user.id, actorRole: user.role, action: 'COMPANY_REGISTERED', entityType: 'TransportCompany', entityId: company.id, req });
  res.status(201).json({
    data: {
      company,
      message: 'Company registered. Our team will review your details. You can set up your fleet while awaiting approval.',
    },
  });
});

router.get('/mine', async (req, res) => {
  const user = req.user!;
  const memberships = user.companyMemberships.filter((m) => m.status === 'ACTIVE');
  const companies = await prisma.transportCompany.findMany({
    where: { id: { in: memberships.map((m) => m.companyId) }, deletedAt: null },
    select: { id: true, name: true, slug: true, status: true, logoUrl: true, registrationNumber: true },
  });
  res.json({
    data: companies.map((c) => {
      const m = memberships.find((x) => x.companyId === c.id) as Membership;
      return { ...c, membership: { role: m.role, title: null, permissions: m.permissions }, effectivePermissions: COMPANY_PERMISSIONS.filter((p) => hasCompanyPermission(m, p)) };
    }),
  });
});

function currentCompanyId(req: Request): string {
  return String(req.params.companyId);
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

router.get('/:companyId', async (req, res) => {
  const user = req.user!;
  const companyId = currentCompanyId(req);
  const { company, membership } = await assertCompanyAccess(user, companyId, 'company.view');
  const now = new Date();
  const todayStart = startOfDay(now);

  const [driverCount, vehicleCount, activeBookings, completedBookings, totalBookings, availableEarnings, pendingPayout, paidOut, recentBookings, trendRows, topDrivers] = await Promise.all([
    prisma.driverProfile.count({ where: { companyId, deletedAt: null } }),
    prisma.vehicle.count({ where: { companyId, deletedAt: null } }),
    prisma.booking.count({ where: { companyId, status: { in: ACTIVE } } }),
    prisma.booking.count({ where: { companyId, status: 'COMPLETED' } }),
    prisma.booking.count({ where: { companyId } }),
    prisma.companyEarning.aggregate({ where: { companyId, status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.companyEarning.aggregate({ where: { companyId, status: 'AVAILABLE', payoutId: { not: null } }, _sum: { netAmount: true } }),
    prisma.companyEarning.aggregate({ where: { companyId, status: 'PAID' }, _sum: { netAmount: true } }),
    prisma.booking.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: 6,
      include: { customer: { select: { firstName: true, lastName: true } }, driver: { include: { user: { select: { firstName: true, lastName: true } } } } },
    }),
    prisma.companyEarning.findMany({ where: { companyId, status: { not: 'REVERSED' }, createdAt: { gte: addDays(todayStart, -29) } }, select: { netAmount: true, createdAt: true } }),
    prisma.booking.groupBy({ by: ['driverId'], where: { companyId, status: 'COMPLETED', driverId: { not: null } }, _count: { _all: true }, _sum: { providerEarning: true }, orderBy: { _count: { driverId: 'desc' } }, take: 5 }),
  ]);

  const driverIds = topDrivers.map((t) => t.driverId).filter((v): v is string => Boolean(v));
  const driverRows = driverIds.length
    ? await prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, include: { user: { select: { firstName: true, lastName: true } } } })
    : [];

  const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
  const daily = new Map<string, number>();
  for (const row of trendRows) daily.set(dayKey(row.createdAt), round2((daily.get(dayKey(row.createdAt)) ?? 0) + dec(row.netAmount)));
  const revenueTrend = Array.from({ length: 14 }, (_, i) => {
    const day = addDays(todayStart, i - 13);
    return { date: dayKey(day), revenue: daily.get(dayKey(day)) ?? 0 };
  });

  res.json({
    data: {
      company,
      membership: { role: membership.role, effectivePermissions: COMPANY_PERMISSIONS.filter((p) => hasCompanyPermission(membership, p)) },
      stats: {
        drivers: driverCount,
        vehicles: vehicleCount,
        activeBookings,
        completedBookings,
        totalBookings,
        availableEarnings: round2(dec(availableEarnings._sum.netAmount)),
        pendingPayout: round2(dec(pendingPayout._sum.netAmount)),
        paidOut: round2(dec(paidOut._sum.netAmount)),
      },
      recentBookings: recentBookings.map((b) => ({
        id: b.id,
        reference: b.reference,
        status: b.status,
        serviceType: b.serviceType,
        pickupLabel: b.pickupLabel,
        destinationLabel: b.destinationLabel,
        totalAmount: dec(b.totalAmount),
        providerEarning: dec(b.providerEarning),
        createdAt: b.createdAt,
        customerName: `${b.customer.firstName} ${b.customer.lastName}`,
        driverName: b.driver ? `${b.driver.user.firstName} ${b.driver.user.lastName}` : null,
      })),
      revenueTrend,
      topDrivers: topDrivers.map((t) => {
        const d = driverRows.find((x) => x.id === t.driverId);
        return {
          driverId: t.driverId,
          name: d ? `${d.user.firstName} ${d.user.lastName}` : 'Unassigned',
          trips: t._count._all,
          earnings: round2(dec(t._sum.providerEarning)),
        };
      }),
    },
  });
});

const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().toLowerCase().email().max(160).optional(),
  phone: phoneField.optional(),
  address: z.string().trim().max(250).nullable().optional(),
  description: z.string().trim().max(1500).nullable().optional(),
  logoUrl: z.string().trim().url().max(500).nullable().optional(),
});

router.patch('/:companyId', validate({ body: updateCompanySchema }), async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'company.manage');
  const input = req.body as z.infer<typeof updateCompanySchema>;
  const updated = await prisma.transportCompany.update({
    where: { id: company.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
    },
  });
  await audit({ actorId: req.user!.id, actorRole: req.user!.role, action: 'COMPANY_UPDATED', entityType: 'TransportCompany', entityId: company.id, metadata: { changes: Object.keys(input) }, req });
  res.json({ data: updated });
});

// ---------------------------------------------------------------------------
// Drivers
// ---------------------------------------------------------------------------

router.get('/:companyId/drivers', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'drivers.view');
  const drivers = await prisma.driverProfile.findMany({
    where: { companyId: company.id, deletedAt: null },
    orderBy: { createdAt: 'desc' },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, avatarUrl: true, status: true } },
      availability: true,
      assignedVehicles: { where: { deletedAt: null }, select: { id: true, registrationNumber: true, make: true, model: true, category: true, approvalStatus: true } },
    },
  });
  // Attach live booking counts in one grouped query.
  const activeCounts = await prisma.booking.groupBy({ by: ['driverId'], where: { companyId: company.id, driverId: { in: drivers.map((d) => d.id) }, status: { in: ACTIVE } }, _count: { _all: true } });
  res.json({
    data: drivers.map((d) => ({
      ...d,
      activeBookings: activeCounts.find((c) => c.driverId === d.id)?._count._all ?? 0,
    })),
  });
});

router.post('/:companyId/drivers', validate({ body: z.object({ phone: phoneField }) }), async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'drivers.manage');
  requireApprovedCompany(company.status);
  const { phone } = req.body as { phone: string };
  const target = await prisma.user.findUnique({ where: { phone }, include: { driverProfile: true } });
  if (!target || !target.driverProfile) throw notFound('No driver account with that phone number was found. Ask the driver to register a driver account first.');
  if (target.driverProfile.companyId === company.id) throw conflict('This driver already belongs to your company');
  if (target.driverProfile.companyId) throw conflict('This driver already belongs to another transport company');
  const active = await prisma.booking.count({ where: { driverId: target.driverProfile.id, status: { in: ACTIVE } } });
  if (active > 0) throw conflict('This driver has an active booking with another operator and cannot be moved');
  if (!['PENDING', 'APPROVED'].includes(target.driverProfile.approvalStatus)) throw unprocessable('This driver account is not in good standing');
  await prisma.$transaction(async (tx) => {
    await tx.driverProfile.update({ where: { id: target.driverProfile!.id }, data: { companyId: company.id } });
    // Any personal vehicles the driver registered now belong to the company fleet and need company approval.
    await tx.vehicle.updateMany({ where: { ownerId: target.id, companyId: null, deletedAt: null }, data: { companyId: company.id, approvalStatus: 'PENDING', approvedAt: null, approvedById: null } });
    await tx.companyEmployee.upsert({
      where: { companyId_userId: { companyId: company.id, userId: target.id } },
      create: { companyId: company.id, userId: target.id, role: Role.DRIVER, title: 'Driver', permissions: [], status: 'ACTIVE' },
      update: { status: 'ACTIVE', role: Role.DRIVER },
    });
    if (target.role === Role.CUSTOMER) await tx.user.update({ where: { id: target.id }, data: { role: Role.DRIVER } });
  });
  await audit({ actorId: req.user!.id, actorRole: req.user!.role, action: 'COMPANY_DRIVER_ADDED', entityType: 'DriverProfile', entityId: target.driverProfile.id, metadata: { companyId: company.id }, req });
  res.status(201).json({ data: { success: true, driverId: target.driverProfile.id } });
});

router.delete('/:companyId/drivers/:driverId', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'drivers.manage');
  const driver = await prisma.driverProfile.findUnique({ where: { id: String(req.params.driverId) } });
  if (!driver || driver.companyId !== company.id || driver.deletedAt) throw notFound('Driver not found in your company');
  const active = await prisma.booking.count({ where: { driverId: driver.id, status: { in: [...ACTIVE, 'SEARCHING_FOR_DRIVER'] } } });
  if (active > 0) throw conflict('This driver has an active or pending booking. Reassign the booking before removing the driver.');
  await prisma.$transaction(async (tx) => {
    await tx.vehicle.updateMany({ where: { companyId: company.id, assignedDriverId: driver.id }, data: { assignedDriverId: null, isAvailable: false, approvalStatus: 'PENDING', approvedAt: null, approvedById: null } });
    await tx.driverAvailability.updateMany({ where: { driverId: driver.id }, data: { isOnline: false, isAvailable: true } });
    await tx.driverProfile.update({ where: { id: driver.id }, data: { companyId: null } });
    await tx.companyEmployee.updateMany({ where: { companyId: company.id, userId: driver.userId }, data: { status: 'REMOVED' } });
  });
  await audit({ actorId: req.user!.id, actorRole: req.user!.role, action: 'COMPANY_DRIVER_REMOVED', entityType: 'DriverProfile', entityId: driver.id, metadata: { companyId: company.id }, req });
  res.json({ data: { success: true } });
});

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

const vehicleCategories = [
  'MOTORCYCLE', 'TUK_TUK', 'PICKUP', 'SMALL_VAN', 'PANEL_VAN', 'CANTER', 'LIGHT_TRUCK', 'MEDIUM_TRUCK',
  'HEAVY_TRUCK', 'FLATBED_TRUCK', 'REFRIGERATED_TRUCK', 'MOVING_VEHICLE', 'PASSENGER_VEHICLE',
] as const;

const vehicleSchema = z.object({
  category: z.enum(vehicleCategories),
  registrationNumber: z.string().trim().min(4).max(20),
  make: z.string().trim().min(2).max(50),
  model: z.string().trim().min(1).max(60),
  year: z.number().int().min(1980).max(new Date().getFullYear() + 1),
  color: z.string().trim().max(30).optional(),
  maxLoadKg: z.number().min(0).max(60000).optional(),
  lengthCm: z.number().int().min(0).max(3000).optional(),
  widthCm: z.number().int().min(0).max(1000).optional(),
  heightCm: z.number().int().min(0).max(1000).optional(),
  passengerCapacity: z.number().int().min(0).max(60).optional(),
  assignedDriverId: z.string().nullable().optional(),
  insuranceProvider: z.string().trim().max(100).optional(),
  insurancePolicyNumber: z.string().trim().max(60).optional(),
  insuranceExpiry: z.string().datetime().optional(),
  inspectionExpiry: z.string().datetime().optional(),
});

const parseDate = (value: string | undefined, field: string): Date | undefined => {
  if (!value) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw unprocessable(`${field} is not a valid date`);
  return d;
};

router.get('/:companyId/vehicles', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'fleet.view');
  const vehicles = await prisma.vehicle.findMany({
    where: { companyId: company.id, deletedAt: null },
    orderBy: { createdAt: 'desc' },
    include: {
      categoryConfig: true,
      assignedDriver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
      documents: { orderBy: { createdAt: 'desc' } },
    },
  });
  res.json({ data: vehicles });
});

router.post('/:companyId/vehicles', validate({ body: vehicleSchema }), async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'fleet.manage');
  requireApprovedCompany(company.status);
  const input = req.body as z.infer<typeof vehicleSchema>;
  const config = await prisma.vehicleCategoryConfig.findUnique({ where: { code: input.category } });
  if (!config) throw unprocessable('Unknown vehicle category');
  const registrationNumber = input.registrationNumber.toUpperCase().replace(/\s+/g, '');
  if (await prisma.vehicle.findUnique({ where: { registrationNumber } })) throw conflict('A vehicle with this registration number is already registered');
  if (input.assignedDriverId) {
    const driver = await prisma.driverProfile.findUnique({ where: { id: input.assignedDriverId } });
    if (!driver || driver.companyId !== company.id) throw unprocessable('Selected driver does not belong to your company');
  }
  const vehicle = await prisma.vehicle.create({
    data: {
      companyId: company.id,
      ownerId: req.user!.id,
      assignedDriverId: input.assignedDriverId ?? null,
      category: input.category,
      registrationNumber,
      make: input.make,
      model: input.model,
      year: input.year,
      color: input.color ?? null,
      maxLoadKg: input.maxLoadKg ?? dec(config.maxWeightKg),
      lengthCm: input.lengthCm ?? config.lengthCm,
      widthCm: input.widthCm ?? config.widthCm,
      heightCm: input.heightCm ?? config.heightCm,
      passengerCapacity: input.passengerCapacity ?? config.maxPassengers,
      insuranceProvider: input.insuranceProvider ?? null,
      insurancePolicyNumber: input.insurancePolicyNumber ?? null,
      insuranceExpiry: parseDate(input.insuranceExpiry, 'insuranceExpiry') ?? null,
      inspectionExpiry: parseDate(input.inspectionExpiry, 'inspectionExpiry') ?? null,
      approvalStatus: 'PENDING',
    },
    include: { categoryConfig: true },
  });
  await audit({ actorId: req.user!.id, actorRole: req.user!.role, action: 'COMPANY_VEHICLE_ADDED', entityType: 'Vehicle', entityId: vehicle.id, metadata: { companyId: company.id }, req });
  res.status(201).json({ data: vehicle });
});

router.patch('/:companyId/vehicles/:vehicleId', validate({ body: vehicleSchema.partial() }), async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'fleet.manage');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.vehicleId) } });
  if (!vehicle || vehicle.deletedAt || vehicle.companyId !== company.id) throw notFound('Vehicle not found in your fleet');
  const input = req.body as z.infer<ReturnType<typeof vehicleSchema.partial>>;
  const data: Prisma.VehicleUncheckedUpdateInput = {};
  let requiresReview = false;
  if (input.registrationNumber !== undefined) {
    const reg = input.registrationNumber.toUpperCase().replace(/\s+/g, '');
    if (reg !== vehicle.registrationNumber) {
      if (await prisma.vehicle.findUnique({ where: { registrationNumber: reg } })) throw conflict('A vehicle with this registration number is already registered');
      data.registrationNumber = reg;
      requiresReview = true;
    }
  }
  if (input.category !== undefined && input.category !== vehicle.category) {
    const config = await prisma.vehicleCategoryConfig.findUnique({ where: { code: input.category } });
    if (!config) throw unprocessable('Unknown vehicle category');
    data.category = input.category;
    if (input.maxLoadKg === undefined) data.maxLoadKg = dec(config.maxWeightKg);
    if (input.lengthCm === undefined) data.lengthCm = config.lengthCm;
    if (input.widthCm === undefined) data.widthCm = config.widthCm;
    if (input.heightCm === undefined) data.heightCm = config.heightCm;
    if (input.passengerCapacity === undefined) data.passengerCapacity = config.maxPassengers;
    requiresReview = true;
  }
  if (input.assignedDriverId !== undefined) {
    if (input.assignedDriverId === null) data.assignedDriverId = null;
    else {
      const driver = await prisma.driverProfile.findUnique({ where: { id: input.assignedDriverId } });
      if (!driver || driver.companyId !== company.id) throw unprocessable('Selected driver does not belong to your company');
      data.assignedDriverId = driver.id;
    }
  }
  if (input.maxLoadKg !== undefined) {
    data.maxLoadKg = input.maxLoadKg;
    if (input.maxLoadKg !== dec(vehicle.maxLoadKg)) requiresReview = true;
  }
  if (input.make !== undefined) data.make = input.make;
  if (input.model !== undefined) data.model = input.model;
  if (input.year !== undefined) data.year = input.year;
  if (input.color !== undefined) data.color = input.color;
  if (input.lengthCm !== undefined) data.lengthCm = input.lengthCm;
  if (input.widthCm !== undefined) data.widthCm = input.widthCm;
  if (input.heightCm !== undefined) data.heightCm = input.heightCm;
  if (input.passengerCapacity !== undefined) data.passengerCapacity = input.passengerCapacity;
  if (input.insuranceProvider !== undefined) data.insuranceProvider = input.insuranceProvider;
  if (input.insurancePolicyNumber !== undefined) data.insurancePolicyNumber = input.insurancePolicyNumber;
  if (input.insuranceExpiry !== undefined) data.insuranceExpiry = parseDate(input.insuranceExpiry, 'insuranceExpiry');
  if (input.inspectionExpiry !== undefined) data.inspectionExpiry = parseDate(input.inspectionExpiry, 'inspectionExpiry');
  if (requiresReview) {
    data.approvalStatus = 'PENDING';
    data.approvedAt = null;
    data.approvedById = null;
    data.rejectionReason = null;
  }
  const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data, include: { categoryConfig: true, assignedDriver: { include: { user: { select: { id: true, firstName: true, lastName: true } } } } } });
  res.json({ data: updated });
});

router.post('/:companyId/vehicles/:vehicleId/assign', validate({ body: z.object({ driverId: z.string().nullable() }) }), async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'fleet.manage');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.vehicleId) } });
  if (!vehicle || vehicle.deletedAt || vehicle.companyId !== company.id) throw notFound('Vehicle not found in your fleet');
  const { driverId } = req.body as { driverId: string | null };
  const active = await prisma.booking.findFirst({ where: { vehicleId: vehicle.id, status: { in: [...ACTIVE, 'SEARCHING_FOR_DRIVER'] } } });
  if (active) throw conflict('This vehicle is currently on an active booking and cannot be reassigned');
  if (driverId) {
    const driver = await prisma.driverProfile.findUnique({ where: { id: driverId } });
    if (!driver || driver.companyId !== company.id || driver.deletedAt) throw unprocessable('Selected driver does not belong to your company');
  }
  const updated = await prisma.vehicle.update({
    where: { id: vehicle.id },
    data: { assignedDriverId: driverId, isAvailable: true },
    include: { assignedDriver: { include: { user: { select: { id: true, firstName: true, lastName: true } } } } },
  });
  res.json({ data: updated });
});

router.delete('/:companyId/vehicles/:vehicleId', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'fleet.manage');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.vehicleId) } });
  if (!vehicle || vehicle.deletedAt || vehicle.companyId !== company.id) throw notFound('Vehicle not found in your fleet');
  const active = await prisma.booking.findFirst({ where: { vehicleId: vehicle.id, status: { in: [...ACTIVE, 'SEARCHING_FOR_DRIVER'] } } });
  if (active) throw conflict('This vehicle is assigned to an active booking and cannot be removed');
  await prisma.vehicle.update({ where: { id: vehicle.id }, data: { deletedAt: new Date(), assignedDriverId: null, isAvailable: false } });
  res.json({ data: { success: true } });
});

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

const staffRoles = [Role.FLEET_MANAGER, Role.DISPATCHER, Role.ACCOUNTANT] as const;

router.get('/:companyId/staff', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'company.view');
  const staff = await prisma.companyEmployee.findMany({
    where: { companyId: company.id, role: { in: [...COMPANY_ROLES] } },
    orderBy: { createdAt: 'asc' },
    include: { user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, avatarUrl: true, status: true } } },
  });
  res.json({ data: staff });
});

router.post(
  '/:companyId/staff',
  validate({
    body: z.object({
      phone: phoneField,
      role: z.enum(['FLEET_MANAGER', 'DISPATCHER', 'ACCOUNTANT', 'COMPANY_OWNER']),
      title: z.string().trim().max(80).optional(),
    }),
  }),
  async (req, res) => {
    const { company, membership } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'staff.manage');
    const input = req.body as { phone: string; role: 'FLEET_MANAGER' | 'DISPATCHER' | 'ACCOUNTANT' | 'COMPANY_OWNER'; title?: string };
    if (input.role === 'COMPANY_OWNER' && membership.role !== 'COMPANY_OWNER' && req.user!.role !== Role.SUPER_ADMIN) {
      throw forbidden('Only the company owner can appoint another owner');
    }
    const target = await prisma.user.findUnique({ where: { phone: input.phone }, include: { driverProfile: true, companyEmployees: true } });
    if (!target) throw notFound('No NexaMove account uses that phone number. Ask your team member to register first.');
    if (target.role === Role.ADMIN || target.role === Role.SUPER_ADMIN) throw forbidden('Administrator accounts cannot be added as company staff');
    if (target.driverProfile) throw unprocessable('Driver accounts are managed under Drivers, not staff');
    const existing = target.companyEmployees.find((e) => e.companyId === company.id);
    if (existing && existing.status === 'ACTIVE') throw conflict('This person is already a member of your company');
    const employee = await prisma.$transaction(async (tx) => {
      const created = existing
        ? await tx.companyEmployee.update({ where: { id: existing.id }, data: { role: input.role, title: input.title ?? null, status: 'ACTIVE' } })
        : await tx.companyEmployee.create({ data: { companyId: company.id, userId: target.id, role: input.role, title: input.title ?? null, permissions: [], status: 'ACTIVE' } });
      if (target.role === Role.CUSTOMER) await tx.user.update({ where: { id: target.id }, data: { role: input.role } });
      return created;
    });
    await audit({ actorId: req.user!.id, actorRole: req.user!.role, action: 'COMPANY_STAFF_ADDED', entityType: 'CompanyEmployee', entityId: employee.id, metadata: { companyId: company.id, role: input.role }, req });
    res.status(201).json({ data: employee });
  },
);

router.patch(
  '/:companyId/staff/:employeeId',
  validate({
    body: z.object({
      role: z.enum(['FLEET_MANAGER', 'DISPATCHER', 'ACCOUNTANT', 'COMPANY_OWNER']).optional(),
      title: z.string().trim().max(80).nullable().optional(),
      permissions: z.array(z.enum(COMPANY_PERMISSIONS)).max(COMPANY_PERMISSIONS.length).optional(),
      status: z.enum(['ACTIVE', 'SUSPENDED', 'REMOVED']).optional(),
    }),
  }),
  async (req, res) => {
    const { company, membership } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'staff.manage');
    const employee = await prisma.companyEmployee.findUnique({ where: { id: String(req.params.employeeId) }, include: { user: true } });
    if (!employee || employee.companyId !== company.id) throw notFound('Staff member not found');
    if (employee.role === Role.COMPANY_OWNER && membership.role !== 'COMPANY_OWNER' && req.user!.role !== Role.SUPER_ADMIN) {
      throw forbidden('Only a company owner can modify owner accounts');
    }
    const input = req.body as { role?: 'FLEET_MANAGER' | 'DISPATCHER' | 'ACCOUNTANT' | 'COMPANY_OWNER'; title?: string | null; permissions?: string[]; status?: 'ACTIVE' | 'SUSPENDED' | 'REMOVED' };
    if (input.role === 'COMPANY_OWNER' && membership.role !== 'COMPANY_OWNER' && req.user!.role !== Role.SUPER_ADMIN) {
      throw forbidden('Only the company owner can appoint another owner');
    }
    if (employee.userId === req.user!.id && input.status && input.status !== 'ACTIVE') throw conflict('You cannot suspend or remove yourself');
    const updated = await prisma.companyEmployee.update({
      where: { id: employee.id },
      data: {
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });
    res.json({ data: updated });
  },
);

router.delete('/:companyId/staff/:employeeId', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'staff.manage');
  const employee = await prisma.companyEmployee.findUnique({ where: { id: String(req.params.employeeId) }, include: { user: true } });
  if (!employee || employee.companyId !== company.id) throw notFound('Staff member not found');
  if (employee.role === Role.COMPANY_OWNER) throw conflict('The company owner cannot be removed');
  if (employee.userId === req.user!.id) throw conflict('You cannot remove yourself');
  await prisma.$transaction(async (tx) => {
    await tx.companyEmployee.delete({ where: { id: employee.id } });
  });
  const user = await prisma.user.findUnique({ where: { id: employee.userId }, include: { driverProfile: true, companyEmployees: { where: { status: 'ACTIVE' } } } });
  if (user && COMPANY_ROLES.includes(user.role) && !user.driverProfile && user.companyEmployees.length === 0) {
    await prisma.user.update({ where: { id: user.id }, data: { role: Role.CUSTOMER } });
  }
  res.json({ data: { success: true } });
});

// ---------------------------------------------------------------------------
// Bookings & dispatch
// ---------------------------------------------------------------------------

router.get('/:companyId/bookings', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'bookings.view');
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50) || 50));
  const where: Prisma.BookingWhereInput = { companyId: company.id };
  if (status === 'ACTIVE') where.status = { in: ACTIVE };
  else if (status && status !== 'ALL') where.status = status as Prisma.EnumBookingStatusFilter['equals'];
  if (search) {
    where.OR = [{ reference: { contains: search, mode: 'insensitive' } }, { pickupLabel: { contains: search, mode: 'insensitive' } }, { destinationLabel: { contains: search, mode: 'insensitive' } }];
  }
  const bookings = await prisma.booking.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      customer: { select: { firstName: true, lastName: true, phone: true } },
      driver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
      vehicle: { select: { id: true, make: true, model: true, registrationNumber: true } },
    },
  });
  res.json({
    data: bookings.map((b) => ({
      id: b.id,
      reference: b.reference,
      status: b.status,
      serviceType: b.serviceType,
      vehicleCategory: b.vehicleCategory,
      pickupLabel: b.pickupLabel,
      pickupAddress: b.pickupAddress,
      destinationLabel: b.destinationLabel,
      destinationAddress: b.destinationAddress,
      distanceKm: dec(b.distanceKm),
      totalAmount: dec(b.totalAmount),
      providerEarning: dec(b.providerEarning),
      paymentMethod: b.paymentMethod,
      paymentStatus: b.paymentStatus,
      isScheduled: b.isScheduled,
      scheduledAt: b.scheduledAt,
      createdAt: b.createdAt,
      completedAt: b.completedAt,
      customerName: `${b.customer.firstName} ${b.customer.lastName}`,
      customerPhone: b.customer.phone,
      driver: b.driver ? { id: b.driver.id, name: `${b.driver.user.firstName} ${b.driver.user.lastName}`, phone: b.driver.user.phone } : null,
      vehicle: b.vehicle,
    })),
  });
});

router.get('/:companyId/dispatch-pool', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'bookings.view');
  const pool = await listDispatchPool(company.id);
  res.json({ data: pool });
});

router.post('/:companyId/bookings/:bookingId/assign', validate({ body: z.object({ driverId: z.string().min(1), vehicleId: z.string().optional() }) }), async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'bookings.assign');
  requireApprovedCompany(company.status);
  const input = req.body as { driverId: string; vehicleId?: string };
  const booking = await prisma.booking.findUnique({ where: { id: String(req.params.bookingId) } });
  if (!booking) throw notFound('Booking not found');
  if (booking.companyId && booking.companyId !== company.id) throw forbidden('This booking is assigned to another transport company');
  const driver = await prisma.driverProfile.findUnique({ where: { id: input.driverId } });
  if (!driver || driver.companyId !== company.id) throw forbidden('You can only assign drivers from your own company');
  const result = await manualAssignDriver({ bookingId: String(req.params.bookingId), driverId: input.driverId, vehicleId: input.vehicleId, actor: req.user!, companyId: company.id });
  await audit({ actorId: req.user!.id, actorRole: req.user!.role, action: 'COMPANY_BOOKING_ASSIGNED', entityType: 'Booking', entityId: String(req.params.bookingId), metadata: { companyId: company.id, driverId: input.driverId }, req });
  res.json({ data: result });
});

router.get('/:companyId/bookings/:bookingId', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'bookings.view');
  const booking = await getBookingDetail(String(req.params.bookingId));
  if (booking.companyId !== company.id) throw forbidden('This booking does not belong to your company');
  res.json({ data: presentBooking(booking, req.user!) });
});

// ---------------------------------------------------------------------------
// Live fleet
// ---------------------------------------------------------------------------

router.get('/:companyId/live', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'fleet.track');
  const drivers = await prisma.driverProfile.findMany({
    where: { companyId: company.id, deletedAt: null },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, phone: true } },
      availability: true,
      assignedVehicles: { where: { deletedAt: null }, select: { id: true, registrationNumber: true, make: true, model: true, category: true, approvalStatus: true } },
    },
  });
  const activeBookings = await prisma.booking.findMany({
    where: { companyId: company.id, status: { in: ACTIVE } },
    include: { customer: { select: { firstName: true, lastName: true } }, vehicle: { select: { registrationNumber: true, make: true, model: true } } },
  });
  const freshCutoff = Date.now() - 10 * 60_000;
  res.json({
    data: drivers.map((d) => {
      const booking = activeBookings.find((b) => b.driverId === d.id) ?? null;
      const fresh = d.lastLocationAt && d.lastLocationAt.getTime() >= freshCutoff;
      return {
        id: d.id,
        userId: d.user.id,
        name: `${d.user.firstName} ${d.user.lastName}`,
        phone: d.user.phone,
        approvalStatus: d.approvalStatus,
        ratingAvg: dec(d.ratingAvg),
        isOnline: d.availability?.isOnline ?? false,
        isAvailable: d.availability?.isAvailable ?? false,
        lastHeartbeatAt: d.availability?.lastHeartbeatAt ?? null,
        location: fresh && d.lastLat !== null && d.lastLng !== null ? { lat: Number(d.lastLat), lng: Number(d.lastLng), recordedAt: d.lastLocationAt } : null,
        vehicles: d.assignedVehicles,
        activeBooking: booking
          ? {
              id: booking.id,
              reference: booking.reference,
              status: booking.status,
              pickupLabel: booking.pickupLabel,
              pickupLat: Number(booking.pickupLat),
              pickupLng: Number(booking.pickupLng),
              destinationLabel: booking.destinationLabel,
              destinationLat: Number(booking.destinationLat),
              destinationLng: Number(booking.destinationLng),
              routePolyline: booking.routePolyline,
              customerName: `${booking.customer.firstName} ${booking.customer.lastName}`,
              vehicle: booking.vehicle,
            }
          : null,
      };
    }),
  });
});

// ---------------------------------------------------------------------------
// Earnings, payouts, reports
// ---------------------------------------------------------------------------

router.get('/:companyId/earnings', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'earnings.view');
  const [earnings, payouts, available, pendingPayout, paidOut, total] = await Promise.all([
    prisma.companyEarning.findMany({
      where: { companyId: company.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        booking: { select: { id: true, reference: true, serviceType: true, pickupLabel: true, destinationLabel: true, completedAt: true } },
        payout: { select: { id: true, reference: true, status: true, processedAt: true } },
      },
    }),
    prisma.payout.findMany({ where: { companyId: company.id }, orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, status: 'AVAILABLE', payoutId: { not: null } }, _sum: { netAmount: true } }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, status: 'PAID' }, _sum: { netAmount: true } }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, status: { not: 'REVERSED' } }, _sum: { netAmount: true, grossAmount: true, commissionAmount: true } }),
  ]);
  res.json({
    data: {
      summary: {
        available: round2(dec(available._sum.netAmount)),
        pendingPayout: round2(dec(pendingPayout._sum.netAmount)),
        paidOut: round2(dec(paidOut._sum.netAmount)),
        totalNet: round2(dec(total._sum.netAmount)),
        totalGross: round2(dec(total._sum.grossAmount)),
        totalCommission: round2(dec(total._sum.commissionAmount)),
      },
      earnings,
      payouts,
      payoutDetails: { method: 'MPESA', destination: company.phone },
    },
  });
});

router.post(
  '/:companyId/payouts',
  validate({ body: z.object({ method: z.enum(['MPESA', 'BANK']).default('MPESA'), destination: z.string().trim().max(60).optional() }) }),
  async (req, res) => {
    const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'company.manage');
    requireApprovedCompany(company.status);
    const input = req.body as { method: 'MPESA' | 'BANK'; destination?: string };
    const payout = await createPayout(req.user!, { payeeType: 'COMPANY', companyId: company.id, method: input.method, destination: input.destination });
    await audit({ actorId: req.user!.id, actorRole: req.user!.role, action: 'COMPANY_PAYOUT_REQUESTED', entityType: 'Payout', entityId: payout.id, metadata: { companyId: company.id, amount: dec(payout.amount) }, req });
    res.status(201).json({ data: payout });
  },
);

router.get('/:companyId/reports', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'reports.view');
  const now = new Date();
  const from = req.query.from ? new Date(String(req.query.from)) : addDays(startOfDay(now), -29);
  const to = req.query.to ? new Date(String(req.query.to)) : now;
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw badRequest('Invalid date range');
  const range = { gte: from, lte: to };

  const [statusGroups, serviceGroups, topDrivers, ratingAgg, earningsAgg, dailyRows, dailyBookings, commissionAgg] = await Promise.all([
    prisma.booking.groupBy({ by: ['status'], where: { companyId: company.id, createdAt: range }, _count: { _all: true } }),
    prisma.booking.groupBy({ by: ['serviceType'], where: { companyId: company.id, createdAt: range }, _count: { _all: true }, _sum: { totalAmount: true } }),
    prisma.booking.groupBy({ by: ['driverId'], where: { companyId: company.id, status: 'COMPLETED', driverId: { not: null }, createdAt: range }, _count: { _all: true }, _sum: { providerEarning: true }, orderBy: { _count: { driverId: 'desc' } }, take: 10 }),
    prisma.review.aggregate({ where: { booking: { companyId: company.id }, direction: 'CUSTOMER_TO_DRIVER' }, _avg: { rating: true }, _count: { _all: true } }),
    prisma.companyEarning.aggregate({ where: { companyId: company.id, createdAt: range, status: { not: 'REVERSED' } }, _sum: { netAmount: true, grossAmount: true, commissionAmount: true } }),
    prisma.companyEarning.findMany({ where: { companyId: company.id, createdAt: range, status: { not: 'REVERSED' } }, select: { netAmount: true, createdAt: true } }),
    prisma.booking.findMany({ where: { companyId: company.id, createdAt: range }, select: { createdAt: true } }),
    prisma.commission.aggregate({ where: { booking: { companyId: company.id }, createdAt: range }, _sum: { amount: true } }),
  ]);

  const driverIds = topDrivers.map((t) => t.driverId).filter((v): v is string => Boolean(v));
  const driverRows = driverIds.length ? await prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, include: { user: { select: { firstName: true, lastName: true } } } }) : [];

  const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
  const days: { date: string; revenue: number; bookings: number }[] = [];
  const cursor = startOfDay(from);
  const end = startOfDay(to);
  const revenueByDay = new Map<string, number>();
  for (const row of dailyRows) revenueByDay.set(dayKey(row.createdAt), round2((revenueByDay.get(dayKey(row.createdAt)) ?? 0) + dec(row.netAmount)));
  const bookingsByDay = new Map<string, number>();
  for (const row of dailyBookings) bookingsByDay.set(dayKey(row.createdAt), (bookingsByDay.get(dayKey(row.createdAt)) ?? 0) + 1);
  for (let i = 0; i < 62 && cursor <= end; i++) {
    const key = dayKey(cursor);
    days.push({ date: key, revenue: revenueByDay.get(key) ?? 0, bookings: bookingsByDay.get(key) ?? 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const total = statusGroups.reduce((s, g) => s + g._count._all, 0);
  const completed = statusGroups.find((g) => g.status === 'COMPLETED')?._count._all ?? 0;
  const cancelled = statusGroups.find((g) => g.status === 'CANCELLED')?._count._all ?? 0;

  res.json({
    data: {
      range: { from, to },
      summary: {
        totalBookings: total,
        completed,
        cancelled,
        completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
        cancellationRate: total > 0 ? Math.round((cancelled / total) * 100) : 0,
        grossRevenue: round2(dec(earningsAgg._sum.grossAmount)),
        netRevenue: round2(dec(earningsAgg._sum.netAmount)),
        commissionPaid: round2(dec(commissionAgg._sum.amount)),
        averageRating: ratingAgg._avg.rating ? Number(ratingAgg._avg.rating.toFixed(2)) : null,
        ratingCount: ratingAgg._count._all,
      },
      bookingsByStatus: statusGroups.map((g) => ({ status: g.status, count: g._count._all })),
      bookingsByService: serviceGroups.map((g) => ({ serviceType: g.serviceType, count: g._count._all, value: round2(dec(g._sum.totalAmount)) })),
      topDrivers: topDrivers.map((t) => ({
        driverId: t.driverId,
        name: (() => {
          const d = driverRows.find((x) => x.id === t.driverId);
          return d ? `${d.user.firstName} ${d.user.lastName}` : 'Unknown';
        })(),
        trips: t._count._all,
        earnings: round2(dec(t._sum.providerEarning)),
      })),
      daily: days,
    },
  });
});

router.get('/:companyId/reports/export', async (req, res) => {
  const { company } = await assertCompanyAccess(req.user!, currentCompanyId(req), 'reports.view');
  const type = String(req.query.type ?? 'bookings');
  const from = req.query.from ? new Date(String(req.query.from)) : addDays(startOfDay(new Date()), -29);
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw badRequest('Invalid date range');
  let csv = '';
  let filename = '';
  if (type === 'earnings') {
    const rows = await prisma.companyEarning.findMany({
      where: { companyId: company.id, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: 'asc' },
      include: { booking: { select: { reference: true, serviceType: true } } },
    });
    csv = toCsv(
      ['Earning ID', 'Booking', 'Service', 'Gross (KES)', 'Commission (KES)', 'Net (KES)', 'Status', 'Created at'],
      rows.map((r) => [r.id, r.booking.reference, r.booking.serviceType, dec(r.grossAmount), dec(r.commissionAmount), dec(r.netAmount), r.status, r.createdAt.toISOString()]),
    );
    filename = `nexamove-${company.slug}-earnings-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.csv`;
  } else {
    const rows = await prisma.booking.findMany({
      where: { companyId: company.id, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: 'asc' },
      include: { customer: { select: { firstName: true, lastName: true } }, driver: { include: { user: { select: { firstName: true, lastName: true } } } } },
    });
    csv = toCsv(
      ['Reference', 'Status', 'Service', 'Vehicle', 'Customer', 'Driver', 'Pickup', 'Destination', 'Distance (km)', 'Total (KES)', 'Provider earning (KES)', 'Payment method', 'Created at', 'Completed at'],
      rows.map((r) => [
        r.reference, r.status, r.serviceType, r.vehicleCategory, `${r.customer.firstName} ${r.customer.lastName}`,
        r.driver ? `${r.driver.user.firstName} ${r.driver.user.lastName}` : '', r.pickupLabel, r.destinationLabel, dec(r.distanceKm),
        dec(r.totalAmount), dec(r.providerEarning), r.paymentMethod, r.createdAt.toISOString(), r.completedAt?.toISOString() ?? '',
      ]),
    );
    filename = `nexamove-${company.slug}-bookings-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.csv`;
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
});

export default router;
