import http from 'http';
import { AddressInfo } from 'net';
import {
  DriverApprovalStatus,
  PaymentMethod,
  Prisma,
  Role,
  ServiceType,
  UserStatus,
  VehicleCategory,
} from '@prisma/client';
import createApp from '../src/app';
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/lib/password';
import { signAccessToken } from '../src/lib/jwt';
import { CARGO_CATEGORIES, NAIROBI_REGION, SERVICE_CATALOG, VEHICLE_CATALOG } from '../src/lib/constants';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { COMPANY_PERMISSIONS } from '../src/lib/permissions';

export { prisma };

export const DAY = 86_400_000;
export const FUTURE = new Date(Date.now() + 365 * DAY);
export const PASSWORD = 'Password123';

// Nairobi coordinates used across tests.
export const WESTLANDS = { lat: -1.2622, lng: 36.8065 };
export const UPPER_HILL = { lat: -1.2955, lng: 36.8172 };

let server: http.Server | null = null;
let baseUrl = '';

export async function startTestServer(): Promise<string> {
  if (server) return baseUrl;
  const app = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
  return baseUrl;
}

export async function stopTestServer(): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
  baseUrl = '';
}

export interface ApiResponse<T = any> {
  status: number;
  body: any;
  data: T;
  error: { code: string; message: string; details?: unknown } | undefined;
}

export async function api<T = any>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  opts: { token?: string; body?: unknown } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, data: body?.data as T, error: body?.error };
}

export async function resetDatabase(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (!tables.length) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  // Background dispatch/notification promises from the previous test may still hold locks on
  // tables when the next test starts. Retry briefly on deadlock / lock timeout.
  let lastError: unknown;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
      return;
    } catch (err) {
      lastError = err;
      const message = err instanceof Error ? err.message : String(err);
      if (!/40P01|55P03|deadlock|could not obtain lock/i.test(message)) throw err;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw lastError;
}

/** Seeds reference data required for pricing, dispatch and settings. */
export async function seedBasics(): Promise<void> {
  for (const s of SERVICE_CATALOG) {
    await prisma.serviceCategory.create({
      data: { code: s.code, name: s.name, description: s.description, icon: s.icon, sortOrder: s.sortOrder },
    });
  }
  for (const v of VEHICLE_CATALOG) {
    await prisma.vehicleCategoryConfig.create({
      data: {
        code: v.code,
        name: v.name,
        description: v.description,
        maxWeightKg: v.maxWeightKg,
        maxVolumeM3: v.maxVolumeM3,
        maxPassengers: v.maxPassengers,
        lengthCm: v.lengthCm,
        widthCm: v.widthCm,
        heightCm: v.heightCm,
        sortOrder: v.sortOrder,
        icon: v.icon,
      },
    });
  }
  for (const [i, c] of CARGO_CATEGORIES.entries()) {
    await prisma.cargoCategory.create({ data: { code: c.code, name: c.name, isFragile: c.isFragile, sortOrder: i + 1 } });
  }
  await prisma.operatingRegion.create({ data: { ...NAIROBI_REGION, isActive: true } });
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.systemSetting.create({ data: { key, value: value as Prisma.InputJsonValue, category: key } });
  }
  const base = {
    currency: 'KES',
    isActive: true,
    waitingPerMinRate: 15,
    insuranceRatePercent: 1.5,
    scheduledDiscountPercent: 5,
    returnTripFactor: 1.6,
    cancellationFee: 300,
  };
  await prisma.pricingConfiguration.create({
    data: {
      ...base,
      serviceType: 'CARGO',
      vehicleCategory: 'PICKUP',
      name: 'Cargo — Pickup',
      baseFare: 600,
      perKmRate: 95,
      minimumPrice: 1200,
      vehicleSurcharge: 200,
      weightIncludedKg: 200,
      perKgRate: 12,
      loadingFee: 500,
      unloadingFee: 500,
    },
  });
  await prisma.pricingConfiguration.create({
    data: {
      ...base,
      serviceType: 'CARGO',
      vehicleCategory: 'PANEL_VAN',
      name: 'Cargo — Panel Van',
      baseFare: 1200,
      perKmRate: 130,
      minimumPrice: 2500,
      vehicleSurcharge: 400,
      weightIncludedKg: 400,
      perKgRate: 9,
      loadingFee: 800,
      unloadingFee: 800,
    },
  });
  await prisma.pricingConfiguration.create({
    data: {
      ...base,
      serviceType: 'HOUSE_RELOCATION',
      vehicleCategory: 'CANTER',
      name: 'House Move — Canter',
      baseFare: 5000,
      perKmRate: 165,
      minimumPrice: 18000,
      loadingFee: 3000,
      unloadingFee: 3000,
      packingFee: 7500,
      dismantlingFee: 2500,
      assemblyFee: 2500,
      storageFee: 3500,
      perFloorSurcharge: 400,
      noElevatorSurcharge: 1200,
      scheduledDiscountPercent: 7,
      insuranceRatePercent: 1.5,
      returnTripFactor: 1.5,
      cancellationFee: 1000,
    },
  });
  await prisma.pricingConfiguration.create({
    data: {
      ...base,
      serviceType: 'PASSENGER',
      vehicleCategory: 'PASSENGER_VEHICLE',
      name: 'Passenger — Standard Vehicle',
      baseFare: 300,
      perKmRate: 85,
      minimumPrice: 500,
      waitingPerMinRate: 10,
      perHourRate: 700,
      perDayRate: 9000,
      cancellationFee: 200,
    },
  });
  await prisma.promotion.create({
    data: {
      code: 'WELCOME10',
      title: '10% off',
      type: 'PERCENTAGE',
      value: 10,
      minBookingAmount: 1500,
      maxDiscount: 1000,
      serviceTypes: [],
      vehicleCategories: [],
      validFrom: new Date(Date.now() - DAY),
      validUntil: FUTURE,
      usageLimit: 5000,
      perUserLimit: 1,
      isActive: true,
    },
  });
}

let cachedHash: string | null = null;
export async function passwordHash(): Promise<string> {
  if (!cachedHash) cachedHash = await hashPassword(PASSWORD);
  return cachedHash;
}

let phoneSeq = 0;
export function nextPhone(): string {
  phoneSeq += 1;
  return `+2547${String(10000000 + phoneSeq).slice(0, 8)}`;
}

export interface TestUser {
  id: string;
  token: string;
  phone: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
}

export async function createUser(
  opts: {
    role?: Role;
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    status?: UserStatus;
  } = {},
): Promise<TestUser> {
  const phone = opts.phone ?? nextPhone();
  const seq = ++phoneSeq;
  const role = opts.role ?? Role.CUSTOMER;
  const email = opts.email ?? `user${seq}.${Date.now()}@test.nexamove.local`;
  const user = await prisma.user.create({
    data: {
      firstName: opts.firstName ?? 'Test',
      lastName: opts.lastName ?? `User${seq}`,
      email,
      phone,
      role,
      status: opts.status ?? UserStatus.ACTIVE,
      passwordHash: await passwordHash(),
      phoneVerifiedAt: new Date(),
      emailVerifiedAt: new Date(),
      ...(role === Role.CUSTOMER ? { customerProfile: { create: {} } } : {}),
    },
  });
  return {
    id: user.id,
    token: signAccessToken({ id: user.id, role: user.role }),
    phone,
    email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
  };
}

export async function createAdmin(): Promise<TestUser> {
  return createUser({ role: Role.SUPER_ADMIN, firstName: 'Super', lastName: 'Admin' });
}

let regSeq = 0;
export async function createDriver(
  opts: {
    firstName?: string;
    lastName?: string;
    lat?: number;
    lng?: number;
    category?: VehicleCategory;
    companyId?: string;
    online?: boolean;
    approved?: boolean;
    serviceAreas?: string[];
    maxPickupRadiusKm?: number;
    vehicleMaxLoadKg?: number;
    year?: number;
    inspectionStatus?: string;
    insuranceExpiry?: Date;
  } = {},
): Promise<{ user: TestUser; driverId: string; vehicleId: string }> {
  const user = await createUser({ role: Role.DRIVER, firstName: opts.firstName ?? 'Driver', lastName: opts.lastName ?? `D${++regSeq}` });
  const category = opts.category ?? 'PICKUP';
  const approved = opts.approved !== false;
  const driver = await prisma.driverProfile.create({
    data: {
      userId: user.id,
      companyId: opts.companyId ?? null,
      nationalIdNumber: `ID${100000 + regSeq}`,
      licenseNumber: `DL-TEST-${regSeq}`,
      licenseExpiry: FUTURE,
      approvalStatus: approved ? DriverApprovalStatus.APPROVED : DriverApprovalStatus.PENDING,
      approvedAt: approved ? new Date() : null,
      payoutMethod: 'MPESA',
      payoutPhone: user.phone,
      lastLat: opts.lat ?? WESTLANDS.lat,
      lastLng: opts.lng ?? WESTLANDS.lng,
      lastLocationAt: new Date(),
      ratingAvg: new Prisma.Decimal(4.8),
      ratingCount: 10,
    },
  });
  await prisma.driverAvailability.create({
    data: {
      driverId: driver.id,
      isOnline: opts.online ?? true,
      isAvailable: true,
      vehicleAvailable: true,
      serviceAreas: opts.serviceAreas ?? ['NAIROBI'],
      maxPickupRadiusKm: opts.maxPickupRadiusKm ?? 20,
      lastHeartbeatAt: new Date(),
    },
  });
  const vehicle = await prisma.vehicle.create({
    data: {
      ownerId: opts.companyId ? null : user.id,
      companyId: opts.companyId ?? null,
      assignedDriverId: driver.id,
      category,
      registrationNumber: `KDT${String(100 + ++regSeq)}${String.fromCharCode(65 + (regSeq % 26))}`,
      make: 'Isuzu',
      model: 'Test Vehicle',
      year: opts.year ?? 2021,
      color: 'White',
      maxLoadKg: new Prisma.Decimal(opts.vehicleMaxLoadKg ?? (category === 'CANTER' ? 3500 : category === 'PANEL_VAN' ? 1200 : 800)),
      ...(category === 'CANTER'
        ? { lengthCm: 600, widthCm: 220, heightCm: 220 }
        : category === 'PANEL_VAN'
          ? { lengthCm: 480, widthCm: 170, heightCm: 120 }
          : category === 'PASSENGER_VEHICLE'
            ? { lengthCm: 450, widthCm: 180, heightCm: 150 }
            : { lengthCm: 520, widthCm: 180, heightCm: 60 }),
      insuranceProvider: 'Test Insurance',
      insurancePolicyNumber: `POL-${regSeq}`,
      insuranceExpiry: opts.insuranceExpiry ?? FUTURE,
      inspectionStatus: opts.inspectionStatus ?? 'PASSED',
      inspectionExpiry: FUTURE,
      approvalStatus: approved ? 'APPROVED' : 'PENDING',
      approvedAt: approved ? new Date() : null,
      isAvailable: true,
    },
  });
  return { user, driverId: driver.id, vehicleId: vehicle.id };
}

export async function createCompanyWithOwner(
  opts: { name?: string; registrationNumber?: string; status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' } = {},
): Promise<{ companyId: string; owner: TestUser }> {
  const seq = ++regSeq;
  const owner = await createUser({ role: Role.COMPANY_OWNER, firstName: 'Company', lastName: `Owner${seq}` });
  const company = await prisma.transportCompany.create({
    data: {
      name: opts.name ?? `Test Transport Co ${seq}`,
      slug: `test-transport-co-${seq}-${Date.now()}`,
      registrationNumber: opts.registrationNumber ?? `PVT-TEST-${seq}-${Date.now()}`,
      email: `company${seq}@test.nexamove.local`,
      phone: owner.phone,
      ownerId: owner.id,
      status: opts.status ?? 'APPROVED',
      approvedAt: opts.status === 'PENDING' ? null : new Date(),
    },
  });
  await prisma.companyEmployee.create({
    data: { companyId: company.id, userId: owner.id, role: Role.COMPANY_OWNER, title: 'Owner', permissions: [...COMPANY_PERMISSIONS], status: 'ACTIVE' },
  });
  return { companyId: company.id, owner };
}

export interface QuoteBookingOpts {
  serviceType?: ServiceType;
  vehicleCategory?: VehicleCategory;
  pickup?: { lat: number; lng: number };
  destination?: { lat: number; lng: number };
  details?: Record<string, unknown>;
  paymentMethod?: PaymentMethod;
  promoCode?: string;
  mpesaPhone?: string;
  token?: string;
}

export async function getQuote(token: string, opts: QuoteBookingOpts = {}): Promise<ApiResponse> {
  return api('POST', '/api/v1/quotes', {
    token,
    body: {
      serviceType: opts.serviceType ?? 'CARGO',
      vehicleCategory: opts.vehicleCategory ?? 'PICKUP',
      pickup: opts.pickup ?? WESTLANDS,
      destination: opts.destination ?? UPPER_HILL,
      details: { estimatedWeightKg: 100, cargoName: 'Test cargo', ...(opts.details ?? {}) },
      ...(opts.promoCode ? { promoCode: opts.promoCode } : {}),
    },
  });
}

export async function createBooking(
  customer: TestUser,
  opts: QuoteBookingOpts = {},
): Promise<{ booking: any; quote: any; payment: any; response: ApiResponse }> {
  const quoteRes = await getQuote(customer.token, opts);
  if (quoteRes.status !== 201) throw new Error(`Quote failed (${quoteRes.status}): ${JSON.stringify(quoteRes.body)}`);
  const quote = quoteRes.data;
  const res = await api('POST', '/api/v1/bookings', {
    token: customer.token,
    body: {
      quoteRef: quote.quoteRef,
      pickup: { ...(opts.pickup ?? WESTLANDS), label: 'Pickup Point', address: 'Westlands Road, Nairobi' },
      destination: { ...(opts.destination ?? UPPER_HILL), label: 'Destination Point', address: 'Upper Hill, Nairobi' },
      isScheduled: false,
      paymentMethod: opts.paymentMethod ?? 'CASH',
      ...(opts.mpesaPhone ? { mpesaPhone: opts.mpesaPhone } : {}),
    },
  });
  if (res.status !== 201) throw new Error(`Booking failed (${res.status}): ${JSON.stringify(res.body)}`);
  return { booking: res.data.booking, quote, payment: res.data.payment, response: res };
}

/** Polls until the condition returns truthy, for fire-and-forget dispatch calls. */
export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 4000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const result = await fn();
    if (result) return result;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Waits for the initial dispatch offer created in the background after a cash booking. */
export async function waitForOffer(bookingId: string, timeoutMs = 4000) {
  return waitFor(async () => {
    const offer = await prisma.dispatchOffer.findFirst({ where: { bookingId, status: 'PENDING' }, orderBy: { offeredAt: 'desc' } });
    return offer ?? null;
  }, timeoutMs);
}

export async function driverAction(driverToken: string, bookingId: string, action: string, extra: Record<string, unknown> = {}) {
  return api('POST', `/api/v1/drivers/bookings/${bookingId}/status`, { token: driverToken, body: { action, ...extra } });
}

/** Uploads a tiny valid PNG as a FileAsset owned by the user (used for proof photos). */
export async function createFileAsset(ownerId: string): Promise<{ id: string }> {
  // 1x1 transparent PNG
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  );
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'proof.png');
  form.append('purpose', 'OTHER');
  const res = await fetch(`${baseUrl}/api/v1/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signAccessToken({ id: ownerId, role: 'CUSTOMER' })}` },
    body: form,
  });
  const json = (await res.json()) as any;
  if (!res.ok) throw new Error(`File upload failed: ${JSON.stringify(json)}`);
  return json.data.file ?? json.data;
}

/**
 * Creates a cash booking and drives it through dispatch + driver actions to COMPLETED.
 * Returns the booking id and the delivery OTP that was sent to the customer.
 */
export async function completeBookingFlow(params: {
  customer: TestUser;
  driver: TestUser;
  driverId: string;
  vehicleId: string;
  serviceType?: ServiceType;
  vehicleCategory?: VehicleCategory;
  details?: Record<string, unknown>;
}): Promise<{ bookingId: string; otp: string; total: number }> {
  const { customer, driver, driverId, vehicleId } = params;
  const category = params.vehicleCategory ?? 'PICKUP';
  const { booking } = await createBooking(customer, { vehicleCategory: category, serviceType: params.serviceType ?? 'CARGO', details: params.details, paymentMethod: 'CASH' });

  const offer = await waitForOffer(booking.id);
  const accept = await api('POST', `/api/v1/drivers/offers/${offer.id}/accept`, { token: driver.token });
  if (accept.status !== 200) throw new Error(`Accept failed: ${JSON.stringify(accept.body)}`);

  const nav = await driverAction(driver.token, booking.id, 'NAVIGATE');
  if (nav.status !== 200) throw new Error(`NAVIGATE failed: ${JSON.stringify(nav.body)}`);
  const arrive = await driverAction(driver.token, booking.id, 'ARRIVE');
  if (arrive.status !== 200) throw new Error(`ARRIVE failed: ${JSON.stringify(arrive.body)}`);
  const loading = await driverAction(driver.token, booking.id, 'START_LOADING');
  if (loading.status !== 200) throw new Error(`START_LOADING failed: ${JSON.stringify(loading.body)}`);

  const pickupPhoto = await createFileAsset(driver.id);
  const trip = await driverAction(driver.token, booking.id, 'START_TRIP', { pickupPhotoFileIds: [pickupPhoto.id] });
  if (trip.status !== 200) throw new Error(`START_TRIP failed: ${JSON.stringify(trip.body)}`);

  // The customer can read the delivery code from their booking view.
  const detail = await api('GET', `/api/v1/bookings/${booking.id}`, { token: customer.token });
  const otp = detail.data.deliveryOtpCode as string;
  if (!otp) throw new Error('Delivery OTP not exposed to customer');

  const atDest = await driverAction(driver.token, booking.id, 'ARRIVE_DESTINATION');
  if (atDest.status !== 200) throw new Error(`ARRIVE_DESTINATION failed: ${JSON.stringify(atDest.body)}`);
  const unloading = await driverAction(driver.token, booking.id, 'START_UNLOADING');
  if (unloading.status !== 200) throw new Error(`START_UNLOADING failed: ${JSON.stringify(unloading.body)}`);

  const deliveryPhoto = await createFileAsset(driver.id);
  const complete = await driverAction(driver.token, booking.id, 'COMPLETE', { otp, deliveryPhotoFileIds: [deliveryPhoto.id] });
  if (complete.status !== 200) throw new Error(`COMPLETE failed: ${JSON.stringify(complete.body)} (otp=${otp})`);

  // Sanity: the assigned entities match what the caller expected.
  const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
  if (row.driverId !== driverId || row.vehicleId !== vehicleId) throw new Error('Booking was not assigned to the expected driver/vehicle');
  return { bookingId: booking.id, otp, total: Number(row.totalAmount) };
}
