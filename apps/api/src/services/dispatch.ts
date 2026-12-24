import {
  AssignmentType,
  BookingStatus,
  DriverAvailability,
  OfferStatus,
  Prisma,
  ServiceType,
  TransportCompany,
  Vehicle,
  VehicleCategory,
} from '@prisma/client';
import { AuthUser } from '../middleware/auth';
import { prisma, Tx } from '../lib/prisma';
import { getSetting, getNumberSetting } from '../lib/settings';
import { conflict, forbidden, notFound, unprocessable } from '../lib/errors';
import { dec, round2, round4 } from '../lib/utils';
import { ACTIVE_BOOKING_STATUSES } from '../lib/constants';
import { emitToBooking, emitToCompany, emitToUser } from '../realtime/emitter';
import { notifyUser } from './notify';
import { findRegionForPoint, haversineKm } from './geo';
import { commissionFor } from './pricing';

const ACTIVE = [...ACTIVE_BOOKING_STATUSES] as BookingStatus[];

interface Candidate {
  driverId: string;
  userId: string;
  firstName: string;
  lastName: string;
  ratingAvg: number;
  ratingCount: number;
  score: number;
  distanceKm: number;
  vehicle: Vehicle;
  companyId: string | null;
}

interface DispatchSettings {
  offerTimeoutSeconds: number;
  dispatchRetrySeconds: number;
  maxDispatchAttempts: number;
  driverLocationFreshMinutes: number;
  offerRadiusKm: number;
}

async function getDispatchSettings(): Promise<DispatchSettings> {
  const rules = await getSetting<Record<string, unknown>>('booking_rules');
  return {
    offerTimeoutSeconds: Math.max(1, getNumberSetting(rules, 'offerTimeoutSeconds', 20)),
    dispatchRetrySeconds: Math.max(1, getNumberSetting(rules, 'dispatchRetrySeconds', 30)),
    maxDispatchAttempts: Math.max(1, getNumberSetting(rules, 'maxDispatchAttempts', 200)),
    driverLocationFreshMinutes: Math.max(1, getNumberSetting(rules, 'driverLocationFreshMinutes', 10)),
    offerRadiusKm: Math.max(1, getNumberSetting(rules, 'offerRadiusKm', 15)),
  };
}

interface DispatchBooking {
  id: string;
  serviceType: ServiceType;
  vehicleCategory: VehicleCategory;
  pickupLat: Prisma.Decimal;
  pickupLng: Prisma.Decimal;
  estimatedWeightKg: Prisma.Decimal;
  companyId: string | null;
}

/**
 * Finds and ranks eligible drivers for a booking:
 * approved + active, online/available, service area covers the pickup, fresh location,
 * compatible approved vehicle, no other active booking, and not already offered this booking.
 */
async function findCandidates(booking: DispatchBooking, regionCode: string | null, settings: DispatchSettings, tx: Tx): Promise<Candidate[]> {
  const now = new Date();
  const weight = dec(booking.estimatedWeightKg);
  const freshCutoff = new Date(now.getTime() - settings.driverLocationFreshMinutes * 60_000);
  const [passengerSettings, commissionSettings, region] = await Promise.all([
    booking.serviceType === 'PASSENGER' ? getSetting<Record<string, unknown>>('passenger') : Promise.resolve<Record<string, unknown>>({}),
    getSetting<Record<string, unknown>>('commission'),
    regionCode ? tx.operatingRegion.findUnique({ where: { code: regionCode } }) : Promise.resolve(null),
  ]);

  const vehicleWhere: Prisma.VehicleWhereInput = {
    approvalStatus: 'APPROVED',
    isAvailable: true,
    deletedAt: null,
    category: booking.vehicleCategory,
    ...(weight > 0 ? { maxLoadKg: { gte: weight } } : {}),
  };
  if (booking.serviceType === 'PASSENGER') {
    const minimumYear = Number(passengerSettings.minimumVehicleYear ?? 2010);
    vehicleWhere.year = { gte: minimumYear };
    if (passengerSettings.requireInsurance !== false) {
      vehicleWhere.insuranceExpiry = { gt: now };
      vehicleWhere.insurancePolicyNumber = { not: null };
    }
  }

  const drivers = await tx.driverProfile.findMany({
    where: {
      approvalStatus: 'APPROVED',
      deletedAt: null,
      licenseExpiry: { gt: now },
      user: { status: 'ACTIVE', deletedAt: null },
      ...(region ? { OR: [{ availability: { is: { serviceAreas: { has: region.code } } } }, { availability: { is: { serviceAreas: { isEmpty: true } } } }] } : {}),
      availability: { is: { isOnline: true, isAvailable: true, vehicleAvailable: true } },
      lastLocationAt: { gte: freshCutoff },
      lastLat: { not: null },
      lastLng: { not: null },
      offers: { none: { bookingId: booking.id } },
      bookings: { none: { status: { in: ACTIVE } } },
      assignedVehicles: { some: vehicleWhere },
    },
    include: {
      user: { select: { id: true, firstName: true, lastName: true } },
      availability: true,
      assignedVehicles: { where: vehicleWhere, orderBy: { createdAt: 'asc' } },
    },
  });

  const candidates: Candidate[] = [];
  for (const driver of drivers) {
    const availability = driver.availability as DriverAvailability | null;
    if (!availability) continue;
    const vehicle = driver.assignedVehicles[0];
    if (!vehicle) continue;
    if (driver.companyId && (vehicle.companyId === null || vehicle.companyId !== driver.companyId)) {
      // Company drivers must use a vehicle belonging to their own company.
      continue;
    }
    if (!driver.companyId && vehicle.companyId && vehicle.companyId !== driver.companyId) continue;
    const maxRadius = availability.maxPickupRadiusKm || settings.offerRadiusKm;
    const dist = haversineKm(
      { lat: Number(driver.lastLat), lng: Number(driver.lastLng) },
      { lat: Number(booking.pickupLat), lng: Number(booking.pickupLng) },
    );
    if (dist > maxRadius) continue;
    if (booking.serviceType === 'PASSENGER') {
      const minRating = Number(passengerSettings.minimumDriverRating ?? 0);
      if (driver.ratingCount > 0 && dec(driver.ratingAvg) < minRating) continue;
      if (passengerSettings.requireInspection !== false && String(vehicle.inspectionStatus || '').toUpperCase() !== 'PASSED') continue;
    }
    const proximity = Math.max(0, 1 - dist / maxRadius);
    const rating = driver.ratingCount > 0 ? dec(driver.ratingAvg) / 5 : 0.5;
    const acceptanceRate = driver.totalOffers > 0 ? driver.acceptedOffers / driver.totalOffers : 0.5;
    const score = round4(0.5 * proximity + 0.3 * rating + 0.2 * acceptanceRate);
    candidates.push({
      driverId: driver.id,
      userId: driver.user.id,
      firstName: driver.user.firstName,
      lastName: driver.user.lastName,
      ratingAvg: dec(driver.ratingAvg),
      ratingCount: driver.ratingCount,
      score,
      distanceKm: round2(dist),
      vehicle,
      companyId: driver.companyId,
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm);
  return candidates;
}

export interface OfferEvent {
  offerId: string;
  bookingId: string;
  reference: string;
  serviceType: ServiceType;
  vehicleCategory: VehicleCategory;
  pickupLabel: string;
  destinationLabel: string;
  distanceKm: number;
  estimatedEarning: number;
  expiresAt: Date;
}

/**
 * Offers a SEARCHING_FOR_DRIVER booking to the best eligible driver.
 * Uses a Postgres advisory transaction lock per booking so concurrent scheduler ticks
 * cannot create duplicate offers.
 */
export async function dispatchOfferToNextDriver(bookingId: string): Promise<{ offerId: string; driverUserId: string; event: OfferEvent } | null> {
  const settings = await getDispatchSettings();
  const commissionSettings = await getSetting<Record<string, unknown>>('commission');

  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${bookingId})::bigint)`;

    const booking = await tx.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return null;
    if (booking.status !== 'SEARCHING_FOR_DRIVER') return null;
    if (booking.nextDispatchAt && booking.nextDispatchAt.getTime() > Date.now()) return null;
    const pending = await tx.dispatchOffer.findFirst({ where: { bookingId, status: 'PENDING' } });
    if (pending) return null;
    if (booking.dispatchAttempts >= settings.maxDispatchAttempts) {
      await tx.booking.update({ where: { id: bookingId }, data: { nextDispatchAt: null } });
      return null;
    }

    const region = await findRegionForPoint(Number(booking.pickupLat), Number(booking.pickupLng));
    const candidates = await findCandidates(booking, region?.code ?? null, settings, tx);
    const now = new Date();
    if (candidates.length === 0) {
      await tx.booking.update({
        where: { id: bookingId },
        data: { nextDispatchAt: new Date(now.getTime() + settings.dispatchRetrySeconds * 1000) },
      });
      return null;
    }

    const chosen = candidates[0];
    const expiresAt = new Date(now.getTime() + settings.offerTimeoutSeconds * 1000);
    const commissionRate = commissionFor(commissionSettings, Boolean(chosen.companyId));
    const fareBase = round2(dec(booking.totalAmount) - dec(booking.taxAmount));
    const estimatedEarning = round2(fareBase - (fareBase * commissionRate) / 100);

    const offer = await tx.dispatchOffer.create({
      data: {
        bookingId,
        driverId: chosen.driverId,
        status: 'PENDING',
        offeredAt: now,
        expiresAt,
        rankScore: chosen.score,
        distanceKm: chosen.distanceKm,
        estimatedEarning,
      },
    });
    await tx.booking.update({ where: { id: bookingId }, data: { dispatchAttempts: { increment: 1 }, nextDispatchAt: null } });
    await tx.driverProfile.update({ where: { id: chosen.driverId }, data: { totalOffers: { increment: 1 } } });

    return {
      offerId: offer.id,
      driverUserId: chosen.userId,
      event: {
        offerId: offer.id,
        bookingId,
        reference: booking.reference,
        serviceType: booking.serviceType,
        vehicleCategory: booking.vehicleCategory,
        pickupLabel: booking.pickupLabel,
        destinationLabel: booking.destinationLabel,
        distanceKm: Number(booking.distanceKm),
        estimatedEarning,
        expiresAt,
      } satisfies OfferEvent,
    };
  });

  if (outcome) {
    emitToUser(outcome.driverUserId, 'dispatch:offer', outcome.event);
    void notifyUser({
      userId: outcome.driverUserId,
      title: 'New booking request',
      body: `${outcome.event.serviceType.replace(/_/g, ' ')} from ${outcome.event.pickupLabel} to ${outcome.event.destinationLabel}. Estimate KES ${outcome.event.estimatedEarning.toLocaleString('en-KE')}. Open NexaMove to accept before it expires.`,
      type: 'BOOKING_REQUEST',
      data: { bookingId, offerId: outcome.offerId, expiresAt: outcome.event.expiresAt },
    });
  }
  return outcome;
}

export const startDispatchForBooking = dispatchOfferToNextDriver;

/** Driver accepts an offer. Conditional updates inside a transaction prevent double assignment. */
export async function acceptDispatchOffer(user: AuthUser, offerId: string): Promise<{ bookingId: string; status: BookingStatus }> {
  if (!user.driverProfile) throw forbidden('Driver profile required');
  const driverId = user.driverProfile.id;

  const outcome = await prisma.$transaction(async (tx) => {
    const offer = await tx.dispatchOffer.findUnique({
      where: { id: offerId },
      include: { booking: true, driver: { include: { user: true } } },
    });
    if (!offer) throw notFound('Offer not found');
    if (offer.driverId !== driverId) throw forbidden('This offer belongs to another driver');
    const now = new Date();
    if (offer.status !== 'PENDING') throw conflict('This offer is no longer available');
    if (offer.expiresAt.getTime() <= now.getTime()) throw conflict('This offer has expired');
    const booking = offer.booking;
    if (booking.status !== 'SEARCHING_FOR_DRIVER') throw conflict('This booking is no longer available');

    const availability = await tx.driverAvailability.findUnique({ where: { driverId } });
    if (!availability || !availability.isOnline || !availability.isAvailable) {
      throw conflict('You are not available to accept bookings. Go online first.');
    }
    const activeCount = await tx.booking.count({ where: { driverId, status: { in: ACTIVE } } });
    if (activeCount > 0) throw conflict('Complete your current booking before accepting another');

    const weight = dec(booking.estimatedWeightKg);
    const vehicle = await tx.vehicle.findFirst({
      where: {
        assignedDriverId: driverId,
        approvalStatus: 'APPROVED',
        isAvailable: true,
        deletedAt: null,
        category: booking.vehicleCategory,
        ...(weight > 0 ? { maxLoadKg: { gte: weight } } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!vehicle) throw conflict('No approved, available vehicle matches this booking');

    // Atomic claim: only one driver can transition the booking out of SEARCHING_FOR_DRIVER.
    const claimed = await tx.booking.updateMany({
      where: { id: booking.id, status: 'SEARCHING_FOR_DRIVER' },
      data: {
        status: 'DRIVER_ASSIGNED',
        driverId,
        vehicleId: vehicle.id,
        companyId: offer.driver.companyId ?? null,
        acceptedOfferId: offer.id,
        nextDispatchAt: null,
      },
    });
    if (claimed.count !== 1) throw conflict('This booking has already been assigned to another driver');

    const offerClaimed = await tx.dispatchOffer.updateMany({
      where: { id: offer.id, status: 'PENDING' },
      data: { status: 'ACCEPTED', respondedAt: now },
    });
    if (offerClaimed.count !== 1) throw conflict('This offer has already been processed');

    const otherPending = await tx.dispatchOffer.findMany({
      where: { bookingId: booking.id, status: 'PENDING', id: { not: offer.id } },
      select: { id: true, driver: { select: { userId: true } } },
    });
    if (otherPending.length) {
      await tx.dispatchOffer.updateMany({
        where: { id: { in: otherPending.map((o) => o.id) }, status: 'PENDING' },
        data: { status: 'CANCELLED', respondedAt: now },
      });
    }

    await tx.driverAssignment.updateMany({ where: { bookingId: booking.id, status: 'ACTIVE' }, data: { status: 'REASSIGNED', endedAt: now } });
    await tx.driverAssignment.create({
      data: { bookingId: booking.id, driverId, vehicleId: vehicle.id, type: 'AUTO', status: 'ACTIVE' },
    });
    await tx.bookingStatusHistory.create({
      data: {
        bookingId: booking.id,
        fromStatus: 'SEARCHING_FOR_DRIVER',
        toStatus: 'DRIVER_ASSIGNED',
        actorId: user.id,
        actorRole: 'DRIVER',
        note: 'Driver accepted the booking',
      },
    });
    await tx.driverAvailability.update({ where: { driverId }, data: { isAvailable: false, lastHeartbeatAt: now } });
    await tx.vehicle.update({ where: { id: vehicle.id }, data: { isAvailable: false } });
    await tx.driverProfile.update({ where: { id: driverId }, data: { acceptedOffers: { increment: 1 } } });
    await tx.conversation.upsert({
      where: { bookingId: booking.id },
      create: { bookingId: booking.id, customerId: booking.customerId, driverId: user.id },
      update: { driverId: user.id },
    });

    return {
      bookingId: booking.id,
      reference: booking.reference,
      customerId: booking.customerId,
      companyId: offer.driver.companyId,
      driverName: `${offer.driver.user.firstName} ${offer.driver.user.lastName}`,
      vehicleLabel: `${vehicle.make} ${vehicle.model} · ${vehicle.registrationNumber}`,
      others: otherPending,
      customerPhone: booking.pickupContactPhone,
    };
  });

  for (const other of outcome.others) emitToUser(other.driver.userId, 'dispatch:offer_cancelled', { offerId: other.id, bookingId: outcome.bookingId });
  emitToBooking(outcome.bookingId, 'booking:status', { bookingId: outcome.bookingId, status: 'DRIVER_ASSIGNED', message: 'Driver assigned' });
  emitToUser(outcome.customerId, 'booking:status', { bookingId: outcome.bookingId, status: 'DRIVER_ASSIGNED', message: 'Driver assigned' });
  emitToUser(user.id, 'booking:assigned', { bookingId: outcome.bookingId, reference: outcome.reference });
  if (outcome.companyId) emitToCompany(outcome.companyId, 'booking:status', { bookingId: outcome.bookingId, status: 'DRIVER_ASSIGNED' });

  void notifyUser({
    userId: outcome.customerId,
    title: 'Driver assigned',
    body: `${outcome.driverName} (${outcome.vehicleLabel}) is assigned to booking ${outcome.reference}. Track the trip live in the app.`,
    type: 'DRIVER_ASSIGNED',
    data: { bookingId: outcome.bookingId, reference: outcome.reference },
    sms: true,
  });
  return { bookingId: outcome.bookingId, status: 'DRIVER_ASSIGNED' };
}

/** Driver rejects an offer; the dispatcher immediately offers it to the next eligible driver. */
export async function rejectDispatchOffer(user: AuthUser, offerId: string, reason?: string): Promise<{ bookingId: string }> {
  if (!user.driverProfile) throw forbidden('Driver profile required');
  const driverId = user.driverProfile.id;
  const offer = await prisma.dispatchOffer.findUnique({ where: { id: offerId } });
  if (!offer) throw notFound('Offer not found');
  if (offer.driverId !== driverId) throw forbidden('This offer belongs to another driver');
  const now = new Date();
  if (offer.status !== 'PENDING') throw conflict('This offer has already been processed');
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.dispatchOffer.updateMany({
      where: { id: offerId, status: 'PENDING' },
      data: { status: 'REJECTED', respondedAt: now, declineReason: reason?.slice(0, 260) ?? null },
    });
    if (updated.count !== 1) throw conflict('This offer has already been processed');
    await tx.booking.updateMany({
      where: { id: offer.bookingId, status: 'SEARCHING_FOR_DRIVER' },
      data: { nextDispatchAt: now },
    });
    return { bookingId: offer.bookingId };
  });
  void dispatchOfferToNextDriver(result.bookingId).catch((err) => console.error('[dispatch] next dispatch after rejection failed', err));
  return result;
}

/** Expires timed-out offers and immediately offers those bookings to the next driver. */
export async function expireStaleOffers(): Promise<number> {
  const now = new Date();
  const stale = await prisma.dispatchOffer.findMany({
    where: { status: 'PENDING', expiresAt: { lte: now } },
    select: { id: true, bookingId: true, driver: { select: { userId: true } } },
    take: 200,
  });
  let expired = 0;
  for (const offer of stale) {
    const updated = await prisma.dispatchOffer.updateMany({
      where: { id: offer.id, status: 'PENDING' },
      data: { status: 'EXPIRED', respondedAt: now },
    });
    if (updated.count === 1) {
      expired += 1;
      emitToUser(offer.driver.userId, 'dispatch:offer_cancelled', { offerId: offer.id, bookingId: offer.bookingId, reason: 'expired' });
      await prisma.booking.updateMany({
        where: { id: offer.bookingId, status: 'SEARCHING_FOR_DRIVER' },
        data: { nextDispatchAt: now },
      });
      await dispatchOfferToNextDriver(offer.bookingId);
    }
  }
  return expired;
}

/** Scheduler tick: expire stale offers and start dispatch for due bookings. */
export async function runDispatchTick(): Promise<{ expired: number; dispatched: number }> {
  const expired = await expireStaleOffers();
  const now = new Date();
  const due = await prisma.booking.findMany({
    where: {
      status: 'SEARCHING_FOR_DRIVER',
      OR: [{ nextDispatchAt: { lte: now } }, { nextDispatchAt: null }],
      offers: { none: { status: 'PENDING' } },
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });
  let dispatched = 0;
  for (const booking of due) {
    const result = await dispatchOfferToNextDriver(booking.id);
    if (result) dispatched += 1;
  }
  return { expired, dispatched };
}

export interface ManualAssignInput {
  bookingId: string;
  driverId: string;
  vehicleId?: string;
  actor: AuthUser;
  companyId?: string | null;
}

/**
 * Manual assignment / reassignment by an administrator or an authorised company dispatcher.
 * Company users may only assign their own approved drivers and vehicles.
 */
export async function manualAssignDriver(input: ManualAssignInput): Promise<{ bookingId: string; status: BookingStatus }> {
  const { actor, bookingId, driverId } = input;
  const isAdmin = actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN';
  const isCompany = Boolean(input.companyId);

  if (!isAdmin && !isCompany) throw forbidden('Not authorised to assign drivers');
  if (isCompany) {
    const membership = actor.companyMemberships.find((m) => m.companyId === input.companyId);
    if (!membership) throw forbidden('You do not belong to this company');
  }

  const now = new Date();
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${bookingId})::bigint)`;
    const booking = await tx.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw notFound('Booking not found');
    if (booking.status === 'PENDING_CONFIRMATION') throw conflict('Booking is awaiting payment confirmation');
    if (!['SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING'].includes(booking.status)) {
      throw conflict(`Booking cannot be reassigned while ${booking.status}`);
    }
    if (isCompany && booking.companyId && booking.companyId !== input.companyId) {
      throw forbidden('This booking belongs to another transport company');
    }
    const driver = await tx.driverProfile.findUnique({
      where: { id: driverId },
      include: { user: { select: { id: true, firstName: true, lastName: true, status: true, deletedAt: true } }, assignedVehicles: true },
    });
    if (!driver || driver.deletedAt) throw notFound('Driver not found');
    if (driver.approvalStatus !== 'APPROVED' || driver.user.status !== 'ACTIVE' || driver.user.deletedAt) {
      throw unprocessable('Driver is not approved and active');
    }
    if (driver.licenseExpiry.getTime() <= now.getTime()) throw unprocessable('Driver licence has expired');
    if (isCompany && driver.companyId !== input.companyId) throw forbidden('Driver does not belong to your company');

    const weight = dec(booking.estimatedWeightKg);
    let vehicle: Vehicle | null = null;
    if (input.vehicleId) {
      vehicle = await tx.vehicle.findUnique({ where: { id: input.vehicleId } });
      if (!vehicle || vehicle.deletedAt) throw notFound('Vehicle not found');
      if (vehicle.approvalStatus !== 'APPROVED') throw unprocessable('Vehicle is not approved');
      if (isCompany && vehicle.companyId !== input.companyId) throw forbidden('Vehicle does not belong to your company');
      if (vehicle.category !== booking.vehicleCategory) throw unprocessable('Vehicle category does not match the booking');
      if (weight > 0 && dec(vehicle.maxLoadKg) < weight) throw unprocessable('Vehicle load capacity is too small for this booking');
      if (vehicle.assignedDriverId && vehicle.assignedDriverId !== driverId) throw conflict('Vehicle is assigned to another driver');
    } else {
      vehicle = await tx.vehicle.findFirst({
        where: {
          assignedDriverId: driverId,
          approvalStatus: 'APPROVED',
          deletedAt: null,
          category: booking.vehicleCategory,
          ...(weight > 0 ? { maxLoadKg: { gte: weight } } : {}),
          ...(isCompany ? { companyId: input.companyId as string } : {}),
        },
        orderBy: [{ isAvailable: 'desc' }, { createdAt: 'asc' }],
      });
      if (!vehicle) throw unprocessable('Driver has no approved vehicle for this booking');
    }

    if (driver.id !== booking.driverId) {
      const activeCount = await tx.booking.count({
        where: { driverId: driver.id, status: { in: ACTIVE }, id: { not: bookingId } },
      });
      if (activeCount > 0) throw conflict('Driver already has an active booking');
    }

    const previousDriverId = booking.driverId;
    const previousVehicleId = booking.vehicleId;
    const previousCompanyId = booking.companyId;
    const previousDriver = previousDriverId && previousDriverId !== driverId
      ? await tx.driverProfile.findUnique({ where: { id: previousDriverId }, include: { user: { select: { id: true } } } })
      : null;

    if (previousDriverId && previousDriverId !== driverId) {
      await tx.driverAssignment.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'REASSIGNED', endedAt: now } });
      await tx.driverAvailability.updateMany({ where: { driverId: previousDriverId }, data: { isAvailable: true } });
      if (previousVehicleId) await tx.vehicle.update({ where: { id: previousVehicleId }, data: { isAvailable: true } });
    }

    // Cancel any pending offers if the booking was still searching.
    const pendingOffers = await tx.dispatchOffer.findMany({
      where: { bookingId, status: 'PENDING' },
      select: { id: true, driver: { select: { userId: true } } },
    });
    if (pendingOffers.length) {
      await tx.dispatchOffer.updateMany({ where: { id: { in: pendingOffers.map((o) => o.id) } }, data: { status: 'CANCELLED', respondedAt: now } });
    }

    const targetCompanyId = isCompany ? (input.companyId as string) : driver.companyId ?? null;
    const updated = await tx.booking.updateMany({
      where: {
        id: bookingId,
        status: { in: ['SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING'] },
      },
      data: {
        status: 'DRIVER_ASSIGNED',
        driverId,
        vehicleId: vehicle.id,
        companyId: targetCompanyId,
        acceptedOfferId: null,
        nextDispatchAt: null,
      },
    });
    if (updated.count !== 1) throw conflict('Booking changed while assigning. Please retry.');

    const type: AssignmentType = previousDriverId ? 'REASSIGNMENT' : isCompany ? 'COMPANY_DISPATCH' : 'MANUAL';
    await tx.driverAssignment.create({ data: { bookingId, driverId, vehicleId: vehicle.id, assignedById: actor.id, type, status: 'ACTIVE', notes: input.vehicleId ? 'Manual assignment with selected vehicle' : null } });
    await tx.bookingStatusHistory.create({
      data: {
        bookingId,
        fromStatus: booking.status,
        toStatus: 'DRIVER_ASSIGNED',
        actorId: actor.id,
        actorRole: isCompany ? actor.role : 'ADMIN',
        note: previousDriverId ? 'Driver reassigned' : 'Driver assigned manually',
      },
    });

    if (driver.id !== booking.driverId) {
      await tx.driverAvailability.upsert({
        where: { driverId: driver.id },
        create: { driverId: driver.id, isOnline: false, isAvailable: false, serviceAreas: [] },
        update: { isAvailable: false },
      });
    }
    await tx.vehicle.update({ where: { id: vehicle.id }, data: { isAvailable: false } });
    await tx.conversation.upsert({
      where: { bookingId },
      create: { bookingId, customerId: booking.customerId, driverId: driver.user.id },
      update: { driverId: driver.user.id },
    });

    return {
      booking,
      driver,
      vehicle,
      previousDriver,
      previousCompanyId,
      targetCompanyId,
      pendingOffers,
      type,
    };
  });

  for (const offer of outcome.pendingOffers) emitToUser(offer.driver.userId, 'dispatch:offer_cancelled', { offerId: offer.id, bookingId });
  if (outcome.previousDriver) {
    emitToUser(outcome.previousDriver.userId, 'booking:unassigned', { bookingId });
    void notifyUser({
      userId: outcome.previousDriver.userId,
      title: 'Booking reassigned',
      body: `Booking ${outcome.booking.reference} has been reassigned by the dispatcher.`,
      type: 'BOOKING_CANCELLED',
      data: { bookingId },
    });
  }
  emitToBooking(bookingId, 'booking:status', { bookingId, status: 'DRIVER_ASSIGNED', message: 'Driver assigned' });
  emitToUser(outcome.booking.customerId, 'booking:status', { bookingId, status: 'DRIVER_ASSIGNED', message: 'Driver assigned' });
  emitToUser(outcome.driver.user.id, 'booking:assigned', { bookingId, reference: outcome.booking.reference });
  emitToCompany(outcome.targetCompanyId ?? '', 'booking:status', { bookingId, status: 'DRIVER_ASSIGNED' });

  void notifyUser({
    userId: outcome.booking.customerId,
    title: 'Driver assigned',
    body: `${outcome.driver.user.firstName} ${outcome.driver.user.lastName} (${outcome.vehicle.make} ${outcome.vehicle.model} · ${outcome.vehicle.registrationNumber}) will handle booking ${outcome.booking.reference}.`,
    type: 'DRIVER_ASSIGNED',
    data: { bookingId, reference: outcome.booking.reference },
    sms: true,
  });
  void notifyUser({
    userId: outcome.driver.user.id,
    title: 'Booking assigned to you',
    body: `You have been assigned booking ${outcome.booking.reference}: ${outcome.booking.pickupLabel} → ${outcome.booking.destinationLabel}.`,
    type: 'BOOKING_REQUEST',
    data: { bookingId, reference: outcome.booking.reference },
  });
  return { bookingId, status: 'DRIVER_ASSIGNED' };
}

export async function listDispatchPool(companyId: string) {
  const regions = await prisma.operatingRegion.findMany({ where: { isActive: true } });
  const bookings = await prisma.booking.findMany({
    where: { status: 'SEARCHING_FOR_DRIVER' },
    orderBy: { createdAt: 'asc' },
    take: 100,
    include: {
      customer: { select: { firstName: true, lastName: true } },
      cargoCategory: { select: { name: true } },
    },
  });
  const inRegion = bookings.filter((b) => {
    const lat = Number(b.pickupLat);
    const lng = Number(b.pickupLng);
    return regions.some((r) => haversineKm({ lat, lng }, { lat: Number(r.centerLat), lng: Number(r.centerLng) }) <= r.radiusKm);
  });
  return inRegion.map((b) => ({
    id: b.id,
    reference: b.reference,
    serviceType: b.serviceType,
    vehicleCategory: b.vehicleCategory,
    pickupLabel: b.pickupLabel,
    destinationLabel: b.destinationLabel,
    distanceKm: b.distanceKm,
    estimatedWeightKg: b.estimatedWeightKg,
    createdAt: b.createdAt,
    customerName: `${b.customer.firstName} ${b.customer.lastName}`,
    cargoCategory: b.cargoCategory?.name ?? null,
  }));
}
