import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  api,
  createBooking,
  createDriver,
  createUser,
  prisma,
  resetDatabase,
  seedBasics,
  startTestServer,
  stopTestServer,
  waitFor,
  waitForOffer,
} from './helpers';
import { dispatchOfferToNextDriver, expireStaleOffers, runDispatchTick } from '../src/services/dispatch';

describe('Dispatch engine', () => {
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

  it('creates exactly one offer when dispatch runs concurrently for the same booking', async () => {
    const customer = await createUser();
    const driverA = await createDriver({ firstName: 'Closest', lat: -1.2622, lng: 36.8065 });
    const driverB = await createDriver({ firstName: 'Further', lat: -1.2700, lng: 36.8100 });
    const { booking } = await createBooking(customer);

    // Wait for the initial background dispatch, then reset state to test concurrency deterministically.
    await waitForOffer(booking.id);
    await prisma.dispatchOffer.deleteMany({ where: { bookingId: booking.id } });
    await prisma.booking.update({ where: { id: booking.id }, data: { dispatchAttempts: 0, nextDispatchAt: new Date(Date.now() - 1000) } });
    // Undo the offer counters incremented by the background dispatch so both drivers start even.
    await prisma.driverProfile.updateMany({ where: { id: { in: [driverA.driverId, driverB.driverId] } }, data: { totalOffers: 0, acceptedOffers: 0 } });

    const results = await Promise.all([
      dispatchOfferToNextDriver(booking.id),
      dispatchOfferToNextDriver(booking.id),
      dispatchOfferToNextDriver(booking.id),
      dispatchOfferToNextDriver(booking.id),
    ]);
    const created = results.filter(Boolean);
    expect(created.length).toBe(1);
    expect(created[0]!.event.bookingId).toBe(booking.id);
    // Closest driver with the same rating wins the ranking.
    expect(created[0]!.driverUserId).toBe(driverA.user.id);

    const offers = await prisma.dispatchOffer.findMany({ where: { bookingId: booking.id } });
    expect(offers.length).toBe(1);
    expect(offers[0].status).toBe('PENDING');
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(row.dispatchAttempts).toBe(1);
    expect(driverB.driverId).toBeTruthy();
  });

  it('expires timed-out offers and re-offers the booking to the next eligible driver', async () => {
    const customer = await createUser();
    const driverA = await createDriver({ firstName: 'First', lat: -1.2622, lng: 36.8065 });
    const driverB = await createDriver({ firstName: 'Second', lat: -1.2680, lng: 36.8100 });
    const { booking } = await createBooking(customer);

    const first = await waitForOffer(booking.id);
    expect(first.driverId).toBe(driverA.driverId);

    // Simulate the offer timing out.
    await prisma.dispatchOffer.update({ where: { id: first.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    // An expired offer can no longer be accepted.
    const lateAccept = await api('POST', `/api/v1/drivers/offers/${first.id}/accept`, { token: driverA.user.token });
    expect(lateAccept.status).toBe(409);

    const expired = await expireStaleOffers();
    expect(expired).toBe(1);
    expect((await prisma.dispatchOffer.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('EXPIRED');

    // The next driver now has the offer.
    const second = await waitFor(async () => {
      const offer = await prisma.dispatchOffer.findFirst({ where: { bookingId: booking.id, driverId: driverB.driverId, status: 'PENDING' } });
      return offer ?? null;
    });
    expect(second.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // Once every eligible driver has been offered the booking, ticks do not spam them again.
    await prisma.dispatchOffer.update({ where: { id: second.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await runDispatchTick();
    const offers = await prisma.dispatchOffer.findMany({ where: { bookingId: booking.id } });
    expect(offers.length).toBe(2);
    expect(offers.map((o) => o.status).sort()).toEqual(['EXPIRED', 'EXPIRED']);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('SEARCHING_FOR_DRIVER');
  });

  it('lets only one of two competing drivers accept', async () => {
    const customer = await createUser();
    const driverA = await createDriver({ firstName: 'Alpha', lat: -1.2622, lng: 36.8065 });
    const driverB = await createDriver({ firstName: 'Bravo', lat: -1.2650, lng: 36.8080 });
    const { booking } = await createBooking(customer);
    const offerA = await waitForOffer(booking.id);

    // Simulate a second simultaneous offer (e.g. a race between two dispatch paths).
    const offerB = await prisma.dispatchOffer.create({
      data: { bookingId: booking.id, driverId: driverB.driverId, status: 'PENDING', expiresAt: new Date(Date.now() + 20_000), estimatedEarning: offerA.estimatedEarning },
    });

    const [resA, resB] = await Promise.all([
      api('POST', `/api/v1/drivers/offers/${offerA.id}/accept`, { token: driverA.user.token }),
      api('POST', `/api/v1/drivers/offers/${offerB.id}/accept`, { token: driverB.user.token }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winner = resA.status === 200 ? driverA : driverB;
    const loserOfferId = resA.status === 200 ? offerB.id : offerA.id;
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(row.status).toBe('DRIVER_ASSIGNED');
    expect(row.driverId).toBe(winner.driverId);
    expect((await prisma.dispatchOffer.findUniqueOrThrow({ where: { id: loserOfferId } })).status).toBe('CANCELLED');
    expect(await prisma.driverAssignment.count({ where: { bookingId: booking.id, status: 'ACTIVE' } })).toBe(1);
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id, toStatus: 'DRIVER_ASSIGNED' } })).toBe(1);
  });

  it('re-offers to the next driver immediately when an offer is declined', async () => {
    const customer = await createUser();
    const driverA = await createDriver({ firstName: 'Decliner', lat: -1.2622, lng: 36.8065 });
    const driverB = await createDriver({ firstName: 'Accepter', lat: -1.2700, lng: 36.8100 });
    const { booking } = await createBooking(customer);
    const offerA = await waitForOffer(booking.id);
    expect(offerA.driverId).toBe(driverA.driverId);

    const reject = await api('POST', `/api/v1/drivers/offers/${offerA.id}/reject`, { token: driverA.user.token, body: { reason: 'Too far' } });
    expect(reject.status).toBe(200);
    expect((await prisma.dispatchOffer.findUniqueOrThrow({ where: { id: offerA.id } })).status).toBe('REJECTED');

    const offerB = await waitFor(async () => {
      const offer = await prisma.dispatchOffer.findFirst({ where: { bookingId: booking.id, driverId: driverB.driverId, status: 'PENDING' } });
      return offer ?? null;
    });
    expect(offerB.id).not.toBe(offerA.id);

    // Rejecting the second offer leaves the booking searching for later retries, without errors.
    expect((await api('POST', `/api/v1/drivers/offers/${offerB.id}/reject`, { token: driverB.user.token, body: {} })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(row.status).toBe('SEARCHING_FOR_DRIVER');
    expect(row.nextDispatchAt).not.toBeNull();
    expect(await prisma.dispatchOffer.count({ where: { bookingId: booking.id, status: 'PENDING' } })).toBe(0);
  });

  it('only offers bookings to drivers whose vehicle category, capacity and availability match', async () => {
    const customer = await createUser();
    // Driver has a Panel Van only.
    const driver = await createDriver({ category: 'PANEL_VAN', lat: -1.2622, lng: 36.8065 });
    // Driver far outside the pickup radius.
    const farDriver = await createDriver({ category: 'PICKUP', lat: -1.10, lng: 36.95, maxPickupRadiusKm: 10 });

    // PICKUP booking: nobody eligible.
    const { booking: pickupBooking } = await createBooking(customer, { vehicleCategory: 'PICKUP' });
    await new Promise((r) => setTimeout(r, 500));
    expect(await prisma.dispatchOffer.count({ where: { bookingId: pickupBooking.id } })).toBe(0);
    const pendingPickup = await prisma.booking.findUniqueOrThrow({ where: { id: pickupBooking.id } });
    expect(pendingPickup.status).toBe('SEARCHING_FOR_DRIVER');
    expect(pendingPickup.nextDispatchAt).not.toBeNull();

    // PANEL_VAN booking: the matching driver is offered it.
    const { booking: vanBooking } = await createBooking(customer, { vehicleCategory: 'PANEL_VAN' });
    const offer = await waitForOffer(vanBooking.id);
    expect(offer.driverId).toBe(driver.driverId);
    expect(farDriver.driverId).not.toBe(offer.driverId);

    // Offline drivers are skipped.
    await prisma.driverAvailability.update({ where: { driverId: driver.driverId }, data: { isOnline: false } });
    await prisma.dispatchOffer.deleteMany({ where: { bookingId: vanBooking.id } });
    await prisma.booking.update({ where: { id: vanBooking.id }, data: { nextDispatchAt: new Date(Date.now() - 1000), dispatchAttempts: 0 } });
    expect(await dispatchOfferToNextDriver(vanBooking.id)).toBeNull();
    expect(await prisma.dispatchOffer.count({ where: { bookingId: vanBooking.id } })).toBe(0);
  });

  it('prevents a driver from accepting an offer while offline or while already on an active booking', async () => {
    const customer = await createUser();
    const driver = await createDriver({ lat: -1.2622, lng: 36.8065 });
    const { booking } = await createBooking(customer);
    const offer = await waitForOffer(booking.id);

    await prisma.driverAvailability.update({ where: { driverId: driver.driverId }, data: { isOnline: false } });
    const offlineAccept = await api('POST', `/api/v1/drivers/offers/${offer.id}/accept`, { token: driver.user.token });
    expect(offlineAccept.status).toBe(409);
    await prisma.driverAvailability.update({ where: { driverId: driver.driverId }, data: { isOnline: true } });

    // Another driver's offer cannot be accepted by this driver (covered by ownership check).
    const otherDriver = await createDriver({ lat: -1.2622, lng: 36.8065 });
    // Keep the second driver offline so only the busy driver could possibly receive new offers.
    await prisma.driverAvailability.update({ where: { driverId: otherDriver.driverId }, data: { isOnline: false } });
    const stolen = await api('POST', `/api/v1/drivers/offers/${offer.id}/accept`, { token: otherDriver.user.token });
    expect(stolen.status).toBe(403);

    const accepted = await api('POST', `/api/v1/drivers/offers/${offer.id}/accept`, { token: driver.user.token });
    expect(accepted.status).toBe(200);

    // A second booking must not be offered to a driver who is already busy.
    const { booking: second } = await createBooking(customer);
    await new Promise((r) => setTimeout(r, 700));
    const offersOnSecond = await prisma.dispatchOffer.findMany({ where: { bookingId: second.id } });
    expect(offersOnSecond.length).toBe(0);
  });
});
