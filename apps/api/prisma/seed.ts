/**
 * NexaMove database seed.
 *
 * Idempotent: safe to run multiple times. It seeds reference data (services, vehicle categories,
 * pricing, regions, settings, help articles) and, outside production, a demo company, drivers,
 * vehicles and customer accounts for local evaluation.
 *
 * Passwords are NEVER hardcoded. Provide SEED_ADMIN_PASSWORD and SEED_DEMO_PASSWORD in the
 * environment (see .env.example); if omitted, strong random passwords are generated and printed once.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import {
  DocumentStatus,
  DriverApprovalStatus,
  Prisma,
  Role,
  ServiceType,
  UserStatus,
  VehicleCategory,
} from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { CARGO_CATEGORIES, NAIROBI_REGION, SERVICE_CATALOG, VEHICLE_CATALOG } from '../src/lib/constants';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { COMPANY_PERMISSIONS } from '../src/lib/permissions';

const isProduction = process.env.NODE_ENV === 'production';
const randomPassword = (): string => `Nx-${crypto.randomBytes(9).toString('base64url')}!7a`;
const generated: { label: string; email: string; password: string }[] = [];

function resolvePassword(envKey: string, label: string, email: string): string {
  const fromEnv = process.env[envKey];
  if (fromEnv && fromEnv.length >= 8) return fromEnv;
  const password = randomPassword();
  generated.push({ label, email, password });
  return password;
}

const DAY = 86_400_000;
const FUTURE = new Date(Date.now() + 730 * DAY);

async function seedCatalogs(): Promise<void> {
  for (const s of SERVICE_CATALOG) {
    await prisma.serviceCategory.upsert({
      where: { code: s.code },
      create: { code: s.code, name: s.name, description: s.description, icon: s.icon, sortOrder: s.sortOrder, isActive: true },
      update: { name: s.name, description: s.description, icon: s.icon, sortOrder: s.sortOrder },
    });
  }
  for (const v of VEHICLE_CATALOG) {
    const data = {
      name: v.name,
      description: v.description,
      maxWeightKg: v.maxWeightKg,
      maxVolumeM3: v.maxVolumeM3,
      maxPassengers: v.maxPassengers,
      lengthCm: v.lengthCm,
      widthCm: v.widthCm,
      heightCm: v.heightCm,
      icon: v.icon,
      sortOrder: v.sortOrder,
      isActive: true,
    };
    await prisma.vehicleCategoryConfig.upsert({ where: { code: v.code }, create: { code: v.code, ...data }, update: data });
  }
  for (const [index, c] of CARGO_CATEGORIES.entries()) {
    await prisma.cargoCategory.upsert({
      where: { code: c.code },
      create: { code: c.code, name: c.name, isFragile: c.isFragile, sortOrder: index + 1 },
      update: { name: c.name, isFragile: c.isFragile, sortOrder: index + 1 },
    });
  }
  await prisma.operatingRegion.upsert({
    where: { code: NAIROBI_REGION.code },
    create: { ...NAIROBI_REGION, isActive: true },
    update: { name: NAIROBI_REGION.name, county: NAIROBI_REGION.county, centerLat: NAIROBI_REGION.centerLat, centerLng: NAIROBI_REGION.centerLng, radiusKm: NAIROBI_REGION.radiusKm },
  });
}

interface PricingSeed {
  serviceType: ServiceType;
  vehicleCategory: VehicleCategory;
  name: string;
  baseFare: number;
  perKmRate: number;
  minimumPrice: number;
  vehicleSurcharge?: number;
  perKgRate?: number;
  weightIncludedKg?: number;
  loadingFee?: number;
  unloadingFee?: number;
  packingFee?: number;
  dismantlingFee?: number;
  assemblyFee?: number;
  storageFee?: number;
  perFloorSurcharge?: number;
  noElevatorSurcharge?: number;
  waitingPerMinRate?: number;
  perHourRate?: number;
  perDayRate?: number;
  insuranceRatePercent?: number;
  scheduledDiscountPercent?: number;
  returnTripFactor?: number;
  cancellationFee?: number;
}

const cargoPricing: PricingSeed[] = [
  { serviceType: 'CARGO', vehicleCategory: 'MOTORCYCLE', name: 'Cargo — Motorcycle', baseFare: 150, perKmRate: 45, minimumPrice: 250, weightIncludedKg: 10, perKgRate: 20, loadingFee: 150, unloadingFee: 150 },
  { serviceType: 'CARGO', vehicleCategory: 'TUK_TUK', name: 'Cargo — Tuk-tuk', baseFare: 300, perKmRate: 70, minimumPrice: 500, weightIncludedKg: 50, perKgRate: 15, vehicleSurcharge: 100, loadingFee: 300, unloadingFee: 300 },
  { serviceType: 'CARGO', vehicleCategory: 'PICKUP', name: 'Cargo — Pickup', baseFare: 600, perKmRate: 95, minimumPrice: 1200, weightIncludedKg: 200, perKgRate: 12, vehicleSurcharge: 200, loadingFee: 500, unloadingFee: 500 },
  { serviceType: 'CARGO', vehicleCategory: 'SMALL_VAN', name: 'Cargo — Small Van', baseFare: 800, perKmRate: 110, minimumPrice: 1500, weightIncludedKg: 250, perKgRate: 10, vehicleSurcharge: 300, loadingFee: 600, unloadingFee: 600 },
  { serviceType: 'CARGO', vehicleCategory: 'PANEL_VAN', name: 'Cargo — Panel Van', baseFare: 1200, perKmRate: 130, minimumPrice: 2500, weightIncludedKg: 400, perKgRate: 9, vehicleSurcharge: 400, loadingFee: 800, unloadingFee: 800 },
  { serviceType: 'CARGO', vehicleCategory: 'CANTER', name: 'Cargo — Canter', baseFare: 2500, perKmRate: 170, minimumPrice: 5000, weightIncludedKg: 1500, perKgRate: 6, vehicleSurcharge: 800, loadingFee: 1500, unloadingFee: 1500 },
  { serviceType: 'CARGO', vehicleCategory: 'LIGHT_TRUCK', name: 'Cargo — Light Truck', baseFare: 3500, perKmRate: 200, minimumPrice: 7000, weightIncludedKg: 2500, perKgRate: 5, vehicleSurcharge: 1000, loadingFee: 2000, unloadingFee: 2000 },
  { serviceType: 'CARGO', vehicleCategory: 'MEDIUM_TRUCK', name: 'Cargo — Medium Truck', baseFare: 6000, perKmRate: 260, minimumPrice: 12000, weightIncludedKg: 5000, perKgRate: 4, vehicleSurcharge: 1500, loadingFee: 3000, unloadingFee: 3000 },
  { serviceType: 'CARGO', vehicleCategory: 'HEAVY_TRUCK', name: 'Cargo — Heavy Truck', baseFare: 15000, perKmRate: 380, minimumPrice: 25000, weightIncludedKg: 15000, perKgRate: 3, vehicleSurcharge: 3000, loadingFee: 5000, unloadingFee: 5000 },
  { serviceType: 'CARGO', vehicleCategory: 'FLATBED_TRUCK', name: 'Cargo — Flatbed Truck', baseFare: 12000, perKmRate: 350, minimumPrice: 20000, weightIncludedKg: 10000, perKgRate: 3.5, vehicleSurcharge: 2500, loadingFee: 4000, unloadingFee: 4000 },
  { serviceType: 'CARGO', vehicleCategory: 'REFRIGERATED_TRUCK', name: 'Cargo — Refrigerated Truck', baseFare: 8000, perKmRate: 300, minimumPrice: 15000, weightIncludedKg: 2000, perKgRate: 7, vehicleSurcharge: 2500, loadingFee: 3000, unloadingFee: 3000 },
];

const relocationBase = {
  loadingFee: 2500,
  unloadingFee: 2500,
  dismantlingFee: 2500,
  assemblyFee: 2500,
  storageFee: 3500,
  perFloorSurcharge: 400,
  noElevatorSurcharge: 1200,
  waitingPerMinRate: 20,
  insuranceRatePercent: 1.5,
  returnTripFactor: 1.5,
  cancellationFee: 1000,
};

const housePricing: PricingSeed[] = [
  { serviceType: 'HOUSE_RELOCATION', vehicleCategory: 'PICKUP', name: 'House Move — Pickup', baseFare: 2500, perKmRate: 110, minimumPrice: 8000, packingFee: 3500, scheduledDiscountPercent: 5, ...relocationBase },
  { serviceType: 'HOUSE_RELOCATION', vehicleCategory: 'SMALL_VAN', name: 'House Move — Small Van', baseFare: 3000, perKmRate: 125, minimumPrice: 10000, packingFee: 4500, scheduledDiscountPercent: 5, ...relocationBase },
  { serviceType: 'HOUSE_RELOCATION', vehicleCategory: 'PANEL_VAN', name: 'House Move — Panel Van', baseFare: 3500, perKmRate: 140, minimumPrice: 12000, packingFee: 5500, scheduledDiscountPercent: 5, ...relocationBase },
  { serviceType: 'HOUSE_RELOCATION', vehicleCategory: 'CANTER', name: 'House Move — Canter', baseFare: 5000, perKmRate: 165, minimumPrice: 18000, packingFee: 7500, scheduledDiscountPercent: 7, ...relocationBase, loadingFee: 3000, unloadingFee: 3000 },
  { serviceType: 'HOUSE_RELOCATION', vehicleCategory: 'LIGHT_TRUCK', name: 'House Move — Light Truck', baseFare: 6500, perKmRate: 185, minimumPrice: 22000, packingFee: 8500, scheduledDiscountPercent: 7, ...relocationBase, loadingFee: 3500, unloadingFee: 3500 },
  { serviceType: 'HOUSE_RELOCATION', vehicleCategory: 'MOVING_VEHICLE', name: 'House Move — Moving Vehicle', baseFare: 7500, perKmRate: 200, minimumPrice: 25000, packingFee: 9000, scheduledDiscountPercent: 7, ...relocationBase, loadingFee: 3500, unloadingFee: 3500 },
];

const officePricing: PricingSeed[] = [
  { serviceType: 'OFFICE_RELOCATION', vehicleCategory: 'PICKUP', name: 'Office Move — Pickup', baseFare: 3500, perKmRate: 120, minimumPrice: 12000, packingFee: 5500, scheduledDiscountPercent: 5, ...relocationBase },
  { serviceType: 'OFFICE_RELOCATION', vehicleCategory: 'PANEL_VAN', name: 'Office Move — Panel Van', baseFare: 4500, perKmRate: 140, minimumPrice: 15000, packingFee: 7000, scheduledDiscountPercent: 5, ...relocationBase },
  { serviceType: 'OFFICE_RELOCATION', vehicleCategory: 'CANTER', name: 'Office Move — Canter', baseFare: 6000, perKmRate: 170, minimumPrice: 20000, packingFee: 9000, scheduledDiscountPercent: 7, ...relocationBase, loadingFee: 3500, unloadingFee: 3500 },
  { serviceType: 'OFFICE_RELOCATION', vehicleCategory: 'LIGHT_TRUCK', name: 'Office Move — Light Truck', baseFare: 7500, perKmRate: 190, minimumPrice: 26000, packingFee: 10500, scheduledDiscountPercent: 7, ...relocationBase, loadingFee: 4000, unloadingFee: 4000 },
  { serviceType: 'OFFICE_RELOCATION', vehicleCategory: 'MOVING_VEHICLE', name: 'Office Move — Moving Vehicle', baseFare: 9000, perKmRate: 210, minimumPrice: 30000, packingFee: 12000, scheduledDiscountPercent: 7, ...relocationBase, loadingFee: 4000, unloadingFee: 4000 },
];

const passengerPricing: PricingSeed[] = [
  { serviceType: 'PASSENGER', vehicleCategory: 'PASSENGER_VEHICLE', name: 'Passenger — Standard Vehicle', baseFare: 300, perKmRate: 85, minimumPrice: 500, waitingPerMinRate: 10, perHourRate: 700, perDayRate: 9000, scheduledDiscountPercent: 5, returnTripFactor: 1.5, cancellationFee: 200 },
];

async function seedPricing(): Promise<void> {
  for (const p of [...cargoPricing, ...housePricing, ...officePricing, ...passengerPricing]) {
    const data = {
      name: p.name,
      isActive: true,
      currency: 'KES',
      baseFare: p.baseFare,
      perKmRate: p.perKmRate,
      minimumPrice: p.minimumPrice,
      vehicleSurcharge: p.vehicleSurcharge ?? 0,
      perKgRate: p.perKgRate ?? 0,
      weightIncludedKg: p.weightIncludedKg ?? 0,
      loadingFee: p.loadingFee ?? 0,
      unloadingFee: p.unloadingFee ?? 0,
      packingFee: p.packingFee ?? 0,
      dismantlingFee: p.dismantlingFee ?? 0,
      assemblyFee: p.assemblyFee ?? 0,
      storageFee: p.storageFee ?? 0,
      perFloorSurcharge: p.perFloorSurcharge ?? 0,
      noElevatorSurcharge: p.noElevatorSurcharge ?? 0,
      waitingPerMinRate: p.waitingPerMinRate ?? 15,
      perHourRate: p.perHourRate ?? 0,
      perDayRate: p.perDayRate ?? 0,
      insuranceRatePercent: p.insuranceRatePercent ?? 1.5,
      scheduledDiscountPercent: p.scheduledDiscountPercent ?? 5,
      returnTripFactor: p.returnTripFactor ?? 1.6,
      cancellationFee: p.cancellationFee ?? 300,
    };
    await prisma.pricingConfiguration.upsert({
      where: { serviceType_vehicleCategory: { serviceType: p.serviceType, vehicleCategory: p.vehicleCategory } },
      create: { serviceType: p.serviceType, vehicleCategory: p.vehicleCategory, ...data },
      update: {}, // Keep admin edits on re-seed; only create missing configurations.
    });
  }
}

async function seedSettings(): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.systemSetting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue, category: key, description: `NexaMove ${key.replace(/_/g, ' ')} settings` },
      update: {},
    });
  }
}

const HELP_ARTICLES = [
  {
    slug: 'how-to-book-a-move',
    title: 'How to book a move on NexaMove',
    category: 'Bookings',
    sortOrder: 1,
    body: 'Choose Cargo Transport, House Relocation, Office Relocation or Passenger Transport from your dashboard. Enter your pickup and destination, add details such as weight or rooms, then compare the live price for each vehicle type. Select a vehicle, review the itemised quote, and confirm with cash or M-Pesa. You will receive live updates as a driver is matched and while your goods are in transit.',
  },
  {
    slug: 'paying-with-mpesa',
    title: 'Paying with M-Pesa',
    category: 'Payments',
    sortOrder: 2,
    body: 'When you select M-Pesa at checkout, a payment prompt is sent to the phone number you provide. Enter your M-Pesa PIN to authorise the payment. NexaMove confirms every payment directly with Safaricom before your booking is dispatched. If the prompt does not arrive, you can resend it from the booking page. Cash payments are collected by the driver on delivery.',
  },
  {
    slug: 'tracking-your-delivery',
    title: 'Tracking your delivery',
    category: 'Tracking',
    sortOrder: 3,
    body: 'Once a driver is assigned, open the booking page to see your driver and vehicle details and follow their location on the map. You also receive notifications at each milestone: driver assigned, driver arriving, loading, in transit, arrived and delivered. Share your delivery code only with the driver when your goods have been delivered.',
  },
  {
    slug: 'house-relocation-checklist',
    title: 'House relocation checklist',
    category: 'Moving guides',
    sortOrder: 4,
    body: 'Book a survey or estimate at least 3 days before moving. Pack valuables and documents separately, label boxes by room, defrost and empty appliances 24 hours before the move, and reserve parking or lift access at both properties. Confirm whether your quote includes loading, packing, dismantling and assembly so there are no surprises on moving day.',
  },
  {
    slug: 'what-to-do-if-something-is-damaged',
    title: 'What to do if something is damaged or missing',
    category: 'Disputes',
    sortOrder: 5,
    body: 'Report the issue from the booking page within 48 hours of delivery. Attach photos of the damage, describe what happened, and keep the affected items in the condition they arrived. Our resolutions team reviews the evidence, driver records and any insurance cover, and will contact you with a decision. Approved refunds are returned to your original payment method.',
  },
  {
    slug: 'driving-with-nexamove',
    title: 'Driving with NexaMove: getting approved',
    category: 'Drivers',
    sortOrder: 6,
    body: 'Register a driver account, complete your profile with your national ID and driving licence details, then upload clear photos of your documents. Add your vehicle with its registration, capacity and insurance details. Our team reviews applications, normally within 24 hours. Once approved, go online during hours you want to work and accept offers from the dispatch pool.',
  },
];

async function seedHelp(): Promise<void> {
  for (const article of HELP_ARTICLES) {
    await prisma.helpArticle.upsert({
      where: { slug: article.slug },
      create: { ...article, isPublished: true },
      update: { title: article.title, body: article.body, category: article.category, sortOrder: article.sortOrder, isPublished: true },
    });
  }
}

async function seedPromotion(): Promise<void> {
  const exists = await prisma.promotion.findUnique({ where: { code: 'WELCOME10' } });
  if (exists) return;
  await prisma.promotion.create({
    data: {
      code: 'WELCOME10',
      title: '10% off your first NexaMove booking',
      description: 'Save 10% on your first booking, up to KES 1,000 off. Minimum booking value KES 1,500.',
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

async function ensureUser(input: {
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  role: Role;
  password: string;
  verified?: boolean;
}): Promise<{ id: string }> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) return existing;
  const passwordHash = await bcrypt.hash(input.password, 12);
  return prisma.user.create({
    data: {
      email: input.email,
      phone: input.phone,
      firstName: input.firstName,
      lastName: input.lastName,
      role: input.role,
      passwordHash,
      status: input.verified === false ? UserStatus.PENDING_VERIFICATION : UserStatus.ACTIVE,
      emailVerifiedAt: input.verified === false ? null : new Date(),
      phoneVerifiedAt: input.verified === false ? null : new Date(),
      ...(input.role === Role.CUSTOMER ? { customerProfile: { create: {} } } : {}),
    },
    select: { id: true },
  });
}

async function seedAdmin(): Promise<{ id: string }> {
  const email = process.env.SEED_ADMIN_EMAIL || 'superadmin@nexamove.co.ke';
  const password = resolvePassword('SEED_ADMIN_PASSWORD', 'Super Admin', email);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.role !== Role.SUPER_ADMIN) {
      await prisma.user.update({ where: { id: existing.id }, data: { role: Role.SUPER_ADMIN, status: UserStatus.ACTIVE } });
    }
    return existing;
  }
  const passwordHash = await bcrypt.hash(password, 12);
  return prisma.user.create({
    data: {
      email,
      phone: process.env.SEED_ADMIN_PHONE || '254700100001',
      firstName: 'NexaMove',
      lastName: 'Super Admin',
      role: Role.SUPER_ADMIN,
      passwordHash,
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      phoneVerifiedAt: new Date(),
    },
    select: { id: true },
  });
}

async function seedDemo(adminId: string): Promise<void> {
  const demoPassword = resolvePassword('SEED_DEMO_PASSWORD', 'Demo accounts', 'customer@demo.nexamove.co.ke');

  // --- Demo customer -------------------------------------------------------
  const customer = await ensureUser({ email: 'customer@demo.nexamove.co.ke', phone: '254712000001', firstName: 'Amina', lastName: 'Wanjiku', role: Role.CUSTOMER, password: demoPassword });
  if (customer) {
    await prisma.customerProfile.upsert({ where: { userId: customer.id }, create: { userId: customer.id, preferredPayment: 'MPESA' }, update: {} });
    const addresses = [
      { label: 'Home', line1: 'Westlands Road, Parklands', area: 'Westlands', county: 'Nairobi', lat: -1.2622, lng: 36.8065, isDefault: true, instructions: 'Gate 3, ask for Amina at reception' },
      { label: 'Office', line1: 'Upper Hill, Hospital Road', area: 'Upper Hill', county: 'Nairobi', lat: -1.2955, lng: 36.8172, isDefault: false, instructions: 'Loading bay at the back of the building' },
    ];
    for (const a of addresses) {
      const exists = await prisma.address.findFirst({ where: { userId: customer.id, label: a.label } });
      if (!exists) await prisma.address.create({ data: { userId: customer.id, ...a, city: 'Nairobi' } });
    }
  }

  // --- Demo transport company ---------------------------------------------
  const owner = await ensureUser({ email: 'fleet@demo.nexamove.co.ke', phone: '254712000010', firstName: 'David', lastName: 'Mwangi', role: Role.COMPANY_OWNER, password: demoPassword });
  let company = await prisma.transportCompany.findUnique({ where: { registrationNumber: 'PVT-DEMO-001' } });
  if (!company) {
    company = await prisma.transportCompany.create({
      data: {
        name: 'Nairobi Fleet Partners Ltd',
        slug: 'nairobi-fleet-partners',
        registrationNumber: 'PVT-DEMO-001',
        email: 'ops@nairobifleet.co.ke',
        phone: '254712000011',
        address: 'Industrial Area, Nairobi',
        description: 'Demo transport company with a mixed fleet for house, office and cargo moves.',
        ownerId: owner.id,
        status: 'APPROVED',
        approvedAt: new Date(),
      },
    });
  }
  await prisma.companyEmployee.upsert({
    where: { companyId_userId: { companyId: company.id, userId: owner.id } },
    create: { companyId: company.id, userId: owner.id, role: Role.COMPANY_OWNER, title: 'Managing Director', permissions: [...COMPANY_PERMISSIONS], status: 'ACTIVE' },
    update: { role: Role.COMPANY_OWNER, status: 'ACTIVE', permissions: [...COMPANY_PERMISSIONS] },
  });
  if (owner) await prisma.user.update({ where: { id: owner.id }, data: { role: Role.COMPANY_OWNER, status: UserStatus.ACTIVE } });

  // Dispatcher staff account for the company (has bookings.assign and fleet.track).
  const dispatcher = await ensureUser({ email: 'dispatcher@demo.nexamove.co.ke', phone: '254712000012', firstName: 'Grace', lastName: 'Achieng', role: Role.DISPATCHER, password: demoPassword });
  await prisma.companyEmployee.upsert({
    where: { companyId_userId: { companyId: company.id, userId: dispatcher.id } },
    create: { companyId: company.id, userId: dispatcher.id, role: Role.DISPATCHER, title: 'Dispatch Coordinator', permissions: [], status: 'ACTIVE' },
    update: { role: Role.DISPATCHER, status: 'ACTIVE' },
  });

  // --- Demo drivers --------------------------------------------------------
  const driverUser = await ensureUser({ email: 'driver@demo.nexamove.co.ke', phone: '254712000020', firstName: 'Peter', lastName: 'Otieno', role: Role.DRIVER, password: demoPassword });
  const driver = await prisma.driverProfile.upsert({
    where: { userId: driverUser.id },
    create: {
      userId: driverUser.id,
      nationalIdNumber: '12345678',
      licenseNumber: 'DL-DEMO-0001',
      licenseExpiry: FUTURE,
      approvalStatus: DriverApprovalStatus.APPROVED,
      approvedAt: new Date(),
      approvedById: adminId,
      payoutMethod: 'MPESA',
      payoutPhone: '254712000020',
      ratingAvg: new Prisma.Decimal(4.8),
      ratingCount: 12,
      lastLat: -1.286389,
      lastLng: 36.817223,
      lastLocationAt: new Date(),
    },
    update: { licenseExpiry: FUTURE, approvalStatus: DriverApprovalStatus.APPROVED },
  });
  await prisma.driverAvailability.upsert({
    where: { driverId: driver.id },
    create: { driverId: driver.id, isOnline: false, isAvailable: true, serviceAreas: ['NAIROBI'], maxPickupRadiusKm: 20, vehicleAvailable: true },
    update: {},
  });

  const companyDriverUser = await ensureUser({ email: 'driver2@demo.nexamove.co.ke', phone: '254712000021', firstName: 'Samuel', lastName: 'Kariuki', role: Role.DRIVER, password: demoPassword });
  const companyDriver = await prisma.driverProfile.upsert({
    where: { userId: companyDriverUser.id },
    create: {
      userId: companyDriverUser.id,
      companyId: company.id,
      nationalIdNumber: '23456789',
      licenseNumber: 'DL-DEMO-0002',
      licenseExpiry: FUTURE,
      approvalStatus: DriverApprovalStatus.APPROVED,
      approvedAt: new Date(),
      approvedById: adminId,
      payoutMethod: 'MPESA',
      payoutPhone: '254712000021',
      ratingAvg: new Prisma.Decimal(4.6),
      ratingCount: 8,
      lastLat: -1.3002,
      lastLng: 36.8251,
      lastLocationAt: new Date(),
    },
    update: { companyId: company.id, licenseExpiry: FUTURE, approvalStatus: DriverApprovalStatus.APPROVED },
  });
  await prisma.driverAvailability.upsert({
    where: { driverId: companyDriver.id },
    create: { driverId: companyDriver.id, isOnline: false, isAvailable: true, serviceAreas: ['NAIROBI'], maxPickupRadiusKm: 25, vehicleAvailable: true },
    update: {},
  });
  await prisma.companyEmployee.upsert({
    where: { companyId_userId: { companyId: company.id, userId: companyDriverUser.id } },
    create: { companyId: company.id, userId: companyDriverUser.id, role: Role.DRIVER, title: 'Driver', permissions: [], status: 'ACTIVE' },
    update: { status: 'ACTIVE', role: Role.DRIVER },
  });

  // --- Demo vehicles -------------------------------------------------------
  const vehicles: {
    ownerId: string | null;
    companyId: string | null;
    assignedDriverId: string;
    registrationNumber: string;
    category: VehicleCategory;
    make: string;
    model: string;
    year: number;
    color: string;
    maxLoadKg: number;
    lengthCm: number;
    widthCm: number;
    heightCm: number;
    passengerCapacity: number;
  }[] = [
    { ownerId: driverUser.id, companyId: null, assignedDriverId: driver.id, registrationNumber: 'KDA 101A', category: 'PICKUP', make: 'Isuzu', model: 'D-Max', year: 2021, color: 'White', maxLoadKg: 800, lengthCm: 180, widthCm: 140, heightCm: 60, passengerCapacity: 0 },
    { ownerId: driverUser.id, companyId: null, assignedDriverId: driver.id, registrationNumber: 'KDB 202B', category: 'PANEL_VAN', make: 'Nissan', model: 'NV350', year: 2020, color: 'Silver', maxLoadKg: 1200, lengthCm: 280, widthCm: 150, heightCm: 160, passengerCapacity: 0 },
    { ownerId: null, companyId: company.id, assignedDriverId: companyDriver.id, registrationNumber: 'KDC 303C', category: 'CANTER', make: 'Mitsubishi', model: 'Fuso Canter', year: 2019, color: 'Blue', maxLoadKg: 3500, lengthCm: 420, widthCm: 200, heightCm: 200, passengerCapacity: 0 },
  ];
  for (const v of vehicles) {
    const existing = await prisma.vehicle.findUnique({ where: { registrationNumber: v.registrationNumber } });
    if (existing) continue;
    await prisma.vehicle.create({
      data: {
        ...v,
        insuranceProvider: 'Jubilee Insurance',
        insurancePolicyNumber: `POL-${v.registrationNumber.replace(/\s+/g, '')}`,
        insuranceExpiry: FUTURE,
        inspectionStatus: 'PASSED',
        inspectionExpiry: FUTURE,
        approvalStatus: 'APPROVED',
        approvedAt: new Date(),
        approvedById: adminId,
        isAvailable: true,
      },
    });
  }
  // Approved demo document rows so the admin review screens show realistic data.
  if (driver) {
    const docCount = await prisma.driverDocument.count({ where: { driverId: driver.id } });
    if (docCount === 0) {
      await prisma.driverDocument.createMany({
        data: [
          { driverId: driver.id, type: 'NATIONAL_ID', storageKey: 'demo/national-id.pdf', fileName: 'national-id-demo.pdf', mimeType: 'application/pdf', sizeBytes: 120000, status: DocumentStatus.APPROVED, reviewedById: adminId, reviewedAt: new Date() },
          { driverId: driver.id, type: 'DRIVING_LICENCE', storageKey: 'demo/driving-licence.pdf', fileName: 'driving-licence-demo.pdf', mimeType: 'application/pdf', sizeBytes: 98000, status: DocumentStatus.APPROVED, reviewedById: adminId, reviewedAt: new Date(), expiresAt: FUTURE },
        ],
      });
    }
  }
}

async function main(): Promise<void> {
  if (isProduction && process.env.SEED_DEMO_DATA === 'true') {
    throw new Error('Refusing to seed demo accounts with NODE_ENV=production. Remove SEED_DEMO_DATA or unset NODE_ENV.');
  }
  console.log('[seed] seeding catalogs, pricing, settings and help articles...');
  await seedCatalogs();
  await seedPricing();
  await seedSettings();
  await seedHelp();
  await seedPromotion();

  console.log('[seed] seeding administrator...');
  const admin = await seedAdmin();

  if (!isProduction && process.env.SEED_DEMO_DATA !== 'false') {
    console.log('[seed] seeding demo company, drivers, vehicles and customer...');
    await seedDemo(admin.id);
  } else {
    console.log('[seed] skipping demo data (production or SEED_DEMO_DATA=false).');
  }

  console.log('[seed] done.');
  if (generated.length) {
    console.log('\n=== Generated development credentials (shown once — store them securely) ===');
    for (const g of generated) console.log(`${g.label}: ${g.email} / ${g.password}`);
    console.log('Set SEED_ADMIN_PASSWORD and SEED_DEMO_PASSWORD in apps/api/.env to choose your own.\n');
  } else {
    console.log('[seed] accounts created using SEED_ADMIN_PASSWORD / SEED_DEMO_PASSWORD from the environment.');
  }
  if (!isProduction) {
    console.log('Demo logins (when demo data is seeded):');
    console.log('  Customer:   customer@demo.nexamove.co.ke');
    console.log('  Driver:     driver@demo.nexamove.co.ke  (independent, Pickup + Panel Van)');
    console.log('  Driver 2:   driver2@demo.nexamove.co.ke (company driver, Canter)');
    console.log('  Company:    fleet@demo.nexamove.co.ke   (owner)');
    console.log('  Dispatcher: dispatcher@demo.nexamove.co.ke');
  }
}

main()
  .catch((err) => {
    console.error('[seed] failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
