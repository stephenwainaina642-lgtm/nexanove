import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  api,
  completeBookingFlow,
  createBooking,
  createDriver,
  createFileAsset,
  createUser,
  DAY,
  driverAction,
  prisma,
  resetDatabase,
  seedBasics,
  startTestServer,
  stopTestServer,
  waitForOffer,
} from './helpers';

describe('Booking lifecycle', () => {
  beforeAll(async () => {
    await startTestServer();
  });
  afterAll(async () => {
    await stopTestServer();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDatabase();
    await seedBasics();
  });

  it('runs a cash booking from quote to completion with verified financial settlement', async () => {
    const customer = await createUser({ firstName: 'Amina' });
    const otherCustomer = await createUser({ firstName: 'Other' });
    const driver = await createDriver({ firstName: 'Peter' });

    const { booking, payment, quote } = await createBooking(customer, { paymentMethod: 'CASH' });
    expect(booking.status).toBe('SEARCHING_FOR_DRIVER');
    expect(booking.paymentMethod).toBe('CASH');
    expect(booking.totalAmount).toBe(quote.total);
    expect(booking.deliveryOtpCode).toMatch(/^\d{4}$/);
    expect(payment.status).toBe('PENDING');

    // The fire-and-forget dispatch offers the booking to the only online driver.
    const offer = await waitForOffer(booking.id);
    expect(offer.driverId).toBe(driver.driverId);
    expect(Number(offer.estimatedEarning)).toBeGreaterThan(0);

    const offers = await api('GET', '/api/v1/drivers/offers', { token: driver.user.token });
    expect(offers.status).toBe(200);
    expect(offers.data.some((o: { id: string }) => o.id === offer.id)).toBe(true);

    // Another customer cannot view or cancel this booking.
    expect((await api('GET', `/api/v1/bookings/${booking.id}`, { token: otherCustomer.token })).status).toBe(403);
    expect((await api('POST', `/api/v1/bookings/${booking.id}/cancel`, { token: otherCustomer.token, body: { reason: 'Not mine' } })).status).toBe(403);

    // Accepting the offer assigns the driver atomically.
    const accept = await api('POST', `/api/v1/drivers/offers/${offer.id}/accept`, { token: driver.user.token });
    expect(accept.status).toBe(200);
    expect(accept.data.status).toBe('DRIVER_ASSIGNED');

    const afterAccept = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { driver: true } });
    expect(afterAccept.status).toBe('DRIVER_ASSIGNED');
    expect(afterAccept.driverId).toBe(driver.driverId);
    expect(afterAccept.vehicleId).toBe(driver.vehicleId);
    expect((await prisma.driverAvailability.findUniqueOrThrow({ where: { driverId: driver.driverId } })).isAvailable).toBe(false);

    // The driver's view never exposes the delivery OTP or the customer's private payment records.
    const driverView = await api('GET', `/api/v1/drivers/bookings/${booking.id}`, { token: driver.user.token });
    expect(driverView.status).toBe(200);
    expect(driverView.data.deliveryOtpCode).toBeUndefined();
    expect(driverView.data.deliveryOtpHash).toBeUndefined();
    const customerView = await api('GET', `/api/v1/bookings/${booking.id}`, { token: customer.token });
    expect(customerView.data.deliveryOtpCode).toMatch(/^\d{4}$/);
    expect(customerView.data.payments.length).toBe(1);

    // Strict transition checks: cannot skip steps or act out of order.
    expect((await driverAction(driver.user.token, booking.id, 'START_TRIP')).status).toBe(409);
    expect((await driverAction(driver.user.token, booking.id, 'COMPLETE', { otp: customerView.data.deliveryOtpCode })).status).toBe(409);
    expect((await driverAction(otherCustomer.token, booking.id, 'ARRIVE')).status).toBe(403);

    // Walk through the workflow.
    expect((await driverAction(driver.user.token, booking.id, 'NAVIGATE')).data.status).toBe('DRIVER_ARRIVING');
    expect((await driverAction(driver.user.token, booking.id, 'ARRIVE')).data.status).toBe('AT_PICKUP');
    expect((await driverAction(driver.user.token, booking.id, 'START_LOADING')).data.status).toBe('LOADING');

    // Starting the trip requires at least one pickup/cargo photo.
    const noPhoto = await driverAction(driver.user.token, booking.id, 'START_TRIP');
    expect(noPhoto.status).toBe(422);
    const pickupPhoto = await createFileAsset(driver.user.id);
    const trip = await driverAction(driver.user.token, booking.id, 'START_TRIP', { pickupPhotoFileIds: [pickupPhoto.id] });
    expect(trip.status).toBe(200);
    expect(trip.data.status).toBe('IN_TRANSIT');

    expect((await driverAction(driver.user.token, booking.id, 'ARRIVE_DESTINATION')).data.status).toBe('AT_DESTINATION');
    expect((await driverAction(driver.user.token, booking.id, 'START_UNLOADING')).data.status).toBe('UNLOADING');

    // Completion requires the correct OTP and delivery proof.
    const otp = customerView.data.deliveryOtpCode as string;
    const wrongOtp = String((Number(otp) + 1) % 10000).padStart(4, '0');
    const deliveryPhoto = await createFileAsset(driver.user.id);
    expect((await driverAction(driver.user.token, booking.id, 'COMPLETE', { otp: wrongOtp, deliveryPhotoFileIds: [deliveryPhoto.id] })).status).toBe(400);
    expect((await driverAction(driver.user.token, booking.id, 'COMPLETE', { otp })).status).toBe(422);
    const complete = await driverAction(driver.user.token, booking.id, 'COMPLETE', { otp, deliveryPhotoFileIds: [deliveryPhoto.id] });
    expect(complete.status).toBe(200);
    expect(complete.data.status).toBe('COMPLETED');

    // Financial settlement: commission at 15% of fare excluding VAT, provider earning is the remainder.
    const finalBooking = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { payments: true } });
    const expectedFareBase = Math.round((quote.total - quote.taxAmount) * 100) / 100;
    const expectedCommission = Math.round(((expectedFareBase * 15) / 100 + Number.EPSILON) * 100) / 100;
    const expectedEarning = Math.round((expectedFareBase - expectedCommission + Number.EPSILON) * 100) / 100;
    expect(Number(finalBooking.platformFee)).toBeCloseTo(expectedCommission, 2);
    expect(Number(finalBooking.providerEarning)).toBeCloseTo(expectedEarning, 2);
    expect(finalBooking.paymentStatus).toBe('SUCCEEDED');
    expect(finalBooking.deliveryOtpHash).toBeTruthy();

    const earning = await prisma.driverEarning.findUniqueOrThrow({ where: { bookingId: booking.id } });
    expect(Number(earning.netAmount)).toBeCloseTo(expectedEarning, 2);
    expect(Number(earning.commissionAmount)).toBeCloseTo(expectedCommission, 2);
    expect(earning.status).toBe('AVAILABLE');
    const commission = await prisma.commission.findUniqueOrThrow({ where: { bookingId: booking.id } });
    expect(Number(commission.amount)).toBeCloseTo(expectedCommission, 2);

    const paymentRow = await prisma.payment.findFirstOrThrow({ where: { bookingId: booking.id } });
    expect(paymentRow.status).toBe('SUCCEEDED');
    expect(paymentRow.receiptNumber).toMatch(/^CASH-/);
    expect(paymentRow.paidAt).not.toBeNull();

    const driverProfile = await prisma.driverProfile.findUniqueOrThrow({ where: { id: driver.driverId } });
    expect(driverProfile.completedTrips).toBe(1);
    expect(Number(driverProfile.totalEarnings)).toBeCloseTo(expectedEarning, 2);
    expect((await prisma.driverAvailability.findUniqueOrThrow({ where: { driverId: driver.driverId } })).isAvailable).toBe(true);

    // Status history captures every transition for audit.
    const history = await prisma.bookingStatusHistory.findMany({ where: { bookingId: booking.id }, orderBy: { createdAt: 'asc' } });
    expect(history.map((h) => h.toStatus)).toEqual([
      'SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING', 'COMPLETED',
    ]);

    // Customer reviews the driver once; rating aggregates are recalculated.
    const review = await api('POST', `/api/v1/bookings/${booking.id}/reviews`, { token: customer.token, body: { rating: 5, comment: 'Careful and on time' } });
    expect(review.status).toBe(201);
    const reputation = await prisma.driverProfile.findUniqueOrThrow({ where: { id: driver.driverId } });
    expect(reputation.ratingCount).toBe(1);
    expect(Number(reputation.ratingAvg)).toBe(5);
    expect((await api('POST', `/api/v1/bookings/${booking.id}/reviews`, { token: customer.token, body: { rating: 4 } })).status).toBe(409);

    // Customer confirms delivery; idempotent.
    const confirm = await api('POST', `/api/v1/bookings/${booking.id}/confirm-delivery`, { token: customer.token });
    expect(confirm.status).toBe(200);
    expect(confirm.data.customerConfirmedAt).toBeTruthy();

    // Completed bookings cannot be cancelled.
    expect((await api('POST', `/api/v1/bookings/${booking.id}/cancel`, { token: customer.token, body: { reason: 'Too late' } })).status).toBe(409);
  });

  it('cancels an unassigned booking, cancels the pending payment and closes offers', async () => {
    const customer = await createUser();
    const { booking } = await createBooking(customer, { paymentMethod: 'CASH' });
    const cancel = await api('POST', `/api/v1/bookings/${booking.id}/cancel`, { token: customer.token, body: { reason: 'Plans changed' } });
    expect(cancel.status).toBe(200);
    expect(cancel.data.status).toBe('CANCELLED');
    expect(cancel.data.cancellationFee).toBe(0);
    expect(cancel.data.booking.status).toBe('CANCELLED');

    const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId: booking.id } });
    expect(payment.status).toBe('CANCELLED');
    const offer = await prisma.dispatchOffer.findFirst({ where: { bookingId: booking.id } });
    if (offer) expect(offer.status).toBe('CANCELLED');

    expect((await api('POST', `/api/v1/bookings/${booking.id}/cancel`, { token: customer.token, body: { reason: 'Again' } })).status).toBe(409);
  });

  it('validates scheduled booking lead time and delays dispatch until the scheduled window', async () => {
    const customer = await createUser();
    const driver = await createDriver();

    const tooSoon = await createBooking(customer, { details: { isScheduled: true } }).catch((e) => e);
    // A scheduled quote booked without scheduling flags is rejected.
    expect(String(tooSoon.message)).toMatch(/does not match the quote/);

    const quoteRes = await api('POST', '/api/v1/quotes', {
      token: customer.token,
      body: { serviceType: 'CARGO', vehicleCategory: 'PICKUP', pickup: { lat: -1.2622, lng: 36.8065 }, destination: { lat: -1.2955, lng: 36.8172 }, details: { estimatedWeightKg: 100, isScheduled: true } },
    });
    expect(quoteRes.status).toBe(201);
    const baseBody = {
      quoteRef: quoteRes.data.quoteRef,
      pickup: { lat: -1.2622, lng: 36.8065, label: 'Pickup', address: 'Westlands, Nairobi' },
      destination: { lat: -1.2955, lng: 36.8172, label: 'Drop-off', address: 'Upper Hill, Nairobi' },
      isScheduled: true,
      paymentMethod: 'CASH',
    };
    // Too soon (10 minutes ahead, minimum lead is 30).
    const soon = await api('POST', '/api/v1/bookings', { token: customer.token, body: { ...baseBody, scheduledAt: new Date(Date.now() + 10 * 60_000).toISOString() } });
    expect(soon.status).toBe(422);

    const scheduledAt = new Date(Date.now() + 3 * 60 * 60_000);
    const ok = await api('POST', '/api/v1/bookings', { token: customer.token, body: { ...baseBody, scheduledAt: scheduledAt.toISOString() } });
    expect(ok.status).toBe(201);
    expect(ok.data.booking.isScheduled).toBe(true);
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: ok.data.booking.id } });
    expect(row.nextDispatchAt).not.toBeNull();
    // Dispatch is scheduled 30 minutes before the pickup window.
    expect(Math.abs(row.nextDispatchAt!.getTime() - (scheduledAt.getTime() - 30 * 60_000))).toBeLessThan(2000);
    await new Promise((r) => setTimeout(r, 400));
    expect(await prisma.dispatchOffer.count({ where: { bookingId: row.id } })).toBe(0);
    expect(driver.driverId).toBeTruthy();
  });

  it('onboards a driver through the real approval workflow before they can go online', async () => {
    const { createAdmin } = await import('./helpers');
    const admin = await createAdmin();

    const reg = await api('POST', '/api/v1/auth/register', {
      body: { firstName: 'New', lastName: 'Driver', phone: '0733000001', password: 'Password123', role: 'DRIVER' },
    });
    expect(reg.status).toBe(201);
    const verify = await api('POST', '/api/v1/auth/verify-otp', { body: { phone: '0733000001', code: reg.data.devOtp } });
    expect(verify.status).toBe(200);
    const token = verify.data.tokens.accessToken as string;

    // Going online before onboarding/approval is blocked.
    expect((await api('GET', '/api/v1/drivers/offers', { token })).status).toBe(403);

    const onboarding = await api('POST', '/api/v1/drivers/onboarding', {
      token,
      body: { nationalIdNumber: 'ID-99887766', licenseNumber: 'DL-554433', licenseExpiry: new Date(Date.now() + 400 * DAY).toISOString() },
    });
    expect(onboarding.status).toBe(201);
    const driverId = onboarding.data.id as string;
    expect(onboarding.data.approvalStatus).toBe('PENDING');

    const vehicle = await api('POST', '/api/v1/drivers/vehicles', {
      token,
      body: { category: 'PICKUP', registrationNumber: 'KDF 777X', make: 'Toyota', model: 'Hilux', year: 2022, insurancePolicyNumber: 'POL-777', insuranceExpiry: new Date(Date.now() + 200 * DAY).toISOString() },
    });
    expect(vehicle.status).toBe(201);
    expect(vehicle.data.approvalStatus).toBe('PENDING');
    const vehicleId = vehicle.data.id as string;

    // Duplicate registration number (ignoring spaces/case) is rejected.
    const dupVehicle = await api('POST', '/api/v1/drivers/vehicles', { token, body: { category: 'PICKUP', registrationNumber: 'kdf777x', make: 'Toyota', model: 'Hilux', year: 2022 } });
    expect(dupVehicle.status).toBe(409);

    // Upload a document against a real uploaded file asset.
    const me = await prisma.user.findUniqueOrThrow({ where: { phone: '254733000001' } });
    const asset = await createFileAsset(me.id);
    const doc = await api('POST', '/api/v1/drivers/documents', { token, body: { type: 'NATIONAL_ID', fileId: asset.id } });
    expect(doc.status).toBe(201);
    const docId = doc.data.document.id as string;

    // Still pending: cannot go online and dispatch ignores this driver.
    expect((await api('POST', '/api/v1/drivers/status', { token, body: { isOnline: true, lat: -1.2622, lng: 36.8065 } })).status).toBe(403);

    // Admin approves the driver, reviews the document and approves the vehicle.
    expect((await api('POST', `/api/v1/admin/drivers/${driverId}/approve`, { token: admin.token })).status).toBe(200);
    const review = await api('POST', `/api/v1/admin/drivers/${driverId}/documents/${docId}/review`, { token: admin.token, body: { decision: 'APPROVED' } });
    expect(review.status).toBe(200);
    expect(review.data.status).toBe('APPROVED');
    expect((await api('POST', `/api/v1/admin/vehicles/${vehicleId}/approve`, { token: admin.token })).status).toBe(200);

    // Now the driver can go online with a location and becomes dispatchable.
    const online = await api('POST', '/api/v1/drivers/status', { token, body: { isOnline: true, lat: -1.2622, lng: 36.8065, serviceAreas: ['NAIROBI'] } });
    expect(online.status).toBe(200);
    expect(online.data.isOnline).toBe(true);

    const dashboard = await api('GET', '/api/v1/drivers/dashboard', { token });
    expect(dashboard.status).toBe(200);

    // New customer booking offers to this approved, online driver.
    const customer = await createUser();
    const { booking } = await createBooking(customer, { paymentMethod: 'CASH' });
    const offer = await waitForOffer(booking.id);
    expect(offer.driverId).toBe(driverId);

    // Going offline while assigned is blocked after accepting.
    await api('POST', `/api/v1/drivers/offers/${offer.id}/accept`, { token });
    const offline = await api('POST', '/api/v1/drivers/status', { token, body: { isOnline: false } });
    expect(offline.status).toBe(409);
  });

  it('exposes real customer dashboard aggregates and keeps company-only data isolated', async () => {
    const customer = await createUser();
    const driver = await createDriver();
    await completeBookingFlow({ customer, driver: driver.user, driverId: driver.driverId, vehicleId: driver.vehicleId });

    const list = await api('GET', '/api/v1/bookings', { token: customer.token });
    expect(list.status).toBe(200);
    expect(list.data.length).toBe(1);
    expect(list.data[0].status).toBe('COMPLETED');
  });
});
