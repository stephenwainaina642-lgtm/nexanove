import { Router } from 'express';
import { z } from 'zod';
import { DocumentType, Prisma, Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticate, requireDriver } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors';
import { dec, round2, startOfDay, addDays, normalizePhone, isValidKenyanPhone } from '../lib/utils';
import { ACTIVE_BOOKING_STATUSES } from '../lib/constants';
import { applyDriverAction, BOOKING_INCLUDE, presentBooking, type DriverAction } from '../services/booking';
import { acceptDispatchOffer, rejectDispatchOffer } from '../services/dispatch';
import { getTrackingSnapshot, locationSchema, updateDriverLocation } from '../services/tracking';
import { driverStatusSchema } from '../schemas/booking';
import { emitToCompany, emitToUser } from '../realtime/emitter';
import { audit } from '../lib/audit';
import { getSetting, getNumberSetting } from '../lib/settings';

const router = Router();
router.use(authenticate);

const ACTIVE = [...ACTIVE_BOOKING_STATUSES];

// ---------------------------------------------------------------------------
// Onboarding & profile
// ---------------------------------------------------------------------------

const onboardingSchema = z.object({
  nationalIdNumber: z.string().trim().min(5).max(30),
  licenseNumber: z.string().trim().min(3).max(40),
  licenseExpiry: z.string().datetime(),
  payoutPhone: z.string().trim().max(20).optional(),
});

router.post('/onboarding', validate({ body: onboardingSchema }), async (req, res) => {
  const user = req.user!;
  if (user.role !== Role.DRIVER && user.role !== Role.ADMIN && user.role !== Role.SUPER_ADMIN) {
    throw forbidden('Only driver accounts can complete driver onboarding');
  }
  const input = req.body as z.infer<typeof onboardingSchema>;
  const expiry = new Date(input.licenseExpiry);
  if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    throw unprocessable('Driving licence expiry must be a future date');
  }
  const existing = await prisma.driverProfile.findUnique({ where: { userId: user.id } });
  if (existing) {
    const updated = await prisma.driverProfile.update({
      where: { id: existing.id },
      data: {
        nationalIdNumber: input.nationalIdNumber,
        licenseNumber: input.licenseNumber,
        licenseExpiry: expiry,
        payoutPhone: input.payoutPhone ? normalizePhone(input.payoutPhone) : existing.payoutPhone,
        // Re-submitting details after a rejection puts the profile back into the review queue.
        approvalStatus: existing.approvalStatus === 'REJECTED' ? 'PENDING' : existing.approvalStatus,
        rejectionReason: existing.approvalStatus === 'REJECTED' ? null : existing.rejectionReason,
      },
    });
    res.json({ data: updated });
    return;
  }
  const expiryOk = expiry.getTime() > Date.now();
  const profile = await prisma.$transaction(async (tx) => {
    const created = await tx.driverProfile.create({
      data: {
        userId: user.id,
        nationalIdNumber: input.nationalIdNumber,
        licenseNumber: input.licenseNumber,
        licenseExpiry: expiry,
        payoutPhone: input.payoutPhone ? normalizePhone(input.payoutPhone) : user.phone,
      },
    });
    await tx.driverAvailability.create({ data: { driverId: created.id, isOnline: false, isAvailable: true, serviceAreas: [] } });
    return created;
  });
  await audit({ actorId: user.id, actorRole: user.role, action: 'DRIVER_ONBOARDING_SUBMITTED', entityType: 'DriverProfile', entityId: profile.id, req });
  res.status(201).json({ data: { ...profile, licenceValid: expiryOk } });
});

router.get('/me', async (req, res) => {
  const user = req.user!;
  const profile = await prisma.driverProfile.findUnique({
    where: { userId: user.id },
    include: {
      availability: true,
      company: { select: { id: true, name: true, status: true } },
      documents: { orderBy: { createdAt: 'desc' } },
      assignedVehicles: { where: { deletedAt: null }, include: { documents: { orderBy: { createdAt: 'desc' } }, categoryConfig: true }, orderBy: { createdAt: 'desc' } },
    },
  });
  const [rules, passenger] = await Promise.all([
    getSetting<Record<string, unknown>>('booking_rules'),
    getSetting<Record<string, unknown>>('passenger'),
  ]);
  res.json({
    data: {
      profile,
      requirements: {
        offerTimeoutSeconds: getNumberSetting(rules, 'offerTimeoutSeconds', 20),
        minimumVehicleYear: Number(passenger.minimumVehicleYear ?? 2010),
        requireInsuranceForPassenger: passenger.requireInsurance !== false,
        requireInspectionForPassenger: passenger.requireInspection !== false,
        minimumDriverRating: Number(passenger.minimumDriverRating ?? 0),
      },
    },
  });
});

const profileSchema = z.object({
  nationalIdNumber: z.string().trim().min(5).max(30).optional(),
  licenseNumber: z.string().trim().min(3).max(40).optional(),
  licenseExpiry: z.string().datetime().optional(),
  payoutMethod: z.enum(['MPESA', 'BANK']).optional(),
  payoutPhone: z
    .string()
    .trim()
    .transform((v) => (v ? normalizePhone(v) : v))
    .refine((v) => !v || isValidKenyanPhone(v), 'Enter a valid Kenyan phone number')
    .nullable()
    .optional(),
  payoutBankDetails: z.record(z.string().max(120)).nullable().optional(),
});

router.patch('/me', validate({ body: profileSchema }), async (req, res) => {
  const user = req.user!;
  const profile = await prisma.driverProfile.findUnique({ where: { userId: user.id } });
  if (!profile) throw notFound('Driver profile not found. Complete onboarding first.');
  const input = req.body as z.infer<typeof profileSchema>;
  const data: Prisma.DriverProfileUpdateInput = {};
  if (input.nationalIdNumber !== undefined) data.nationalIdNumber = input.nationalIdNumber;
  if (input.licenseNumber !== undefined) data.licenseNumber = input.licenseNumber;
  if (input.licenseExpiry !== undefined) {
    const expiry = new Date(input.licenseExpiry);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) throw unprocessable('Driving licence expiry must be a future date');
    data.licenseExpiry = expiry;
  }
  if (input.payoutMethod !== undefined) data.payoutMethod = input.payoutMethod;
  if (input.payoutPhone !== undefined) data.payoutPhone = input.payoutPhone || null;
  if (input.payoutBankDetails !== undefined) data.payoutBankDetails = input.payoutBankDetails === null ? Prisma.JsonNull : (input.payoutBankDetails as Prisma.InputJsonValue);
  const updated = await prisma.driverProfile.update({ where: { id: profile.id }, data });
  res.json({ data: updated });
});

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

const vehicleSchema = z.object({
  category: z.enum([
    'MOTORCYCLE', 'TUK_TUK', 'PICKUP', 'SMALL_VAN', 'PANEL_VAN', 'CANTER', 'LIGHT_TRUCK', 'MEDIUM_TRUCK',
    'HEAVY_TRUCK', 'FLATBED_TRUCK', 'REFRIGERATED_TRUCK', 'MOVING_VEHICLE', 'PASSENGER_VEHICLE',
  ]),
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
  insuranceProvider: z.string().trim().max(100).optional(),
  insurancePolicyNumber: z.string().trim().max(60).optional(),
  insuranceExpiry: z.string().datetime().optional(),
  inspectionExpiry: z.string().datetime().optional(),
});

function parseDate(value: string | undefined, field: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw unprocessable(`${field} is not a valid date`);
  return date;
}

router.get('/vehicles', async (req, res) => {
  const profile = req.user!.driverProfile;
  if (!profile) {
    res.json({ data: [] });
    return;
  }
  const vehicles = await prisma.vehicle.findMany({
    where: { deletedAt: null, OR: [{ assignedDriverId: profile.id }, { ownerId: req.user!.id }] },
    include: { categoryConfig: true, documents: { orderBy: { createdAt: 'desc' } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ data: vehicles });
});

router.post('/vehicles', validate({ body: vehicleSchema }), async (req, res) => {
  const user = req.user!;
  const profile = user.driverProfile;
  if (!profile) throw forbidden('Complete driver onboarding before adding a vehicle');
  if (user.role === Role.COMPANY_OWNER || user.role === Role.FLEET_MANAGER || user.role === Role.DISPATCHER || user.role === Role.ACCOUNTANT) {
    throw forbidden('Company fleet vehicles must be added from the company portal');
  }
  const input = req.body as z.infer<typeof vehicleSchema>;
  const config = await prisma.vehicleCategoryConfig.findUnique({ where: { code: input.category } });
  if (!config) throw unprocessable('Unknown vehicle category');
  const registrationNumber = input.registrationNumber.toUpperCase().replace(/\s+/g, '');
  const existing = await prisma.vehicle.findUnique({ where: { registrationNumber } });
  if (existing) throw conflict('A vehicle with this registration number is already registered');
  const vehicle = await prisma.vehicle.create({
    data: {
      ownerId: user.id,
      companyId: profile.companyId ?? null,
      assignedDriverId: profile.id,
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
  await audit({ actorId: user.id, actorRole: user.role, action: 'VEHICLE_REGISTERED', entityType: 'Vehicle', entityId: vehicle.id, metadata: { registrationNumber }, req });
  res.status(201).json({ data: vehicle });
});

router.patch('/vehicles/:id', validate({ body: vehicleSchema.partial() }), async (req, res) => {
  const user = req.user!;
  const profile = user.driverProfile;
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.id) } });
  if (!vehicle || vehicle.deletedAt) throw notFound('Vehicle not found');
  if (vehicle.ownerId !== user.id && vehicle.assignedDriverId !== profile?.id) throw forbidden('You cannot edit this vehicle');
  if (vehicle.companyId && vehicle.ownerId !== user.id) {
    throw forbidden('Company-owned vehicles are managed from the company portal');
  }
  const input = req.body as z.infer<ReturnType<typeof vehicleSchema.partial>>;
  const data: Prisma.VehicleUncheckedUpdateInput = {};
  let requiresReview = false;
  if (input.registrationNumber !== undefined) {
    const reg = input.registrationNumber.toUpperCase().replace(/\s+/g, '');
    if (reg !== vehicle.registrationNumber) {
      const taken = await prisma.vehicle.findUnique({ where: { registrationNumber: reg } });
      if (taken) throw conflict('A vehicle with this registration number is already registered');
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
  if (input.maxLoadKg !== undefined) {
    data.maxLoadKg = input.maxLoadKg;
    if (input.maxLoadKg !== dec(vehicle.maxLoadKg)) requiresReview = true;
  }
  if (input.year !== undefined) data.year = input.year;
  if (input.make !== undefined) data.make = input.make;
  if (input.model !== undefined) data.model = input.model;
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
  const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data, include: { categoryConfig: true } });
  res.json({ data: updated });
});

router.delete('/vehicles/:id', async (req, res) => {
  const user = req.user!;
  const profile = user.driverProfile;
  const vehicle = await prisma.vehicle.findUnique({ where: { id: String(req.params.id) } });
  if (!vehicle || vehicle.deletedAt) throw notFound('Vehicle not found');
  if (vehicle.ownerId !== user.id || (vehicle.companyId && vehicle.assignedDriverId !== profile?.id)) {
    throw forbidden('You cannot remove this vehicle');
  }
  if (vehicle.assignedDriverId && vehicle.assignedDriverId !== profile?.id) throw conflict('Unassign the driver before removing this vehicle');
  const activeBooking = await prisma.booking.findFirst({ where: { vehicleId: vehicle.id, status: { in: [...ACTIVE, 'SEARCHING_FOR_DRIVER', 'PENDING_CONFIRMATION'] } } });
  if (activeBooking) throw conflict('This vehicle is assigned to an active booking');
  await prisma.vehicle.update({ where: { id: vehicle.id }, data: { deletedAt: new Date(), assignedDriverId: null, isAvailable: false } });
  res.json({ data: { success: true } });
});

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

const documentSchema = z.object({
  type: z.nativeEnum(DocumentType),
  fileId: z.string().min(1),
  vehicleId: z.string().optional(),
  expiresAt: z.string().datetime().optional(),
  notes: z.string().trim().max(300).optional(),
});

router.post('/documents', validate({ body: documentSchema }), async (req, res) => {
  const user = req.user!;
  const profile = user.driverProfile;
  if (!profile) throw forbidden('Complete driver onboarding first');
  const input = req.body as z.infer<typeof documentSchema>;
  const file = await prisma.fileAsset.findUnique({ where: { id: input.fileId } });
  if (!file || file.ownerId !== user.id) throw notFound('Uploaded file not found');
  const expiresAt = parseDate(input.expiresAt, 'expiresAt') ?? null;
  if (input.vehicleId) {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: input.vehicleId } });
    if (!vehicle || vehicle.deletedAt) throw notFound('Vehicle not found');
    if (vehicle.ownerId !== user.id && vehicle.assignedDriverId !== profile.id) throw forbidden('You cannot add documents to this vehicle');
    if (!['VEHICLE_OWNERSHIP', 'INSURANCE', 'INSPECTION', 'OTHER'].includes(input.type)) {
      throw unprocessable('Only ownership, insurance, inspection or other documents can be attached to a vehicle');
    }
    const document = await prisma.vehicleDocument.create({
      data: {
        vehicleId: vehicle.id,
        type: input.type,
        fileId: file.id,
        storageKey: file.storageKey,
        fileName: file.fileName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        expiresAt,
        status: 'PENDING',
      },
    });
    await prisma.fileAsset.update({ where: { id: file.id }, data: { purpose: 'DOCUMENT' } });
    res.status(201).json({ data: { kind: 'VEHICLE', document } });
    return;
  }
  if (!['NATIONAL_ID', 'DRIVING_LICENCE', 'PROFILE_PHOTO', 'OTHER'].includes(input.type)) {
    throw unprocessable('Vehicle documents require a vehicleId');
  }
  const document = await prisma.driverDocument.create({
    data: {
      driverId: profile.id,
      type: input.type,
      fileId: file.id,
      storageKey: file.storageKey,
      fileName: file.fileName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      expiresAt: expiresAt ?? (input.type === 'DRIVING_LICENCE' ? profile.licenseExpiry : null),
      status: 'PENDING',
      notes: input.notes ?? null,
    },
  });
  await prisma.fileAsset.update({ where: { id: file.id }, data: { purpose: 'DOCUMENT' } });
  res.status(201).json({ data: { kind: 'DRIVER', document } });
});

router.delete('/documents/:id', async (req, res) => {
  const user = req.user!;
  const profile = user.driverProfile;
  if (!profile) throw forbidden('Driver profile required');
  const kind = String(req.query.kind ?? 'driver').toLowerCase();
  if (kind === 'vehicle') {
    const doc = await prisma.vehicleDocument.findUnique({ where: { id: String(req.params.id) }, include: { vehicle: true } });
    if (!doc) throw notFound('Document not found');
    if (doc.vehicle.ownerId !== user.id && doc.vehicle.assignedDriverId !== profile.id) throw forbidden('You cannot remove this document');
    if (doc.status === 'APPROVED') throw conflict('Approved documents cannot be deleted');
    await prisma.vehicleDocument.delete({ where: { id: doc.id } });
  } else {
    const doc = await prisma.driverDocument.findUnique({ where: { id: String(req.params.id) } });
    if (!doc) throw notFound('Document not found');
    if (doc.driverId !== profile.id) throw forbidden('You cannot remove this document');
    if (doc.status === 'APPROVED') throw conflict('Approved documents cannot be deleted');
    await prisma.driverDocument.delete({ where: { id: doc.id } });
  }
  res.json({ data: { success: true } });
});

// ---------------------------------------------------------------------------
// Online status, location & heartbeat
// ---------------------------------------------------------------------------

const statusSchema = z.object({
  isOnline: z.boolean(),
  serviceAreas: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  maxPickupRadiusKm: z.number().int().min(1).max(200).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

router.post('/status', requireDriver, validate({ body: statusSchema }), async (req, res) => {
  const user = req.user!;
  const profile = user.driverProfile!;
  const input = req.body as z.infer<typeof statusSchema>;
  const now = new Date();
  const fullProfile = await prisma.driverProfile.findUniqueOrThrow({ where: { id: profile.id } });

  if (input.isOnline) {
    if (fullProfile.licenseExpiry.getTime() <= now.getTime()) throw unprocessable('Your driving licence has expired. Update your profile before going online.');
    const approvedVehicles = await prisma.vehicle.count({
      where: { assignedDriverId: profile.id, approvalStatus: 'APPROVED', isAvailable: true, deletedAt: null, ...(profile.companyId ? { companyId: profile.companyId } : {}) },
    });
    if (approvedVehicles === 0) throw unprocessable('You need at least one approved and available vehicle to go online.');
    const active = await prisma.booking.findFirst({ where: { driverId: profile.id, status: { in: ACTIVE } }, select: { id: true } });
    const availability = await prisma.driverAvailability.upsert({
      where: { driverId: profile.id },
      create: { driverId: profile.id, isOnline: true, isAvailable: !active, vehicleAvailable: true, lastHeartbeatAt: now, serviceAreas: input.serviceAreas ?? [] },
      update: {
        isOnline: true,
        isAvailable: !active,
        lastHeartbeatAt: now,
        ...(input.serviceAreas !== undefined ? { serviceAreas: input.serviceAreas } : {}),
        ...(input.maxPickupRadiusKm !== undefined ? { maxPickupRadiusKm: input.maxPickupRadiusKm } : {}),
      },
    });
    // Send the initial location when going online so dispatch can rank the driver immediately.
    if (input.lat !== undefined && input.lng !== undefined) {
      await updateDriverLocation(user, { lat: input.lat, lng: input.lng });
    }
    res.json({ data: availability });
    return;
  }

  const active = await prisma.booking.findFirst({ where: { driverId: profile.id, status: { in: ACTIVE } }, select: { id: true, reference: true } });
  if (active) throw conflict('You cannot go offline while you have an active booking. Complete or resolve it first.');
  const availability = await prisma.driverAvailability.upsert({
    where: { driverId: profile.id },
    create: { driverId: profile.id, isOnline: false, isAvailable: true, serviceAreas: input.serviceAreas ?? [] },
    update: {
      isOnline: false,
      isAvailable: true,
      ...(input.serviceAreas !== undefined ? { serviceAreas: input.serviceAreas } : {}),
      ...(input.maxPickupRadiusKm !== undefined ? { maxPickupRadiusKm: input.maxPickupRadiusKm } : {}),
    },
  });
  res.json({ data: availability });
});

router.post('/location', requireDriver, validate({ body: locationSchema }), async (req, res) => {
  const result = await updateDriverLocation(req.user!, req.body);
  res.json({ data: result });
});

router.post('/heartbeat', requireDriver, async (req, res) => {
  const profile = req.user!.driverProfile!;
  const availability = await prisma.driverAvailability.upsert({
    where: { driverId: profile.id },
    create: { driverId: profile.id, isOnline: false, isAvailable: true, serviceAreas: [], lastHeartbeatAt: new Date() },
    update: { lastHeartbeatAt: new Date() },
  });
  res.json({ data: { lastHeartbeatAt: availability.lastHeartbeatAt } });
});

// ---------------------------------------------------------------------------
// Dispatch offers
// ---------------------------------------------------------------------------

router.get('/offers', requireDriver, async (req, res) => {
  const driverId = req.user!.driverProfile!.id;
  const offers = await prisma.dispatchOffer.findMany({
    where: { driverId, status: 'PENDING', expiresAt: { gt: new Date() } },
    orderBy: { offeredAt: 'desc' },
    include: {
      booking: {
        select: {
          id: true, reference: true, serviceType: true, vehicleCategory: true, pickupLabel: true, pickupAddress: true,
          pickupLat: true, pickupLng: true, destinationLabel: true, destinationAddress: true, destinationLat: true, destinationLng: true,
          distanceKm: true, durationMin: true, estimatedWeightKg: true, cargoName: true, isFragile: true, paymentMethod: true,
          pickupInstructions: true, destinationInstructions: true, scheduledAt: true,
        },
      },
    },
  });
  res.json({ data: offers });
});

router.post('/offers/:id/accept', requireDriver, async (req, res) => {
  const result = await acceptDispatchOffer(req.user!, String(req.params.id));
  res.json({ data: result });
});

const rejectSchema = z.object({ reason: z.string().trim().max(260).optional() });

router.post('/offers/:id/reject', requireDriver, validate({ body: rejectSchema }), async (req, res) => {
  const result = await rejectDispatchOffer(req.user!, String(req.params.id), (req.body as z.infer<typeof rejectSchema>).reason);
  res.json({ data: { ...result, message: 'Offer declined. We will look for other opportunities for you.' } });
});

// ---------------------------------------------------------------------------
// Bookings & trip workflow
// ---------------------------------------------------------------------------

router.get('/bookings', requireDriver, async (req, res) => {
  const user = req.user!;
  const driverId = user.driverProfile!.id;
  const filter = String(req.query.filter ?? 'active');
  let where: Prisma.BookingWhereInput = { driverId };
  if (filter === 'active') where = { driverId, status: { in: ACTIVE } };
  else if (filter === 'completed') where = { driverId, status: 'COMPLETED' };
  else if (filter === 'history') where = { driverId, status: { in: ['COMPLETED', 'CANCELLED', 'DISPUTED'] } };
  const bookings = await prisma.booking.findMany({
    where,
    include: BOOKING_INCLUDE,
    orderBy: [{ updatedAt: 'desc' }],
    take: 50,
  });
  res.json({ data: bookings.map((b) => presentBooking(b, user)) });
});

router.get('/bookings/:id', requireDriver, async (req, res) => {
  const user = req.user!;
  const booking = await prisma.booking.findUnique({ where: { id: String(req.params.id) }, include: { ...BOOKING_INCLUDE, driver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, avatarUrl: true } } } } } });
  if (!booking) throw notFound('Booking not found');
  if (booking.driverId !== user.driverProfile!.id) throw forbidden('This booking is not assigned to you');
  const detail = await prisma.booking.findUniqueOrThrow({ where: { id: String(req.params.id) }, include: BOOKING_INCLUDE });
  res.json({ data: presentBooking(detail, user) });
});

router.post('/bookings/:id/status', requireDriver, validate({ body: driverStatusSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof driverStatusSchema>;
  const result = await applyDriverAction(req.user!, String(req.params.id), input.action as DriverAction, input);
  res.json({ data: result });
});

router.get('/bookings/:id/tracking', requireDriver, async (req, res) => {
  const data = await getTrackingSnapshot(req.user!, String(req.params.id));
  res.json({ data });
});

// ---------------------------------------------------------------------------
// Dashboard & earnings
// ---------------------------------------------------------------------------

router.get('/dashboard', requireDriver, async (req, res) => {
  const user = req.user!;
  const driverId = user.driverProfile!.id;
  const now = new Date();
  const todayStart = startOfDay(now);
  const weekStart = addDays(todayStart, -6);
  const monthStart = addDays(todayStart, -29);

  const [profile, availability, activeBooking, pendingOffers, todayAgg, weekAgg, monthAgg, availableAgg, pendingPayoutAgg, recentEarnings, vehiclesCount] = await Promise.all([
    prisma.driverProfile.findUniqueOrThrow({ where: { id: driverId } }),
    prisma.driverAvailability.findUnique({ where: { driverId } }),
    prisma.booking.findFirst({
      where: { driverId, status: { in: ACTIVE } },
      include: BOOKING_INCLUDE,
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.dispatchOffer.findMany({
      where: { driverId, status: 'PENDING', expiresAt: { gt: now } },
      include: { booking: { select: { id: true, reference: true, serviceType: true, pickupLabel: true, destinationLabel: true, distanceKm: true, vehicleCategory: true } } },
      orderBy: { offeredAt: 'desc' },
    }),
    prisma.driverEarning.aggregate({ where: { driverId, status: { not: 'REVERSED' }, createdAt: { gte: todayStart } }, _sum: { netAmount: true } }),
    prisma.driverEarning.aggregate({ where: { driverId, status: { not: 'REVERSED' }, createdAt: { gte: weekStart } }, _sum: { netAmount: true } }),
    prisma.driverEarning.aggregate({ where: { driverId, status: { not: 'REVERSED' }, createdAt: { gte: monthStart } }, _sum: { netAmount: true } }),
    prisma.driverEarning.aggregate({ where: { driverId, status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.driverEarning.aggregate({ where: { driverId, status: 'AVAILABLE', payoutId: { not: null } }, _sum: { netAmount: true } }),
    prisma.driverEarning.findMany({
      where: { driverId },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { booking: { select: { id: true, reference: true, pickupLabel: true, destinationLabel: true, completedAt: true } }, payout: { select: { id: true, reference: true, status: true } } },
    }),
    prisma.vehicle.count({ where: { assignedDriverId: driverId, approvalStatus: 'APPROVED', deletedAt: null } }),
  ]);

  // Daily earnings for the last 7 days (real data, zero-filled).
  const earningsWeek = await prisma.driverEarning.findMany({
    where: { driverId, status: { not: 'REVERSED' }, createdAt: { gte: addDays(todayStart, -6) } },
    select: { netAmount: true, createdAt: true },
  });
  const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
  const dailyMap = new Map<string, number>();
  for (const row of earningsWeek) dailyMap.set(dayKey(row.createdAt), round2((dailyMap.get(dayKey(row.createdAt)) ?? 0) + dec(row.netAmount)));
  const earningsTrend = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(todayStart, i - 6);
    return { date: dayKey(day), amount: dailyMap.get(dayKey(day)) ?? 0 };
  });

  res.json({
    data: {
      profile: {
        id: profile.id,
        approvalStatus: profile.approvalStatus,
        ratingAvg: dec(profile.ratingAvg),
        ratingCount: profile.ratingCount,
        completedTrips: profile.completedTrips,
        cancelledTrips: profile.cancelledTrips,
        totalOffers: profile.totalOffers,
        acceptedOffers: profile.acceptedOffers,
        acceptanceRate: profile.totalOffers > 0 ? Math.round((profile.acceptedOffers / profile.totalOffers) * 100) : null,
        totalEarnings: dec(profile.totalEarnings),
        licenseExpiry: profile.licenseExpiry,
        companyId: profile.companyId,
      },
      availability: availability ?? { isOnline: false, isAvailable: true, serviceAreas: [], maxPickupRadiusKm: 15, vehicleAvailable: true, lastHeartbeatAt: null },
      approvedVehicles: vehiclesCount,
      activeBooking: activeBooking ? presentBooking(activeBooking, user) : null,
      pendingOffers,
      earnings: {
        today: round2(dec(todayAgg._sum.netAmount)),
        week: round2(dec(weekAgg._sum.netAmount)),
        month: round2(dec(monthAgg._sum.netAmount)),
        available: round2(dec(availableAgg._sum.netAmount)),
        pendingPayout: round2(dec(pendingPayoutAgg._sum.netAmount)),
      },
      recentEarnings,
      earningsTrend,
    },
  });
});

router.get('/earnings', requireDriver, async (req, res) => {
  const driverId = req.user!.driverProfile!.id;
  const [earnings, payouts, available, pendingPayout, paidOut, profile] = await Promise.all([
    prisma.driverEarning.findMany({
      where: { driverId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        booking: { select: { id: true, reference: true, pickupLabel: true, destinationLabel: true, completedAt: true } },
        payout: { select: { id: true, reference: true, status: true, processedAt: true } },
      },
    }),
    prisma.payout.findMany({ where: { driverId }, orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.driverEarning.aggregate({ where: { driverId, status: 'AVAILABLE', payoutId: null }, _sum: { netAmount: true } }),
    prisma.driverEarning.aggregate({ where: { driverId, status: 'AVAILABLE', payoutId: { not: null } }, _sum: { netAmount: true } }),
    prisma.driverEarning.aggregate({ where: { driverId, status: 'PAID' }, _sum: { netAmount: true } }),
    prisma.driverProfile.findUniqueOrThrow({ where: { id: driverId }, select: { payoutMethod: true, payoutPhone: true, payoutBankDetails: true, totalEarnings: true } }),
  ]);
  res.json({
    data: {
      summary: {
        available: round2(dec(available._sum.netAmount)),
        pendingPayout: round2(dec(pendingPayout._sum.netAmount)),
        paidOut: round2(dec(paidOut._sum.netAmount)),
        totalEarnings: dec(profile.totalEarnings),
      },
      payoutDetails: profile,
      earnings,
      payouts,
    },
  });
});

export default router;
