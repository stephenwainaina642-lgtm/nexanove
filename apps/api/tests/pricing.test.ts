import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UPPER_HILL, WESTLANDS, api, createUser, getQuote, prisma, resetDatabase, seedBasics, startTestServer, stopTestServer } from './helpers';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

describe('Pricing engine', () => {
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

  it('returns itemised vehicle options for a cargo request and excludes vehicles that cannot carry the load', async () => {
    const customer = await createUser();
    const res = await api('POST', '/api/v1/quotes/options', {
      token: customer.token,
      body: { serviceType: 'CARGO', pickup: WESTLANDS, destination: UPPER_HILL, details: { estimatedWeightKg: 900 } },
    });
    expect(res.status).toBe(200);
    const categories = (res.data.options as { vehicleCategory: string }[]).map((o) => o.vehicleCategory);
    // Pickup (800 kg) is too small for 900 kg; Panel Van (1200 kg) fits.
    expect(categories).toContain('PANEL_VAN');
    expect(categories).not.toContain('PICKUP');
    expect(categories).not.toContain('PASSENGER_VEHICLE');
    expect(res.data.reasons.length).toBeGreaterThan(0);
  });

  it('computes a consistent, server-authoritative breakdown', async () => {
    const customer = await createUser();
    const res = await getQuote(customer.token, { details: { estimatedWeightKg: 100 } });
    expect(res.status).toBe(201);
    const q = res.data;
    expect(q.currency).toBe('KES');
    expect(q.distanceKm).toBeGreaterThan(3);
    expect(q.distanceKm).toBeLessThan(8);
    expect(q.routeProvider).toBe('haversine');

    // Base + distance + vehicle surcharge (weight is within the included allowance).
    expect(q.baseFare).toBe(600);
    expect(q.vehicleCharge).toBe(200);
    expect(q.weightSurcharge).toBe(0);
    expect(q.distanceCharge).toBe(round2(q.distanceKm * 95));
    const charges = round2(q.baseFare + q.distanceCharge + q.vehicleCharge);
    expect(q.subtotal).toBe(Math.max(1200, charges));
    expect(q.taxRatePercent).toBe(16);
    expect(q.taxAmount).toBe(round2(((q.subtotal - q.discountAmount) * 16) / 100));
    expect(q.total).toBe(round2(q.subtotal - q.discountAmount + q.taxAmount));
    expect(q.commissionRatePercent).toBe(15);
    expect(q.platformFee).toBe(round2(((q.subtotal - q.discountAmount) * 15) / 100));
    expect(q.providerEarning).toBe(round2(q.subtotal - q.discountAmount - q.platformFee));

    // The persisted quote snapshot matches what was returned.
    const stored = await prisma.pricingQuote.findUniqueOrThrow({ where: { quoteRef: q.quoteRef } });
    expect(Number(stored.total)).toBe(q.total);
    expect(stored.customerId).toBe(customer.id);
    expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('charges weight surcharge above the included allowance and refuses loads over capacity', async () => {
    const customer = await createUser();
    const heavier = await getQuote(customer.token, { details: { estimatedWeightKg: 300 } });
    expect(heavier.status).toBe(201);
    // 100 kg over the 200 kg allowance at KES 12/kg = 1200 surcharge.
    expect(heavier.data.weightSurcharge).toBe(1200);

    const tooHeavy = await getQuote(customer.token, { details: { estimatedWeightKg: 900 } });
    expect(tooHeavy.status).toBe(422);
    expect(tooHeavy.error?.message).toMatch(/Maximum load/i);
  });

  it('adds optional services, access charges and relocation-specific fees', async () => {
    const customer = await createUser();
    const res = await getQuote(customer.token, {
      vehicleCategory: 'CANTER',
      serviceType: 'HOUSE_RELOCATION',
      details: {
        estimatedWeightKg: 1500,
        floors: 3,
        hasElevator: false,
        packingRequired: true,
        dismantlingRequired: true,
        assemblyRequired: true,
        storageRequired: true,
        declaredValue: 200000,
        additionalServices: ['INSURANCE', 'PACKING'],
      },
    });
    expect(res.status).toBe(201);
    const q = res.data;
    expect(q.baseFare).toBe(5000);
    expect(q.servicesCharge).toBeGreaterThanOrEqual(7500 + 2500 + 2500 + 3500); // packing + dismantling + assembly + storage
    expect(q.insuranceCharge).toBeGreaterThan(0);
    expect(q.accessCharge).toBeGreaterThan(0); // 3 floors, no elevator
    expect(q.appliedServices).toEqual(expect.arrayContaining(['PACKING', 'FURNITURE_DISMANTLING', 'FURNITURE_ASSEMBLY', 'INSURANCE', 'TEMPORARY_STORAGE']));
    expect(q.total).toBe(round2(q.subtotal - q.discountAmount + q.taxAmount));
  });

  it('applies a scheduled-booking discount and a promotion code without double-discounting tax', async () => {
    const customer = await createUser();
    const base = await getQuote(customer.token, { details: { estimatedWeightKg: 100 } });
    expect(base.status).toBe(201);

    const scheduled = await getQuote(customer.token, { details: { estimatedWeightKg: 100, isScheduled: true } });
    expect(scheduled.status).toBe(201);
    expect(scheduled.data.scheduledDiscount).toBe(round2((scheduled.data.subtotal - 0) * 0.05));
    expect(scheduled.data.discountAmount).toBe(scheduled.data.scheduledDiscount);
    expect(scheduled.data.total).toBeLessThan(base.data.total);

    // PANEL_VAN subtotal exceeds the WELCOME10 minimum booking value of KES 1,500.
    const promo = await getQuote(customer.token, { vehicleCategory: 'PANEL_VAN', details: { estimatedWeightKg: 100 }, promoCode: 'welcome10' });
    expect(promo.status).toBe(201);
    expect(promo.data.subtotal - promo.data.scheduledDiscount).toBeGreaterThanOrEqual(1500);
    // The promotion percentage is applied to the charges (subtotal minus any minimum-price
    // top-up) after the scheduled-booking discount.
    const charges = round2(promo.data.subtotal - promo.data.minimumPriceAdjustment);
    const chargeBase = round2(charges - promo.data.scheduledDiscount);
    const expectedPromo = round2(Math.min(1000, chargeBase * 0.1));
    expect(promo.data.promoDiscount).toBe(expectedPromo);
    expect(promo.data.taxAmount).toBe(round2(((promo.data.subtotal - promo.data.discountAmount) * 16) / 100));
    expect(promo.data.total).toBe(round2(promo.data.subtotal - promo.data.discountAmount + promo.data.taxAmount));

    const badPromo = await getQuote(customer.token, { promoCode: 'NOPE' });
    expect(badPromo.status).toBe(422);
  });

  it('rejects pickups outside operating regions and mismatched service/vehicle combinations', async () => {
    const customer = await createUser();
    const outside = await getQuote(customer.token, { pickup: { lat: 0.05, lng: 37.6 } });
    expect(outside.status).toBe(422);
    expect(outside.error?.message).toMatch(/outside our operating regions/i);

    const mismatch = await getQuote(customer.token, { serviceType: 'PASSENGER', vehicleCategory: 'PICKUP' });
    expect(mismatch.status).toBe(422);
    const mismatch2 = await getQuote(customer.token, { serviceType: 'CARGO', vehicleCategory: 'PASSENGER_VEHICLE' });
    expect(mismatch2.status).toBe(422);
  });

  it('requires authentication for quotes', async () => {
    const res = await api('POST', '/api/v1/quotes', {
      body: { serviceType: 'CARGO', vehicleCategory: 'PICKUP', pickup: WESTLANDS, destination: UPPER_HILL, details: {} },
    });
    expect(res.status).toBe(401);
  });
});
