import { Prisma } from '@prisma/client';
import env from '../config/env';
import { prisma } from './prisma';

export const DEFAULT_SETTINGS: Record<string, Record<string, unknown>> = {
  platform: {
    name: 'NexaMove',
    legalName: 'Nexalink Technologies Ltd',
    tagline: 'Move anything. Anywhere.',
    country: 'Kenya',
    currency: 'KES',
    supportPhone: '+254700000000',
    supportEmail: 'support@nexamove.co.ke',
    whatsapp: '',
  },
  commission: {
    defaultRatePercent: 15,
    companyRatePercent: 12,
  },
  tax: {
    enabled: true,
    ratePercent: 16,
    label: 'VAT',
  },
  booking_rules: {
    quoteValidityMinutes: 30,
    maxScheduledDaysAhead: 30,
    minScheduleLeadMinutes: 30,
    allowImmediateBooking: true,
    offerTimeoutSeconds: env.OFFER_TIMEOUT_SECONDS,
    dispatchRetrySeconds: env.DISPATCH_RETRY_SECONDS,
    driverInactivityMinutes: env.DRIVER_INACTIVITY_MINUTES,
    scheduledLeadMinutes: env.SCHEDULED_DISPATCH_LEAD_MINUTES,
    locationMinIntervalMs: env.LOCATION_MIN_INTERVAL_MS,
    maxActiveBookingsPerCustomer: 5,
    maxDispatchAttempts: 200,
    driverLocationFreshMinutes: 10,
  },
  cancellation: {
    freeBeforeDriverAssigned: true,
    freeBeforeDriverArrives: true,
    feePercentAfterArrival: 10,
    feePercentInTransit: 25,
  },
  notification: {
    smsEnabled: false,
    emailEnabled: false,
    pushEnabled: false,
    whatsappEnabled: false,
  },
  pricing_extras: {
    packagingMaterialsFee: 1500,
    freeWaitingMinutes: 15,
    currency: 'KES',
  },
  payment: {
    cashEnabled: true,
    mpesaEnabled: true,
    cardEnabled: false,
    businessAccountEnabled: false,
  },
  features: {
    passengerEnabled: true,
    cargoEnabled: true,
    houseRelocationEnabled: true,
    officeRelocationEnabled: true,
  },
  passenger: {
    requireDriverApproval: true,
    requireInsurance: true,
    requireInspection: true,
    minimumDriverRating: 4.5,
    minimumVehicleYear: 2010,
  },
};

type PlainObject = Record<string, unknown>;
const isPlainObject = (v: unknown): v is PlainObject => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export async function getSetting<T = Record<string, unknown>>(key: string): Promise<T> {
  const fallback = (DEFAULT_SETTINGS[key] ?? {}) as PlainObject;
  const row = await prisma.systemSetting.findUnique({ where: { key } });
  if (!row) return fallback as T;
  if (isPlainObject(row.value) && isPlainObject(fallback) && Object.keys(fallback).length > 0) {
    return { ...fallback, ...row.value } as T;
  }
  return row.value as T;
}

export async function getAllSettings(): Promise<Record<string, unknown>> {
  const rows = await prisma.systemSetting.findMany();
  const result: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(DEFAULT_SETTINGS), ...rows.map((r) => r.key)]);
  for (const key of keys) {
    const fallback = DEFAULT_SETTINGS[key] ?? {};
    const row = rows.find((r) => r.key === key);
    result[key] = row && isPlainObject(row.value) && isPlainObject(fallback) ? { ...fallback, ...row.value } : row ? row.value : fallback;
  }
  return result;
}

export async function setSetting(
  key: string,
  value: unknown,
  meta?: { description?: string; category?: string; updatedById?: string },
): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { key },
    create: {
      key,
      value: value as Prisma.InputJsonValue,
      description: meta?.description,
      category: meta?.category ?? 'general',
      updatedById: meta?.updatedById,
    },
    update: { value: value as Prisma.InputJsonValue, updatedById: meta?.updatedById },
  });
}

export const getNumberSetting = (obj: Record<string, unknown>, key: string, fallback: number): number => {
  const v = Number(obj[key]);
  return Number.isFinite(v) ? v : fallback;
};
