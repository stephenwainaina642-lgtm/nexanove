import { BookingStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { forbidden, notFound } from '../lib/errors';
import { dec, round2 } from '../lib/utils';
import { ACTIVE_BOOKING_STATUSES } from '../lib/constants';
import { AuthUser } from '../middleware/auth';
import { emitToBooking, emitToCompany, emitToUser } from '../realtime/emitter';
import { haversineKm } from './geo';
import { canAccessBooking } from './booking';

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).optional(),
  speedKph: z.number().min(0).max(400).optional(),
  heading: z.number().min(0).max(360).optional(),
  bookingId: z.string().optional(),
});

export type LocationInput = z.infer<typeof locationSchema>;

const ACTIVE = [...ACTIVE_BOOKING_STATUSES] as BookingStatus[];

/**
 * Persists a driver's live location and publishes it only to the currently assigned booking room.
 * Offline drivers or drivers without an active booking never broadcast their location.
 */
export async function updateDriverLocation(
  user: AuthUser,
  input: LocationInput,
): Promise<{ locationId: string; activeBookingId: string | null; recordedAt: Date }> {
  const driver = user.driverProfile;
  if (!driver) throw forbidden('Driver profile required');
  const now = new Date();

  const active = await prisma.booking.findFirst({
    where: { driverId: driver.id, status: { in: ACTIVE } },
    select: { id: true, companyId: true, status: true },
  });
  const activeBookingId = active?.id ?? null;

  const [location, profile] = await prisma.$transaction([
    prisma.driverLocation.create({
      data: {
        driverId: driver.id,
        bookingId: activeBookingId,
        lat: input.lat,
        lng: input.lng,
        accuracyM: input.accuracy,
        speedKph: input.speedKph,
        heading: input.heading,
        recordedAt: now,
      },
    }),
    prisma.driverProfile.update({
      where: { id: driver.id },
      data: { lastLat: input.lat, lastLng: input.lng, lastLocationAt: now },
    }),
    prisma.driverAvailability.upsert({
      where: { driverId: driver.id },
      create: { driverId: driver.id, isOnline: true, isAvailable: true, serviceAreas: [], lastHeartbeatAt: now },
      update: { lastHeartbeatAt: now },
    }),
  ]);

  if (activeBookingId) {
    const payload = {
      bookingId: activeBookingId,
      driverId: driver.id,
      lat: input.lat,
      lng: input.lng,
      accuracyM: input.accuracy ?? null,
      speedKph: input.speedKph ?? null,
      heading: input.heading ?? null,
      status: active?.status,
      recordedAt: now.toISOString(),
    };
    emitToBooking(activeBookingId, 'booking:location', payload);
    if (active?.companyId) emitToCompany(active.companyId, 'fleet:location', payload);
  }
  emitToUser(user.id, 'driver:location_ack', { recordedAt: now.toISOString(), activeBookingId });
  // Touch profile to keep the variable referenced for future cache invalidation hooks.
  void profile;
  return { locationId: location.id, activeBookingId, recordedAt: now };
}

/** Authorization-aware tracking snapshot. Driver coordinates are only exposed during active trips. */
export async function getTrackingSnapshot(user: AuthUser, bookingId: string) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      driver: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
      vehicle: { select: { id: true, make: true, model: true, registrationNumber: true, category: true } },
    },
  });
  if (!booking) throw notFound('Booking not found');
  if (!canAccessBooking(user, booking)) throw forbidden('You do not have access to this booking');

  const inProgress = (ACTIVE as string[]).includes(booking.status);
  let driver:
    | {
        lat: number;
        lng: number;
        accuracyM: number | null;
        speedKph: number | null;
        heading: number | null;
        recordedAt: string;
        updatedAt: string;
      }
    | null = null;

  if (inProgress && booking.driver && booking.driver.lastLat !== null && booking.driver.lastLng !== null) {
    driver = {
      lat: Number(booking.driver.lastLat),
      lng: Number(booking.driver.lastLng),
      accuracyM: null,
      speedKph: null,
      heading: null,
      recordedAt: (booking.driver.lastLocationAt ?? new Date()).toISOString(),
      updatedAt: (booking.driver.lastLocationAt ?? new Date()).toISOString(),
    };
  }

  let distanceRemainingKm: number | null = null;
  let etaMin: number | null = null;
  if (inProgress && driver) {
    const targetLat = Number(booking.destinationLat);
    const targetLng = Number(booking.destinationLng);
    distanceRemainingKm = round2(haversineKm({ lat: driver.lat, lng: driver.lng }, { lat: targetLat, lng: targetLng }) * 1.32);
    etaMin = Math.max(1, Math.round((distanceRemainingKm / 28) * 60));
  }

  return {
    bookingId: booking.id,
    reference: booking.reference,
    status: booking.status,
    pickup: { label: booking.pickupLabel, address: booking.pickupAddress, lat: Number(booking.pickupLat), lng: Number(booking.pickupLng) },
    destination: {
      label: booking.destinationLabel,
      address: booking.destinationAddress,
      lat: Number(booking.destinationLat),
      lng: Number(booking.destinationLng),
    },
    routePolyline: booking.routePolyline,
    distanceRemainingKm,
    etaMin,
    driver: driver ? { ...driver, name: booking.driver?.user ? `${booking.driver.user.firstName} ${booking.driver.user.lastName}` : null, ratingAvg: dec(booking.driver?.ratingAvg) } : null,
    vehicle: booking.vehicle,
    updatedAt: new Date().toISOString(),
  };
}

/** Marks online drivers offline when their app has stopped sending heartbeats and they have no active trip. */
export async function autoOfflineInactiveDrivers(inactivityMinutes: number): Promise<number> {
  const cutoff = new Date(Date.now() - inactivityMinutes * 60_000);
  const stale = await prisma.driverAvailability.findMany({
    where: {
      isOnline: true,
      OR: [{ lastHeartbeatAt: { lt: cutoff } }, { lastHeartbeatAt: null }],
      driver: { bookings: { none: { status: { in: ACTIVE } } } },
    },
    include: { driver: { select: { userId: true } } },
    take: 200,
  });
  let count = 0;
  for (const availability of stale) {
    const updated = await prisma.driverAvailability.updateMany({
      where: { id: availability.id, isOnline: true },
      data: { isOnline: false, isAvailable: true },
    });
    if (updated.count === 1) {
      count += 1;
      emitToUser(availability.driver.userId, 'driver:status', { isOnline: false, reason: 'inactivity' });
    }
  }
  return count;
}
