import crypto from 'crypto';
import { BookingStatus, FilePurpose, PhotoKind, Prisma, Role, TransactionType } from '@prisma/client';
import { AuthUser } from '../middleware/auth';
import { prisma, Tx } from '../lib/prisma';
import { badRequest, conflict, forbidden, notFound, serviceUnavailable, unprocessable } from '../lib/errors';
import { D, dec, generateNumericCode, generateReference, hmac, round2 } from '../lib/utils';
import { getSetting, getNumberSetting } from '../lib/settings';
import env from '../config/env';
import { ACTIVE_BOOKING_STATUSES } from '../lib/constants';
import { hasCompanyPermission } from '../lib/permissions';
import { commissionFor, type PricingBreakdown } from './pricing';
import { quoteInputSchema, createBookingSchema } from '../schemas/booking';
import { z } from 'zod';
import { emitToBooking, emitToCompany, emitToUser } from '../realtime/emitter';
import { notifyUser } from './notify';
import { startDispatchForBooking } from './dispatch';

export const BOOKING_INCLUDE = {
  customer: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, avatarUrl: true } },
  vehicle: { include: { categoryConfig: true } },
  driver: {
    include: {
      user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, avatarUrl: true } },
    },
  },
  company: { select: { id: true, name: true, phone: true } },
  cargoCategory: true,
  items: { orderBy: { createdAt: 'asc' } },
  photos: { orderBy: { createdAt: 'asc' } },
  statusHistory: {
    orderBy: { createdAt: 'asc' },
    include: { actor: { select: { id: true, firstName: true, lastName: true, role: true } } },
  },
  assignments: {
    orderBy: { assignedAt: 'desc' },
    include: {
      vehicle: { select: { id: true, registrationNumber: true, make: true, model: true } },
      driver: { include: { user: { select: { firstName: true, lastName: true } } } },
    },
  },
  offers: {
    orderBy: { offeredAt: 'desc' },
    take: 30,
    include: {
      driver: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
    },
  },
  payments: {
    orderBy: { createdAt: 'desc' },
    include: { statusHistory: { orderBy: { createdAt: 'asc' } }, refunds: { orderBy: { createdAt: 'desc' } } },
  },
  conversation: { select: { id: true, lastMessageAt: true } },
  reviews: true,
  disputes: { orderBy: { createdAt: 'desc' }, include: { evidence: true, refunds: true } },
  refunds: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.BookingInclude;

export type BookingDetail = Prisma.BookingGetPayload<{ include: typeof BOOKING_INCLUDE }>;

export type CreateBookingInput = z.infer<typeof createBookingSchema>;

interface ViewerFlags {
  isAdmin: boolean;
  isCustomer: boolean;
  isAssignedDriver: boolean;
  isCompanyStaff: boolean;
}

/** Minimal booking shape needed for access checks (works with narrow selects too). */
export interface BookingAccessShape {
  customerId: string;
  companyId: string | null;
  driver: { userId: string } | null;
}

export function viewerFlags(user: AuthUser, booking: BookingAccessShape): ViewerFlags {
  const isAdmin = user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN;
  const isCustomer = booking.customerId === user.id;
  const isAssignedDriver = Boolean(booking.driver && booking.driver.userId === user.id);
  const membership = booking.companyId ? user.companyMemberships.find((m) => m.companyId === booking.companyId) : undefined;
  const isCompanyStaff = Boolean(
    membership &&
      membership.role !== Role.DRIVER &&
      (hasCompanyPermission(membership, 'bookings.view') || hasCompanyPermission(membership, 'fleet.track')),
  );
  return { isAdmin, isCustomer, isAssignedDriver, isCompanyStaff };
}

export function canAccessBooking(user: AuthUser, booking: BookingAccessShape): boolean {
  const flags = viewerFlags(user, booking);
  return flags.isAdmin || flags.isCustomer || flags.isAssignedDriver || flags.isCompanyStaff;
}

export function assertCanAccessBooking(user: AuthUser, booking: BookingAccessShape): void {
  if (!canAccessBooking(user, booking)) throw forbidden('You do not have access to this booking');
}

/** Removes sensitive fields and hides delivery OTP / phone numbers / offers from unauthorised viewers. */
export function presentBooking(booking: BookingDetail, user: AuthUser): Record<string, unknown> {
  const flags = viewerFlags(user, booking);
  const out = JSON.parse(JSON.stringify(booking)) as Record<string, unknown> & {
    driver?: { userId?: string; user?: Record<string, unknown> } | null;
    customer?: Record<string, unknown>;
    offers?: unknown;
    payments?: unknown;
    conversation?: unknown;
  };
  delete out.deliveryOtpHash;
  if (!flags.isCustomer && !flags.isAdmin) delete out.deliveryOtpCode;
  if (out.driver?.user) {
    delete out.driver.user.email;
    if (!(flags.isAdmin || flags.isAssignedDriver || flags.isCompanyStaff)) delete out.driver.user.phone;
  }
  if (out.customer) {
    if (!(flags.isAdmin || flags.isAssignedDriver || flags.isCompanyStaff || flags.isCustomer)) {
      delete out.customer.phone;
      delete out.customer.email;
    }
  }
  if (!flags.isAdmin) delete out.offers;
  if (!(flags.isAdmin || flags.isCustomer)) delete out.payments;
  out.viewer = flags;
  return out;
}

export async function getBookingDetail(bookingId: string, tx: Tx = prisma): Promise<BookingDetail> {
  const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: BOOKING_INCLUDE });
  if (!booking) throw notFound('Booking not found');
  return booking;
}

export async function getBookingForUser(user: AuthUser, bookingId: string): Promise<Record<string, unknown>> {
  const booking = await getBookingDetail(bookingId);
  assertCanAccessBooking(user, booking);
  return presentBooking(booking, user);
}

export async function addStatusHistory(
  tx: Tx,
  data: {
    bookingId: string;
    fromStatus: BookingStatus | null;
    toStatus: BookingStatus;
    actorId?: string | null;
    actorRole?: string | null;
    note?: string | null;
    lat?: number | null;
    lng?: number | null;
  },
): Promise<void> {
  await tx.bookingStatusHistory.create({
    data: {
      bookingId: data.bookingId,
      fromStatus: data.fromStatus ?? undefined,
      toStatus: data.toStatus,
      actorId: data.actorId ?? null,
      actorRole: data.actorRole ?? null,
      note: data.note ?? null,
      lat: data.lat ?? null,
      lng: data.lng ?? null,
    },
  });
}

export const deliveryOtpHash = (bookingId: string, otp: string): string => hmac(`${bookingId}:${otp}`, env.JWT_ACCESS_SECRET);

export function verifyDeliveryOtp(booking: { id: string; deliveryOtpHash: string | null }, otp: string | undefined): boolean {
  if (!booking.deliveryOtpHash || !otp) return false;
  const expected = Buffer.from(booking.deliveryOtpHash);
  const actual = Buffer.from(deliveryOtpHash(booking.id, otp.trim()));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export async function createConversationIfMissing(tx: Tx, booking: { id: string; customerId: string; driverId: string | null }, driverUserId: string | null) {
  if (!driverUserId) return null;
  return tx.conversation.upsert({
    where: { bookingId: booking.id },
    create: { bookingId: booking.id, customerId: booking.customerId, driverId: driverUserId },
    update: { driverId: driverUserId },
  });
}

/**
 * Creates a booking from a server-issued quote. All monetary values come from the quote snapshot,
 * never from client-supplied prices. M-Pesa bookings remain PENDING_CONFIRMATION until the
 * payment is verified server-side; cash bookings enter dispatch immediately.
 */
export async function createBookingFromQuote(user: AuthUser, input: CreateBookingInput): Promise<BookingDetail> {
  const quote = await prisma.pricingQuote.findUnique({ where: { quoteRef: input.quoteRef }, include: { pricingConfig: true } });
  if (!quote) throw notFound('Quote not found');
  if (quote.customerId !== user.id) throw forbidden('This quote belongs to another customer');
  if (quote.expiresAt.getTime() < Date.now()) throw unprocessable('This quote has expired. Request a new estimate.');
  const existing = await prisma.booking.findUnique({ where: { quoteId: quote.id } });
  if (existing) throw conflict('This quote has already been used for a booking');

  const quoteInput = quoteInputSchema.parse(quote.input);
  const details = quoteInput.details;
  const settings = await Promise.all([
    getSetting<Record<string, unknown>>('booking_rules'),
    getSetting<Record<string, unknown>>('payment'),
    getSetting<Record<string, unknown>>('cancellation'),
  ]);
  const [bookingRules, paymentSettings, cancellationSettings] = settings;

  // Scheduling rules
  let scheduledAt: Date | null = null;
  if (input.isScheduled) {
    if (!input.scheduledAt) throw unprocessable('scheduledAt is required for scheduled bookings');
    scheduledAt = new Date(input.scheduledAt);
    const minLead = new Date(Date.now() + getNumberSetting(bookingRules, 'minScheduleLeadMinutes', 30) * 60_000);
    const maxAhead = new Date(Date.now() + getNumberSetting(bookingRules, 'maxScheduledDaysAhead', 30) * 86_400_000);
    if (Number.isNaN(scheduledAt.getTime())) throw unprocessable('Invalid scheduledAt date');
    if (scheduledAt < minLead) throw unprocessable(`Scheduled bookings must be at least ${getNumberSetting(bookingRules, 'minScheduleLeadMinutes', 30)} minutes from now`);
    if (scheduledAt > maxAhead) throw unprocessable(`Scheduled bookings can be at most ${getNumberSetting(bookingRules, 'maxScheduledDaysAhead', 30)} days ahead`);
  } else if (!getBoolean(bookingRules.allowImmediateBooking, true)) {
    throw unprocessable('Immediate bookings are currently disabled. Please schedule your booking.');
  }
  if (input.isScheduled !== Boolean(details.isScheduled)) {
    throw unprocessable('Booking schedule type does not match the quote. Request a new quote.');
  }

  // Payment method gates
  if (input.paymentMethod === 'CASH' && paymentSettings.cashEnabled === false) throw unprocessable('Cash payments are currently disabled');
  if (input.paymentMethod === 'MPESA') {
    if (paymentSettings.mpesaEnabled === false) throw unprocessable('M-Pesa payments are currently disabled');
    if (!process.env.MPESA_CONSUMER_KEY || !process.env.MPESA_CONSUMER_SECRET || !process.env.MPESA_SHORTCODE || !process.env.MPESA_PASSKEY || !process.env.MPESA_CALLBACK_URL) {
      throw serviceUnavailable('M-Pesa is not configured yet. Choose cash or contact support.');
    }
  }
  if (input.paymentMethod === 'CARD') throw serviceUnavailable('Card payments are not available yet. Choose cash or M-Pesa.');
  if (input.paymentMethod === 'BUSINESS_ACCOUNT') {
    if (paymentSettings.businessAccountEnabled !== true) throw serviceUnavailable('Business account billing is not enabled');
  }

  // Max active bookings per customer
  const maxActive = getNumberSetting(bookingRules, 'maxActiveBookingsPerCustomer', 5);
  const activeCount = await prisma.booking.count({
    where: { customerId: user.id, status: { in: ['PENDING_CONFIRMATION', 'SEARCHING_FOR_DRIVER', ...ACTIVE_BOOKING_STATUSES] } },
  });
  if (activeCount >= maxActive) throw unprocessable(`You already have ${activeCount} active bookings. Complete or cancel one before booking again.`);

  // Validate photos belong to the customer
  const photoFileIds = input.photoFileIds ?? [];
  if (photoFileIds.length) {
    const files = await prisma.fileAsset.findMany({ where: { id: { in: photoFileIds }, ownerId: user.id } });
    if (files.length !== photoFileIds.length) throw unprocessable('One or more cargo photos are invalid');
  }

  const scheduledLeadMs = getNumberSetting(bookingRules, 'scheduledLeadMinutes', 30) * 60_000;
  const dispatchAt = scheduledAt ? new Date(Math.max(Date.now(), scheduledAt.getTime() - scheduledLeadMs)) : new Date();
  const breakdown = quote.breakdown as unknown as Partial<PricingBreakdown>;
  const commissionRate = dec(Number(breakdown.commissionRatePercent ?? 0));
  const totalAmount = dec(quote.total);
  const platformFee = round2(((totalAmount - dec(quote.taxAmount)) * commissionRate) / 100);
  const providerEarning = round2(totalAmount - dec(quote.taxAmount) - platformFee);
  const startStatus: BookingStatus = input.paymentMethod === 'CASH' ? 'SEARCHING_FOR_DRIVER' : 'PENDING_CONFIRMATION';

  const booking = await prisma.$transaction(async (tx) => {
    // Consume promotion inside the transaction and re-check limits
    const promoId = typeof (quote.input as Record<string, unknown>)?.promoId === 'string' ? ((quote.input as Record<string, unknown>).promoId as string) : null;
    if (promoId && dec(quote.discountAmount) > 0) {
      const promo = await tx.promotion.findUnique({ where: { id: promoId } });
      const now = new Date();
      if (!promo || !promo.isActive || promo.validFrom > now || promo.validUntil < now) throw unprocessable('The promotion on this quote is no longer valid');
      if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) throw unprocessable('The promotion usage limit has been reached');
      const usedByUser = await tx.promotionRedemption.count({ where: { promotionId: promo.id, userId: user.id } });
      if (usedByUser >= promo.perUserLimit) throw unprocessable('You have already used this promotion code');
      await tx.promotion.update({ where: { id: promo.id }, data: { usedCount: { increment: 1 } } });
    }

    const otpCode = generateNumericCode(4);
    const created = await tx.booking.create({
      data: {
        reference: generateReference('NXM', 4),
        customerId: user.id,
        serviceType: quote.serviceType,
        status: startStatus,
        vehicleCategory: quote.vehicleCategory,
        pickupLabel: input.pickup.label,
        pickupAddress: input.pickup.address,
        pickupLat: input.pickup.lat,
        pickupLng: input.pickup.lng,
        pickupContactName: input.pickupContactName ?? input.pickup.contactName ?? `${user.firstName} ${user.lastName}`,
        pickupContactPhone: input.pickupContactPhone ?? input.pickup.contactPhone ?? user.phone,
        pickupInstructions: input.pickup.instructions,
        destinationLabel: input.destination.label,
        destinationAddress: input.destination.address,
        destinationLat: input.destination.lat,
        destinationLng: input.destination.lng,
        destinationContactName: input.destinationContactName ?? input.destination.contactName ?? `${user.firstName} ${user.lastName}`,
        destinationContactPhone: input.destinationContactPhone ?? input.destination.contactPhone ?? user.phone,
        destinationInstructions: input.destination.instructions,
        distanceKm: quote.distanceKm,
        durationMin: quote.durationMin,
        routePolyline: quote.routePolyline === null ? Prisma.JsonNull : (quote.routePolyline as Prisma.InputJsonValue),
        isScheduled: input.isScheduled,
        scheduledAt,
        cargoName: details.cargoName,
        cargoCategoryId: await resolveCargoCategoryId(tx, details.cargoCategoryCode),
        itemCount: details.itemCount ?? input.items?.reduce((sum, i) => sum + i.quantity, 0) ?? 0,
        estimatedWeightKg: details.estimatedWeightKg ?? 0,
        cargoLengthCm: details.cargoLengthCm,
        cargoWidthCm: details.cargoWidthCm,
        cargoHeightCm: details.cargoHeightCm,
        specialHandling: details.specialHandling,
        isFragile: details.isFragile ?? false,
        propertyType: details.propertyType,
        rooms: details.rooms,
        floors: details.floors,
        hasElevator: details.hasElevator,
        furnitureCount: details.furnitureCount,
        packingRequired: Boolean(details.packingRequired || details.additionalServices?.includes('PACKING')),
        loadingRequired: Boolean(details.loadingRequired || details.additionalServices?.includes('LOADING')),
        unloadingRequired: Boolean(details.unloadingRequired || details.additionalServices?.includes('UNLOADING')),
        additionalServices: details.additionalServices ?? [],
        notes: input.notes ?? details.notes,
        passengerCount: details.passengerCount,
        tripPurpose: details.tripPurpose,
        quoteId: quote.id,
        pricingConfigId: quote.pricingConfigId,
        currency: quote.currency,
        baseFare: Number(breakdown.baseFare ?? 0),
        distanceCharge: Number(breakdown.distanceCharge ?? 0),
        vehicleCharge: Number(breakdown.vehicleCharge ?? 0),
        weightSurcharge: Number(breakdown.weightSurcharge ?? 0),
        servicesCharge: Number(breakdown.servicesCharge ?? 0),
        waitingCharge: Number(breakdown.waitingCharge ?? 0),
        insuranceCharge: Number(breakdown.insuranceCharge ?? 0),
        subtotal: quote.subtotal,
        discountAmount: quote.discountAmount,
        taxAmount: quote.taxAmount,
        totalAmount: quote.total,
        platformFee: D(platformFee),
        providerEarning: D(providerEarning),
        commissionRate,
        promoCode: quoteInput.promoCode?.trim().toUpperCase() || null,
        breakdown: quote.breakdown as Prisma.InputJsonValue,
        paymentMethod: input.paymentMethod,
        paymentStatus: 'PENDING',
        dispatchAttempts: 0,
        nextDispatchAt: startStatus === 'SEARCHING_FOR_DRIVER' ? dispatchAt : null,
        deliveryOtpCode: otpCode,
        deliveryOtpHash: deliveryOtpHash('', otpCode), // replaced below with booking id bound hash
      },
      include: { driver: true },
    });
    // Bind the delivery OTP hash to the generated booking id.
    await tx.booking.update({ where: { id: created.id }, data: { deliveryOtpHash: deliveryOtpHash(created.id, otpCode) } });

    if (promoId && dec(quote.discountAmount) > 0) {
      await tx.promotionRedemption.create({ data: { promotionId: promoId, userId: user.id, bookingId: created.id, discountAmount: quote.discountAmount } });
    }

    if (input.items?.length) {
      await tx.bookingItem.createMany({
        data: input.items.map((item) => ({
          bookingId: created.id,
          name: item.name,
          description: item.description,
          quantity: item.quantity,
          weightKg: item.weightKg,
          lengthCm: item.lengthCm,
          widthCm: item.widthCm,
          heightCm: item.heightCm,
          isFragile: item.isFragile ?? false,
        })),
      });
    }
    if (photoFileIds.length) {
      const files = await tx.fileAsset.findMany({ where: { id: { in: photoFileIds } } });
      for (const file of files) {
        await tx.bookingPhoto.create({
          data: { bookingId: created.id, uploadedById: user.id, kind: 'CARGO', fileId: file.id, storageKey: file.storageKey },
        });
        await tx.fileAsset.update({ where: { id: file.id }, data: { bookingId: created.id, purpose: 'CARGO_PHOTO' } });
      }
    }

    await addStatusHistory(tx, {
      bookingId: created.id,
      fromStatus: null,
      toStatus: startStatus,
      actorId: user.id,
      actorRole: user.role,
      note: startStatus === 'PENDING_CONFIRMATION' ? 'Booking created; awaiting payment confirmation' : 'Booking confirmed; searching for a driver',
    });

    const paymentRef = generateReference('PAY', 4);
    const method = input.paymentMethod;
    const provider = method === 'CASH' ? 'CASH' : method === 'MPESA' ? 'MPESA_DARAJA' : method === 'BUSINESS_ACCOUNT' ? 'BUSINESS_ACCOUNT' : 'CARD_PROVIDER';
    await tx.payment.create({
      data: {
        reference: paymentRef,
        bookingId: created.id,
        customerId: user.id,
        amount: quote.total,
        currency: quote.currency,
        method,
        provider,
        status: 'PENDING',
        idempotencyKey: `${created.id}:${paymentRef}`,
        phoneNumber: input.mpesaPhone ?? null,
        statusHistory: { create: { status: 'PENDING', note: 'Payment initiated' } },
      },
    });

    return tx.booking.findUniqueOrThrow({ where: { id: created.id }, include: BOOKING_INCLUDE });
  });

  if (input.paymentMethod === 'CASH') {
    void startDispatchForBooking(booking.id).catch((err) => console.error('[dispatch] initial dispatch failed', err));
    void notifyUser({
      userId: user.id,
      title: 'Booking received',
      body: `Your booking ${booking.reference} has been received. We are searching for a driver.`,
      type: 'BOOKING_RECEIVED',
      data: { bookingId: booking.id, reference: booking.reference },
      sms: true,
    });
  } else {
    void notifyUser({
      userId: user.id,
      title: 'Booking awaiting payment',
      body: `Complete payment for booking ${booking.reference} to start matching with a driver.`,
      type: 'PAYMENT_PENDING',
      data: { bookingId: booking.id, reference: booking.reference },
    });
  }
  return booking;
}

async function resolveCargoCategoryId(tx: Tx, code: string | undefined): Promise<string | null> {
  if (!code) return null;
  const category = await tx.cargoCategory.findUnique({ where: { code } });
  return category?.id ?? null;
}

const getBoolean = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

/**
 * Called after a server-verified payment succeeds. Moves PENDING_CONFIRMATION bookings to
 * SEARCHING_FOR_DRIVER and triggers dispatch. Safe to call idempotently from payment webhooks.
 */
export async function activateBookingAfterPayment(bookingId: string): Promise<BookingStatus | null> {
  const result = await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return null;
    if (booking.status !== 'PENDING_CONFIRMATION') return booking.status;
    const rules = await getSetting<Record<string, unknown>>('booking_rules');
    const leadMs = getNumberSetting(rules, 'scheduledLeadMinutes', 30) * 60_000;
    const dispatchAt = booking.scheduledAt ? new Date(Math.max(Date.now(), booking.scheduledAt.getTime() - leadMs)) : new Date();
    await tx.booking.update({
      where: { id: bookingId },
      data: { status: 'SEARCHING_FOR_DRIVER', paymentStatus: 'SUCCEEDED', nextDispatchAt: dispatchAt },
    });
    await addStatusHistory(tx, {
      bookingId,
      fromStatus: 'PENDING_CONFIRMATION',
      toStatus: 'SEARCHING_FOR_DRIVER',
      actorId: booking.customerId,
      actorRole: 'SYSTEM',
      note: 'Payment confirmed; searching for a driver',
    });
    return 'SEARCHING_FOR_DRIVER' as BookingStatus;
  });
  if (result === 'SEARCHING_FOR_DRIVER') {
    const fresh = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (fresh && (!fresh.nextDispatchAt || fresh.nextDispatchAt.getTime() <= Date.now())) {
      void startDispatchForBooking(bookingId).catch((err) => console.error('[dispatch] post-payment dispatch failed', err));
    }
  }
  return result;
}

/** Registers uploaded proof photos for a booking. Used during driver transitions. */
async function attachProofPhotos(
  tx: Tx,
  bookingId: string,
  uploaderId: string,
  fileIds: string[] | undefined,
  kind: Extract<PhotoKind, 'CARGO' | 'PICKUP' | 'DELIVERY' | 'SIGNATURE'>,
): Promise<number> {
  if (!fileIds?.length) return 0;
  const files = await tx.fileAsset.findMany({ where: { id: { in: fileIds }, ownerId: uploaderId } });
  if (files.length !== fileIds.length) throw unprocessable('One or more uploaded files are invalid');
  let attached = 0;
  for (const file of files) {
    const already = await tx.bookingPhoto.findFirst({ where: { bookingId, fileId: file.id, kind } });
    if (already) continue;
    await tx.bookingPhoto.create({ data: { bookingId, uploadedById: uploaderId, kind, fileId: file.id, storageKey: file.storageKey } });
    const purpose: FilePurpose = kind === 'PICKUP' ? 'PICKUP_PROOF' : kind === 'DELIVERY' ? 'DELIVERY_PROOF' : kind === 'SIGNATURE' ? 'SIGNATURE' : 'CARGO_PHOTO';
    await tx.fileAsset.update({ where: { id: file.id }, data: { bookingId, purpose } });
    attached += 1;
  }
  return attached;
}

export type DriverAction = 'NAVIGATE' | 'ARRIVE' | 'START_LOADING' | 'START_TRIP' | 'ARRIVE_DESTINATION' | 'START_UNLOADING' | 'COMPLETE';

const DRIVER_TRANSITIONS: Record<DriverAction, { from: BookingStatus[]; to: BookingStatus }> = {
  NAVIGATE: { from: ['DRIVER_ASSIGNED'], to: 'DRIVER_ARRIVING' },
  ARRIVE: { from: ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING'], to: 'AT_PICKUP' },
  START_LOADING: { from: ['AT_PICKUP'], to: 'LOADING' },
  START_TRIP: { from: ['LOADING'], to: 'IN_TRANSIT' },
  ARRIVE_DESTINATION: { from: ['IN_TRANSIT'], to: 'AT_DESTINATION' },
  START_UNLOADING: { from: ['AT_DESTINATION'], to: 'UNLOADING' },
  COMPLETE: { from: ['UNLOADING'], to: 'COMPLETED' },
};

const DRIVER_STATUS_MESSAGES: Record<DriverAction, string> = {
  NAVIGATE: 'Driver is on the way to pickup',
  ARRIVE: 'Driver has arrived at pickup',
  START_LOADING: 'Loading has started',
  START_TRIP: 'Cargo picked up — trip started',
  ARRIVE_DESTINATION: 'Driver has arrived at destination',
  START_UNLOADING: 'Unloading has started',
  COMPLETE: 'Delivery completed',
};

/**
 * Advances a booking through the driver workflow with strict transition checks.
 * Financial settlement is performed server-side on COMPLETE; drivers cannot alter amounts.
 */
export async function applyDriverAction(
  user: AuthUser,
  bookingId: string,
  action: DriverAction,
  input: {
    note?: string;
    lat?: number;
    lng?: number;
    otp?: string;
    pickupPhotoFileIds?: string[];
    deliveryPhotoFileIds?: string[];
    signatureFileId?: string;
  },
): Promise<{ bookingId: string; status: BookingStatus; message: string }> {
  if (!user.driverProfile) throw forbidden('Driver profile required');
  const driverId = user.driverProfile.id;
  const rule = DRIVER_TRANSITIONS[action];

  const outcome = await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: { driver: true } });
    if (!booking) throw notFound('Booking not found');
    if (booking.driverId !== driverId || booking.driver?.userId !== user.id) throw forbidden('This booking is not assigned to you');
    if (!rule.from.includes(booking.status)) {
      throw conflict(`Action ${action} is not allowed while booking is ${booking.status}`, { currentStatus: booking.status, allowedFrom: rule.from });
    }
    const now = new Date();
    const data: Prisma.BookingUpdateInput = { status: rule.to };
    const actorRole = 'DRIVER';

    if (action === 'ARRIVE') data.pickupConfirmedAt = now;
    if (action === 'START_TRIP') {
      const provided = await attachProofPhotos(tx, bookingId, user.id, input.pickupPhotoFileIds, 'PICKUP');
      const count = await tx.bookingPhoto.count({ where: { bookingId, kind: { in: ['PICKUP', 'CARGO'] } } });
      if (count + provided === 0) throw unprocessable('Upload at least one pickup photo before starting the journey');
      data.startedAt = now;
      if (!booking.deliveryOtpCode) {
        // OTP is generated at booking creation; this is a safety net for legacy rows.
        const otp = generateNumericCode(4);
        data.deliveryOtpCode = otp;
        data.deliveryOtpHash = deliveryOtpHash(bookingId, otp);
        data.deliveryOtpGeneratedAt = now;
      }
    }
    if (action === 'ARRIVE_DESTINATION') data.arrivedAtDestinationAt = now;
    if (action === 'COMPLETE') {
      if (!verifyDeliveryOtp(booking, input.otp)) throw badRequest('Invalid or missing delivery OTP. Ask the customer for their delivery code.');
      const proofPhotos = [...(input.deliveryPhotoFileIds ?? [])];
      if (input.signatureFileId) proofPhotos.push(input.signatureFileId);
      if (!proofPhotos.length) throw unprocessable('Delivery confirmation requires a delivery photo or customer signature');
      // Attach delivery photos/signature separately so the signature is numbered correctly.
      await attachProofPhotos(tx, bookingId, user.id, input.deliveryPhotoFileIds, 'DELIVERY');
      await attachProofPhotos(tx, bookingId, user.id, input.signatureFileId ? [input.signatureFileId] : undefined, 'SIGNATURE');
      data.completedAt = now;

      // Ensure at least one delivery confirmation exists in the database (not only in this request).
      const deliveryCount = await tx.bookingPhoto.count({ where: { bookingId, kind: { in: ['DELIVERY', 'SIGNATURE'] } } });
      if (deliveryCount === 0) throw unprocessable('Delivery confirmation requires a delivery photo or customer signature');

      const driver = await tx.driverProfile.findUniqueOrThrow({ where: { id: driverId } });
      await settleCompletedBooking(tx, booking, driver);
      data.paymentStatus = 'SUCCEEDED';
      await tx.driverProfile.update({ where: { id: driverId }, data: { completedTrips: { increment: 1 } } });
      await tx.driverAvailability.updateMany({ where: { driverId }, data: { isAvailable: true, lastHeartbeatAt: now } });
      await createConversationIfMissing(tx, { id: booking.id, customerId: booking.customerId, driverId: booking.driverId }, user.id);
    }

    const updated = await tx.booking.update({ where: { id: bookingId }, data });
    await addStatusHistory(tx, {
      bookingId,
      fromStatus: booking.status,
      toStatus: rule.to,
      actorId: user.id,
      actorRole,
      note: input.note ?? DRIVER_STATUS_MESSAGES[action],
      lat: input.lat ?? null,
      lng: input.lng ?? null,
    });

    if (action === 'START_TRIP') {
      const conversation = await createConversationIfMissing(tx, { id: booking.id, customerId: booking.customerId, driverId: booking.driverId }, user.id);
      tokenNotice(tx, booking, conversation);
    }

    return { updated, previous: booking, message: DRIVER_STATUS_MESSAGES[action] };
  });

  const { updated, previous, message } = outcome;
  emitToBooking(bookingId, 'booking:status', { bookingId, status: updated.status, message, at: new Date().toISOString() });
  emitToUser(updated.customerId, 'booking:status', { bookingId, status: updated.status, message });
  if (updated.companyId) emitToCompany(updated.companyId, 'booking:status', { bookingId, status: updated.status, message });

  // Notifications (best-effort, after the transaction commits)
  const customerNotifs: Partial<Record<DriverAction, { title: string; body: string; type: string }>> = {
    NAVIGATE: { title: 'Driver on the way', body: `Your driver is heading to ${previous.pickupLabel} for booking ${previous.reference}.`, type: 'DRIVER_APPROACHING' },
    ARRIVE: { title: 'Driver arrived', body: `Your driver has arrived at the pickup point for booking ${previous.reference}.`, type: 'DRIVER_ARRIVED' },
    START_TRIP: { title: 'Cargo picked up', body: `Your cargo is on the way. Booking ${previous.reference} is now in transit.`, type: 'CARGO_PICKED_UP' },
    ARRIVE_DESTINATION: { title: 'Arrived at destination', body: `Your driver has reached the destination for booking ${previous.reference}.`, type: 'ARRIVED_DESTINATION' },
    COMPLETE: { title: 'Delivery completed', body: `Booking ${previous.reference} was delivered. Please rate your driver.`, type: 'DELIVERY_COMPLETED' },
  };
  const notif = customerNotifs[action];
  if (notif) {
    const smsActions: DriverAction[] = ['ARRIVE', 'START_TRIP', 'COMPLETE'];
    void notifyUser({
      userId: updated.customerId,
      ...notif,
      data: { bookingId, reference: previous.reference, status: updated.status },
      sms: smsActions.includes(action),
    });
  }
  if (action === 'COMPLETE') {
    void notifyUser({
      userId: user.id,
      title: 'Trip completed',
      body: `Booking ${previous.reference} is complete. Your earnings have been added to your wallet.`,
      type: 'PAYMENT_CONFIRMATION',
      data: { bookingId, reference: previous.reference },
    });
    if (updated.companyId) {
      const staff = await prisma.companyEmployee.findMany({ where: { companyId: updated.companyId, status: 'ACTIVE' }, select: { userId: true } });
      await Promise.allSettled(
        staff.map((s) =>
          notifyUser({
            userId: s.userId,
            title: 'Delivery completed',
            body: `Booking ${previous.reference} was delivered by your fleet.`,
            type: 'DELIVERY_COMPLETED',
            data: { bookingId, reference: previous.reference },
          }),
        ),
      );
    }
  }
  if (action === 'START_TRIP') {
    // Send the freshly generated OTP to the customer inside the in-app notification if needed.
    const otp = updated.deliveryOtpCode;
    if (otp) {
      void notifyUser({
        userId: updated.customerId,
        title: 'Delivery code ready',
        body: `Share delivery code ${otp} with your driver only when your items arrive in good condition.`,
        type: 'DELIVERY_OTP',
        data: { bookingId, reference: previous.reference },
      });
    }
  }
  return { bookingId, status: updated.status, message };
}

function tokenNotice(_tx: Tx, _booking: { id: string; reference: string }, _conversation: unknown): void {
  // Placeholder hook: the OTP notification is emitted after commit where the fresh code is available.
}

/**
 * Server-side settlement on completion. Records platform commission, provider earnings,
 * ledger transactions, commission row, and marks cash payment as collected.
 */
async function settleCompletedBooking(
  tx: Tx,
  booking: {
    id: string;
    reference: string;
    totalAmount: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    paymentMethod: string;
    customerId: string;
    companyId: string | null;
    driverId: string | null;
  },
  driver: { id: string; companyId: string | null; userId: string },
): Promise<{ platformFee: number; providerEarning: number; commissionRate: number }> {
  const commissionSettings = await getSetting<Record<string, unknown>>('commission');
  const isCompany = Boolean(booking.companyId || driver.companyId);
  const companyId = booking.companyId ?? driver.companyId;
  const rate = commissionFor(commissionSettings, isCompany);
  const total = dec(booking.totalAmount);
  const fareBase = round2(total - dec(booking.taxAmount));
  const platformFee = round2((fareBase * rate) / 100);
  const providerEarning = round2(fareBase - platformFee);

  await tx.booking.update({
    where: { id: booking.id },
    data: { platformFee: D(platformFee), providerEarning: D(providerEarning), commissionRate: rate },
  });

  const payment = await tx.payment.findFirst({ where: { bookingId: booking.id }, orderBy: { createdAt: 'desc' } });
  let paymentId: string | undefined;
  if (payment) {
    paymentId = payment.id;
    if (payment.status !== 'SUCCEEDED') {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'SUCCEEDED',
          paidAt: new Date(),
          verifiedAt: payment.verifiedAt ?? new Date(),
          receiptNumber: payment.receiptNumber ?? generateReference('CASH', 3),
          metadata: { ...(typeof payment.metadata === 'object' && payment.metadata ? (payment.metadata as Record<string, unknown>) : {}), collectedByDriver: booking.paymentMethod === 'CASH' },
        },
      });
      await tx.paymentStatusHistory.create({
        data: { paymentId: payment.id, status: 'SUCCEEDED', note: booking.paymentMethod === 'CASH' ? 'Cash collected by driver on delivery' : 'Payment settled on delivery' },
      });
    }
  }

  await tx.commission.upsert({
    where: { bookingId: booking.id },
    create: { bookingId: booking.id, ratePercent: rate, baseAmount: D(fareBase), amount: D(platformFee), currency: 'KES' },
    update: { ratePercent: rate, baseAmount: D(fareBase), amount: D(platformFee) },
  });

  const ledger = async (type: TransactionType, amount: number, description: string, userId?: string | null) => {
    if (amount <= 0) return;
    await tx.transaction.create({
      data: {
        reference: generateReference('TXN', 5),
        userId: userId ?? null,
        bookingId: booking.id,
        paymentId: paymentId ?? null,
        type,
        direction: 'CREDIT',
        amount: D(amount),
        currency: 'KES',
        description,
        metadata: { bookingReference: booking.reference },
      },
    });
  };
  await ledger('PAYMENT', total, `Customer payment for ${booking.reference}`, null);
  await ledger('COMMISSION', platformFee, `Platform commission for ${booking.reference}`, null);

  const now = new Date();
  if (isCompany && companyId) {
    await ledger('COMPANY_EARNING', providerEarning, `Company earnings for ${booking.reference}`, null);
    await tx.companyEarning.upsert({
      where: { bookingId: booking.id },
      create: { companyId, bookingId: booking.id, grossAmount: D(fareBase), commissionAmount: D(platformFee), netAmount: D(providerEarning), status: 'AVAILABLE', availableAt: now },
      update: { companyId, grossAmount: D(fareBase), commissionAmount: D(platformFee), netAmount: D(providerEarning), status: 'AVAILABLE', availableAt: now },
    });
  } else {
    await ledger('DRIVER_EARNING', providerEarning, `Driver earnings for ${booking.reference}`, driver.userId);
    await tx.driverEarning.upsert({
      where: { bookingId: booking.id },
      create: { driverId: driver.id, bookingId: booking.id, grossAmount: D(fareBase), commissionAmount: D(platformFee), netAmount: D(providerEarning), status: 'AVAILABLE', availableAt: now },
      update: { driverId: driver.id, grossAmount: D(fareBase), commissionAmount: D(platformFee), netAmount: D(providerEarning), status: 'AVAILABLE', availableAt: now },
    });
    await tx.driverProfile.update({ where: { id: driver.id }, data: { totalEarnings: { increment: D(providerEarning) } } });
  }
  return { platformFee, providerEarning, commissionRate: rate };
}

export async function cancelBooking(
  user: AuthUser,
  bookingId: string,
  reason: string,
): Promise<{ bookingId: string; status: BookingStatus; cancellationFee: number; refundAmount: number }> {
  const isAdmin = user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN;
  const cancellationSettings = await getSetting<Record<string, unknown>>('cancellation');
  const outcome = await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: { driver: true } });
    if (!booking) throw notFound('Booking not found');
    if (!isAdmin && booking.customerId !== user.id) throw forbidden('Only the customer or an administrator can cancel this booking');
    if (booking.status === 'CANCELLED') throw conflict('Booking is already cancelled');
    if (booking.status === 'COMPLETED') throw conflict('Completed bookings cannot be cancelled. Open a dispute instead.');
    if (booking.status === 'DISPUTED') throw conflict('Bookings under dispute cannot be cancelled here');
    if (!isAdmin && booking.status === 'IN_TRANSIT') throw conflict('Cargo is already in transit. Contact support or open a dispute.');
    if (!isAdmin && booking.status === 'AT_DESTINATION') throw conflict('Cargo has arrived at the destination. Contact support for help.');

    const assignedStatuses: BookingStatus[] = ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'];
    const isAssigned = assignedStatuses.includes(booking.status);
    const total = dec(booking.totalAmount);
    let feePercent = 0;
    if (isAssigned) {
      if (booking.status === 'DRIVER_ASSIGNED' && cancellationSettings.freeBeforeDriverArrives === true) feePercent = 0;
      else if (['AT_PICKUP', 'LOADING', 'DRIVER_ARRIVING'].includes(booking.status)) feePercent = Number(cancellationSettings.feePercentAfterArrival ?? 10);
      else feePercent = Number(cancellationSettings.feePercentInTransit ?? 25);
    }
    const cancellationFee = round2(Math.min(total, (total * feePercent) / 100));

    const payment = await tx.payment.findFirst({ where: { bookingId }, orderBy: { createdAt: 'desc' } });
    let paid: number = payment?.status === 'SUCCEEDED' ? dec(payment.amount) : 0;
    if (payment && payment.status === 'PARTIALLY_REFUNDED') paid = dec(payment.amount);
    let refundAmount = 0;
    if (paid > 0) {
      refundAmount = round2(Math.max(0, paid - cancellationFee));
      if (refundAmount > 0 && payment) {
        await tx.refund.create({
          data: {
            reference: generateReference('RFD', 4),
            paymentId: payment.id,
            bookingId,
            amount: D(refundAmount),
            reason: `Cancellation: ${reason}`.slice(0, 500),
            status: 'PENDING',
            requestedById: user.id,
          },
        });
      }
    }
    if (payment && payment.status === 'PENDING') {
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'CANCELLED', failureReason: 'Booking cancelled before payment completed' } });
      await tx.paymentStatusHistory.create({ data: { paymentId: payment.id, status: 'CANCELLED', note: 'Booking cancelled before payment completed' } });
    }
    if (payment && payment.status === 'PROCESSING') {
      // Leave the provider callback to resolve; mark cancellation intent in metadata.
      await tx.payment.update({
        where: { id: payment.id },
        data: { metadata: { ...(payment.metadata as Record<string, unknown> | null), cancellationRequested: true } },
      });
    }

    // Cancel pending offers
    const pendingOffers = await tx.dispatchOffer.findMany({ where: { bookingId, status: 'PENDING' } });
    if (pendingOffers.length) {
      await tx.dispatchOffer.updateMany({ where: { bookingId, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
    }
    // End active assignment & release driver/vehicle
    if (isAssigned) {
      await tx.driverAssignment.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'CANCELLED', endedAt: new Date() } });
      if (booking.driverId) {
        await tx.driverAvailability.updateMany({ where: { driverId: booking.driverId }, data: { isAvailable: true } });
        await tx.driverProfile.update({ where: { id: booking.driverId }, data: { cancelledTrips: { increment: 1 } } }).catch(() => undefined);
      }
      if (booking.vehicleId) await tx.vehicle.update({ where: { id: booking.vehicleId }, data: { isAvailable: true } }).catch(() => undefined);
    }
    if (cancellationFee > 0) {
      await tx.transaction.create({
        data: {
          reference: generateReference('TXN', 5),
          bookingId,
          paymentId: payment?.id ?? null,
          type: 'CANCELLATION_FEE',
          direction: 'CREDIT',
          amount: D(cancellationFee),
          currency: 'KES',
          description: `Cancellation fee for ${booking.reference}`,
        },
      });
    }
    await tx.booking.update({
      where: { id: bookingId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: user.id,
        cancellationReason: reason,
        cancellationFee: D(cancellationFee),
        nextDispatchAt: null,
      },
    });
    await addStatusHistory(tx, {
      bookingId,
      fromStatus: booking.status,
      toStatus: 'CANCELLED',
      actorId: user.id,
      actorRole: isAdmin ? user.role : 'CUSTOMER',
      note: `${reason}${isAdmin && booking.customerId !== user.id ? ' (cancelled by platform)' : ''}`,
    });
    return { booking, cancellationFee, refundAmount, paid, pendingOffers };
  });

  const { booking, cancellationFee, refundAmount, pendingOffers } = outcome;
  if (booking.driver) {
    void notifyUser({
      userId: booking.driver.userId,
      title: 'Booking cancelled',
      body: `Booking ${booking.reference} was cancelled. Reason: ${reason}`,
      type: 'BOOKING_CANCELLED',
      data: { bookingId, reference: booking.reference },
      sms: true,
    });
    for (const offer of pendingOffers) {
      const drv = await prisma.driverProfile.findUnique({ where: { id: offer.driverId }, select: { userId: true } });
      if (drv) emitToUser(drv.userId, 'dispatch:offer_cancelled', { offerId: offer.id, bookingId });
    }
  }
  if (booking.companyId) emitToCompany(booking.companyId, 'booking:status', { bookingId, status: 'CANCELLED', message: 'Booking cancelled' });
  emitToBooking(bookingId, 'booking:status', { bookingId, status: 'CANCELLED', message: 'Booking cancelled' });
  emitToUser(booking.customerId, 'booking:status', { bookingId, status: 'CANCELLED' });
  if (booking.customerId !== user.id) {
    void notifyUser({
      userId: booking.customerId,
      title: 'Booking cancelled by NexaMove',
      body: `Booking ${booking.reference} was cancelled by our team. Reason: ${reason}`,
      type: 'BOOKING_CANCELLED',
      data: { bookingId, reference: booking.reference },
      sms: true,
    });
  }
  return { bookingId, status: 'CANCELLED', cancellationFee, refundAmount };
}

export async function confirmDeliveryByCustomer(user: AuthUser, bookingId: string): Promise<Record<string, unknown>> {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!booking) throw notFound('Booking not found');
  if (booking.customerId !== user.id) throw forbidden('Only the customer can confirm delivery');
  if (booking.status !== 'COMPLETED') throw conflict('Only completed bookings can be confirmed');
  if (!booking.customerConfirmedAt) {
    await prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id: bookingId }, data: { customerConfirmedAt: new Date() } });
      await addStatusHistory(tx, { bookingId, fromStatus: 'COMPLETED', toStatus: 'COMPLETED', actorId: user.id, actorRole: 'CUSTOMER', note: 'Customer confirmed successful delivery' });
    });
  }
  return getBookingForUser(user, bookingId);
}

export function listActiveStatuses(): BookingStatus[] {
  return [...ACTIVE_BOOKING_STATUSES];
}

export { dec, getBoolean };
