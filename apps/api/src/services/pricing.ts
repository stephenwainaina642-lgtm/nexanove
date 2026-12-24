import { Prisma, Promotion, ServiceType, VehicleCategory } from '@prisma/client';
import { z } from 'zod';
import { prisma, Tx } from '../lib/prisma';
import { badRequest, unprocessable } from '../lib/errors';
import { generateReference, round2 } from '../lib/utils';
import { getSetting, getNumberSetting } from '../lib/settings';
import { ADDITIONAL_SERVICES } from '../lib/constants';
import { assertServiceArea, getRoute, RouteResult } from './geo';
import { quoteInputSchema, quoteOptionsInputSchema, ADDITIONAL_SERVICE_CODES } from '../schemas/booking';

export type QuoteInput = z.infer<typeof quoteInputSchema>;
export type QuoteOptionsInput = z.infer<typeof quoteOptionsInputSchema>;
export type QuoteDetails = QuoteInput['details'];

type ConfigWithRelations = Prisma.PricingConfigurationGetPayload<{
  include: { vehicleConfig: true; serviceConfig: true };
}>;

interface TaxSettings {
  enabled?: boolean;
  ratePercent?: number;
  label?: string;
}
interface CommissionSettings {
  defaultRatePercent?: number;
  companyRatePercent?: number;
}
interface PricingExtras {
  packagingMaterialsFee?: number;
  freeWaitingMinutes?: number;
}
interface FeatureSettings {
  passengerEnabled?: boolean;
  cargoEnabled?: boolean;
  houseRelocationEnabled?: boolean;
  officeRelocationEnabled?: boolean;
}

export interface PricingBreakdownLine {
  key: string;
  label: string;
  amount: number;
}

export interface PricingBreakdown {
  currency: string;
  baseFare: number;
  distanceCharge: number;
  vehicleCharge: number;
  weightSurcharge: number;
  servicesCharge: number;
  waitingCharge: number;
  insuranceCharge: number;
  accessCharge: number;
  demandAdjustment: number;
  minimumPriceAdjustment: number;
  subtotal: number;
  scheduledDiscount: number;
  promoDiscount: number;
  discountAmount: number;
  taxRatePercent: number;
  taxLabel: string;
  taxAmount: number;
  total: number;
  commissionRatePercent: number;
  platformFee: number;
  providerEarning: number;
  distanceKm: number;
  durationMin: number;
  pricingConfigId: string;
  routeProvider: string;
  lines: PricingBreakdownLine[];
  appliedServices: string[];
}

interface RawCharges {
  breakdown: Omit<
    PricingBreakdown,
    'promoDiscount' | 'discountAmount' | 'minimumPriceAdjustment' | 'subtotal' | 'taxRatePercent' | 'taxLabel' | 'taxAmount' | 'total' | 'commissionRatePercent' | 'platformFee' | 'providerEarning'
  >;
  charges: number;
  scheduledDiscount: number;
  minimumPrice: number;
  taxRatePercent: number;
  taxLabel: string;
}

const num = (v: Prisma.Decimal | number | string | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export function assertServiceEnabled(serviceType: ServiceType, features: FeatureSettings): void {
  const key: Record<ServiceType, keyof FeatureSettings> = {
    CARGO: 'cargoEnabled',
    HOUSE_RELOCATION: 'houseRelocationEnabled',
    OFFICE_RELOCATION: 'officeRelocationEnabled',
    PASSENGER: 'passengerEnabled',
  };
  if (features[key[serviceType]] === false) {
    throw unprocessable(`The ${serviceType.toLowerCase().replace(/_/g, ' ')} service is currently disabled`);
  }
}

function checkCompatibility(
  serviceType: ServiceType,
  vehicleCategory: VehicleCategory,
  config: { vehicleConfig: ConfigWithRelations['vehicleConfig'] },
  details: QuoteDetails,
): string | null {
  const vc = config.vehicleConfig;
  if (!vc.isActive) return 'This vehicle category is not active';
  if (serviceType === 'PASSENGER' && vehicleCategory !== 'PASSENGER_VEHICLE') return 'Passenger transport requires a passenger vehicle';
  if (serviceType !== 'PASSENGER' && vehicleCategory === 'PASSENGER_VEHICLE') return 'Passenger vehicles cannot be used for cargo or relocation';
  if (serviceType === 'PASSENGER') {
    const count = details.passengerCount ?? 1;
    if (count > vc.maxPassengers) return `This vehicle seats at most ${vc.maxPassengers} passengers`;
    return null;
  }
  const weight = details.estimatedWeightKg ?? 0;
  if (weight > num(vc.maxWeightKg)) return `Maximum load for ${vc.name} is ${num(vc.maxWeightKg)} kg`;
  const volumeM3 =
    ((details.cargoLengthCm ?? 0) * (details.cargoWidthCm ?? 0) * (details.cargoHeightCm ?? 0)) / 1_000_000;
  if (volumeM3 > 0 && volumeM3 > num(vc.maxVolumeM3)) return `Cargo volume (${volumeM3.toFixed(2)} m³) exceeds ${vc.name} capacity of ${num(vc.maxVolumeM3)} m³`;
  return null;
}

function computeRawCharges(
  config: ConfigWithRelations,
  route: RouteResult,
  details: QuoteDetails,
  settings: { tax: TaxSettings; extras: PricingExtras; commission: CommissionSettings },
): RawCharges {
  const serviceType = config.serviceType;
  const allowedServices = new Set(
    ADDITIONAL_SERVICES.filter((s) => s.services.includes(serviceType)).map((s) => s.code),
  );
  const rawServices = new Set<string>(details.additionalServices ?? []);
  if (details.loadingRequired) rawServices.add('LOADING');
  if (details.unloadingRequired) rawServices.add('UNLOADING');
  if (details.packingRequired) rawServices.add('PACKING');
  if (details.dismantlingRequired) rawServices.add('FURNITURE_DISMANTLING');
  if (details.assemblyRequired) rawServices.add('FURNITURE_ASSEMBLY');
  if (details.storageRequired) rawServices.add('TEMPORARY_STORAGE');
  if (details.returnTrip) rawServices.add('RETURN_TRIP');

  for (const code of rawServices) {
    if (!ADDITIONAL_SERVICE_CODES.includes(code as (typeof ADDITIONAL_SERVICE_CODES)[number])) {
      throw unprocessable(`Unknown additional service: ${code}`);
    }
    if (!allowedServices.has(code)) {
      throw unprocessable(`Service ${code.replace(/_/g, ' ').toLowerCase()} is not available for ${serviceType.replace(/_/g, ' ').toLowerCase()}`);
    }
  }

  const currency = config.currency || 'KES';
  const distanceKm = round2(Math.max(0.1, route.distanceKm));
  const isReturn = rawServices.has('RETURN_TRIP');
  const returnFactor = isReturn ? Math.max(1, num(config.returnTripFactor)) : 1;
  const baseFare = round2(num(config.baseFare));
  const distanceCharge = round2(distanceKm * num(config.perKmRate) * returnFactor);
  const vehicleCharge = round2(num(config.vehicleSurcharge));
  const weight = Math.max(0, details.estimatedWeightKg ?? 0);
  const weightSurcharge = round2(Math.max(0, weight - num(config.weightIncludedKg)) * num(config.perKgRate));

  const core = round2(baseFare + distanceCharge + vehicleCharge + weightSurcharge);
  const lines: PricingBreakdownLine[] = [
    { key: 'baseFare', label: 'Base fare', amount: baseFare },
    { key: 'distanceCharge', label: `Distance (${distanceKm} km)`, amount: distanceCharge },
  ];
  if (vehicleCharge > 0) lines.push({ key: 'vehicleCharge', label: `${config.vehicleCategory.replace(/_/g, ' ').toLowerCase()} vehicle`, amount: vehicleCharge });
  if (weightSurcharge > 0) lines.push({ key: 'weightSurcharge', label: `Weight surcharge (${weight} kg)`, amount: weightSurcharge });

  let servicesCharge = 0;
  const addService = (key: string, label: string, amount: number) => {
    if (amount > 0) {
      servicesCharge = round2(servicesCharge + amount);
      lines.push({ key, label, amount: round2(amount) });
    }
  };
  if (rawServices.has('LOADING')) addService('loading', 'Loading crew', num(config.loadingFee));
  if (rawServices.has('UNLOADING')) addService('unloading', 'Unloading crew', num(config.unloadingFee));
  if (rawServices.has('PACKING')) addService('packing', 'Professional packing', num(config.packingFee));
  if (rawServices.has('FURNITURE_DISMANTLING')) addService('dismantling', 'Furniture dismantling', num(config.dismantlingFee));
  if (rawServices.has('FURNITURE_ASSEMBLY')) addService('assembly', 'Furniture assembly', num(config.assemblyFee));
  if (rawServices.has('TEMPORARY_STORAGE')) addService('storage', 'Temporary storage', num(config.storageFee));
  if (rawServices.has('PACKAGING_MATERIALS')) {
    addService('packagingMaterials', 'Packaging materials', num(settings.extras.packagingMaterialsFee ?? 1500));
  }

  const extraHours = Math.max(0, details.durationHours ?? 0);
  const extraDays = Math.max(0, details.durationDays ?? 0);
  if (extraHours > 0) addService('extraHours', `Hourly hire (${extraHours} h)`, extraHours * num(config.perHourRate));
  if (extraDays > 0) addService('extraDays', `Multi-day hire (${extraDays} days)`, extraDays * num(config.perDayRate));

  const freeWaiting = num(settings.extras.freeWaitingMinutes ?? 15);
  const waitingMinutes = Math.max(0, details.waitingMinutes ?? 0);
  const waitingCharge = waitingMinutes > freeWaiting ? round2((waitingMinutes - freeWaiting) * num(config.waitingPerMinRate)) : 0;
  if (waitingCharge > 0) lines.push({ key: 'waiting', label: `Waiting time (${waitingMinutes - freeWaiting} min)`, amount: waitingCharge });

  const accessCharge = round2(
    Math.max(0, details.floors ?? 0) * num(config.perFloorSurcharge) +
      (details.hasElevator === false && (details.floors ?? 0) > 0 ? num(config.noElevatorSurcharge) : 0),
  );
  if (accessCharge > 0) lines.push({ key: 'access', label: 'Stair / access surcharge', amount: accessCharge });

  let insuranceCharge = 0;
  if (rawServices.has('INSURANCE')) {
    const declaredValue = details.declaredValue && details.declaredValue > 0 ? details.declaredValue : core;
    insuranceCharge = round2((declaredValue * num(config.insuranceRatePercent)) / 100);
    if (insuranceCharge > 0) lines.push({ key: 'insurance', label: `Transit insurance (declared KES ${declaredValue.toLocaleString('en-KE')})`, amount: insuranceCharge });
  }

  const demandMultiplier = clamp(num(config.demandMultiplier) || 1, 0.5, 3);
  const demandAdjustment = round2(core * (demandMultiplier - 1));
  if (demandAdjustment !== 0) lines.push({ key: 'demand', label: demandMultiplier > 1 ? `Demand pricing (×${demandMultiplier})` : `Demand adjustment (×${demandMultiplier})`, amount: demandAdjustment });

  const charges = round2(core + servicesCharge + waitingCharge + accessCharge + insuranceCharge + demandAdjustment);
  const scheduledDiscount = details.isScheduled ? round2((charges * num(config.scheduledDiscountPercent)) / 100) : 0;

  const taxSettings = settings.tax;
  const taxRatePercent = config.taxPercent !== null && config.taxPercent !== undefined ? num(config.taxPercent) : taxSettings.enabled === false ? 0 : num(taxSettings.ratePercent ?? 0);
  const taxLabel = taxSettings.label || 'VAT';

  return {
    charges,
    scheduledDiscount,
    minimumPrice: num(config.minimumPrice),
    taxRatePercent,
    taxLabel,
    breakdown: {
      currency,
      baseFare,
      distanceCharge,
      vehicleCharge,
      weightSurcharge,
      servicesCharge,
      waitingCharge,
      insuranceCharge,
      accessCharge,
      demandAdjustment,
      scheduledDiscount,
      distanceKm,
      durationMin: route.durationMin,
      pricingConfigId: config.id,
      routeProvider: route.provider,
      lines,
      appliedServices: [...rawServices],
    },
  };
}

function promoDiscountFor(promo: Promotion, baseAmount: number): number {
  if (baseAmount <= 0) return 0;
  let discount = promo.type === 'PERCENTAGE' ? (baseAmount * num(promo.value)) / 100 : num(promo.value);
  if (promo.maxDiscount !== null && promo.maxDiscount !== undefined) discount = Math.min(discount, num(promo.maxDiscount));
  return round2(Math.min(baseAmount, Math.max(0, discount)));
}

async function loadPromo(
  tx: Tx,
  rawCode: string | undefined,
  ctx: { userId?: string; serviceType: ServiceType; vehicleCategory: VehicleCategory; amount: number },
): Promise<Promotion | null> {
  const code = rawCode?.trim().toUpperCase();
  if (!code) return null;
  const promo = await tx.promotion.findUnique({ where: { code } });
  const now = new Date();
  if (!promo || !promo.isActive) throw unprocessable('Promotion code is not valid');
  if (promo.validFrom > now || promo.validUntil < now) throw unprocessable('Promotion code has expired or is not active yet');
  if (promo.serviceTypes.length > 0 && !promo.serviceTypes.includes(ctx.serviceType)) throw unprocessable('Promotion code does not apply to this service');
  if (promo.vehicleCategories.length > 0 && !promo.vehicleCategories.includes(ctx.vehicleCategory)) throw unprocessable('Promotion code does not apply to this vehicle type');
  if (ctx.amount < num(promo.minBookingAmount)) throw unprocessable(`Promotion requires a minimum booking value of KES ${num(promo.minBookingAmount).toLocaleString('en-KE')}`);
  if (promo.usageLimit !== null && promo.usageLimit !== undefined && promo.usedCount >= promo.usageLimit) throw unprocessable('Promotion code usage limit has been reached');
  if (ctx.userId) {
    const used = await tx.promotionRedemption.count({ where: { promotionId: promo.id, userId: ctx.userId } });
    if (used >= promo.perUserLimit) throw unprocessable('You have already used this promotion code');
  }
  return promo;
}

function finalizeBreakdown(raw: RawCharges, promo: Promotion | null, commissionRatePercent: number): PricingBreakdown {
  const baseForPromo = round2(Math.max(0, raw.charges - raw.scheduledDiscount));
  const promoDiscount = promo ? promoDiscountFor(promo, baseForPromo) : 0;
  const discountAmount = round2(raw.scheduledDiscount + promoDiscount);
  const fareBeforeMinimum = round2(raw.charges - discountAmount);
  const minimumPriceAdjustment = raw.minimumPrice > fareBeforeMinimum ? round2(raw.minimumPrice - fareBeforeMinimum) : 0;
  const subtotal = round2(raw.charges + minimumPriceAdjustment);
  const taxable = round2(subtotal - discountAmount);
  const taxAmount = round2((taxable * raw.taxRatePercent) / 100);
  const total = round2(taxable + taxAmount);
  const platformFee = round2((taxable * commissionRatePercent) / 100);
  const providerEarning = round2(taxable - platformFee);
  const lines = [...raw.breakdown.lines];
  if (raw.scheduledDiscount > 0) lines.push({ key: 'scheduledDiscount', label: 'Scheduled booking discount', amount: -raw.scheduledDiscount });
  if (promoDiscount > 0) lines.push({ key: 'promoDiscount', label: 'Promotion discount', amount: -promoDiscount });
  if (minimumPriceAdjustment > 0) lines.push({ key: 'minimumAdjustment', label: 'Minimum fare adjustment', amount: minimumPriceAdjustment });
  return {
    ...raw.breakdown,
    lines,
    scheduledDiscount: raw.scheduledDiscount,
    promoDiscount,
    discountAmount,
    minimumPriceAdjustment,
    subtotal,
    taxRatePercent: raw.taxRatePercent,
    taxLabel: raw.taxLabel,
    taxAmount,
    total,
    commissionRatePercent,
    platformFee,
    providerEarning,
  };
}

async function loadPricingContext() {
  const [tax, commission, extras, features, bookingRules] = await Promise.all([
    getSetting<TaxSettings>('tax'),
    getSetting<CommissionSettings>('commission'),
    getSetting<PricingExtras>('pricing_extras'),
    getSetting<FeatureSettings>('features'),
    getSetting<Record<string, unknown>>('booking_rules'),
  ]);
  return { tax, commission, extras, features, bookingRules };
}

export interface QuoteView extends PricingBreakdown {
  quoteRef: string;
  serviceType: ServiceType;
  vehicleCategory: VehicleCategory;
  expiresAt: Date;
  pickupLat: number;
  pickupLng: number;
  destinationLat: number;
  destinationLng: number;
}

export async function previewQuote(userId: string | undefined, input: QuoteInput): Promise<QuoteView> {
  const ctx = await loadPricingContext();
  assertServiceEnabled(input.serviceType, ctx.features);
  await assertServiceArea(input.pickup.lat, input.pickup.lng);

  const config = await prisma.pricingConfiguration.findUnique({
    where: { serviceType_vehicleCategory: { serviceType: input.serviceType, vehicleCategory: input.vehicleCategory } },
    include: { vehicleConfig: true, serviceConfig: true },
  });
  if (!config || !config.isActive) throw unprocessable('Pricing is not configured for this service and vehicle category');
  if (!config.serviceConfig.isActive) throw unprocessable('This service is not active');
  const incompatibility = checkCompatibility(input.serviceType, input.vehicleCategory, config, input.details);
  if (incompatibility) throw unprocessable(incompatibility);

  const route = await getRoute({ lat: input.pickup.lat, lng: input.pickup.lng }, { lat: input.destination.lat, lng: input.destination.lng });
  const raw = computeRawCharges(config, route, input.details, { tax: ctx.tax, extras: ctx.extras, commission: ctx.commission });
  const promo = await loadPromo(prisma, input.promoCode, {
    userId,
    serviceType: input.serviceType,
    vehicleCategory: input.vehicleCategory,
    amount: round2(raw.charges - raw.scheduledDiscount),
  });
  const commissionRatePercent = num(ctx.commission.defaultRatePercent ?? 15);
  const breakdown = finalizeBreakdown(raw, promo, commissionRatePercent);

  const validityMinutes = getNumberSetting(ctx.bookingRules, 'quoteValidityMinutes', 30);
  const expiresAt = new Date(Date.now() + validityMinutes * 60_000);
  const quoteRef = generateReference('QT', 4);
  await prisma.pricingQuote.create({
    data: {
      quoteRef,
      customerId: userId ?? null,
      serviceType: input.serviceType,
      vehicleCategory: input.vehicleCategory,
      pricingConfigId: config.id,
      pickupLat: input.pickup.lat,
      pickupLng: input.pickup.lng,
      destinationLat: input.destination.lat,
      destinationLng: input.destination.lng,
      distanceKm: breakdown.distanceKm,
      durationMin: breakdown.durationMin,
      routePolyline: route.polyline ? (route.polyline as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
      input: { ...input, promoCode: input.promoCode?.trim().toUpperCase() || null, promoId: promo?.id ?? null } as Prisma.InputJsonValue,
      breakdown: breakdown as unknown as Prisma.InputJsonValue,
      subtotal: breakdown.subtotal,
      discountAmount: breakdown.discountAmount,
      taxAmount: breakdown.taxAmount,
      total: breakdown.total,
      currency: breakdown.currency,
      expiresAt,
    },
  });

  return {
    quoteRef,
    serviceType: input.serviceType,
    vehicleCategory: input.vehicleCategory,
    expiresAt,
    pickupLat: input.pickup.lat,
    pickupLng: input.pickup.lng,
    destinationLat: input.destination.lat,
    destinationLng: input.destination.lng,
    ...breakdown,
  };
}

export interface QuoteOption {
  vehicleCategory: VehicleCategory;
  name: string;
  description: string;
  icon: string | null;
  maxWeightKg: number;
  maxVolumeM3: number;
  maxPassengers: number;
  quote: PricingBreakdown;
}

export async function quoteOptions(userId: string | undefined, input: QuoteOptionsInput): Promise<{ options: QuoteOption[]; reasons: string[] }> {
  const ctx = await loadPricingContext();
  assertServiceEnabled(input.serviceType, ctx.features);
  await assertServiceArea(input.pickup.lat, input.pickup.lng);
  const route = await getRoute({ lat: input.pickup.lat, lng: input.pickup.lng }, { lat: input.destination.lat, lng: input.destination.lng });

  const configs = await prisma.pricingConfiguration.findMany({
    where: { serviceType: input.serviceType, isActive: true, serviceConfig: { isActive: true }, vehicleConfig: { isActive: true } },
    include: { vehicleConfig: true, serviceConfig: true },
    orderBy: { vehicleConfig: { sortOrder: 'asc' } },
  });
  const commissionRatePercent = num(ctx.commission.defaultRatePercent ?? 15);
  const options: QuoteOption[] = [];
  const reasons: string[] = [];

  for (const config of configs) {
    const problem = checkCompatibility(input.serviceType, config.vehicleCategory, config, input.details);
    if (problem) {
      reasons.push(problem);
      continue;
    }
    const raw = computeRawCharges(config, route, input.details, { tax: ctx.tax, extras: ctx.extras, commission: ctx.commission });
    const promo = await loadPromo(prisma, input.promoCode, {
      userId,
      serviceType: input.serviceType,
      vehicleCategory: config.vehicleCategory,
      amount: round2(raw.charges - raw.scheduledDiscount),
    });
    const breakdown = finalizeBreakdown(raw, promo, commissionRatePercent);
    options.push({
      vehicleCategory: config.vehicleCategory,
      name: config.vehicleConfig.name,
      description: config.vehicleConfig.description,
      icon: config.vehicleConfig.icon,
      maxWeightKg: num(config.vehicleConfig.maxWeightKg),
      maxVolumeM3: num(config.vehicleConfig.maxVolumeM3),
      maxPassengers: config.vehicleConfig.maxPassengers,
      quote: breakdown,
    });
  }
  if (options.length === 0) {
    throw unprocessable('No vehicle can carry this load. Reduce the weight or volume, or choose another service.', reasons);
  }
  return { options, reasons };
}

/** Recomputes a quote's commission with the applicable rate (company vs independent driver). */
export function commissionFor(commissionSettings: CommissionSettings, isCompany: boolean): number {
  return num(isCompany ? commissionSettings.companyRatePercent ?? 15 : commissionSettings.defaultRatePercent ?? 15);
}

export { checkCompatibility, num as toNumber };
