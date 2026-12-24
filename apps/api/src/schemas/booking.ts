import { z } from 'zod';
import { PaymentMethod, ServiceType, VehicleCategory } from '@prisma/client';

export const ADDITIONAL_SERVICE_CODES = [
  'LOADING',
  'UNLOADING',
  'PACKING',
  'FURNITURE_DISMANTLING',
  'FURNITURE_ASSEMBLY',
  'TEMPORARY_STORAGE',
  'PACKAGING_MATERIALS',
  'INSURANCE',
  'RETURN_TRIP',
] as const;

export const latLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const locationSchema = latLngSchema.extend({
  label: z.string().trim().min(1).max(120),
  address: z.string().trim().min(2).max(400),
  contactName: z.string().trim().max(120).optional(),
  contactPhone: z.string().trim().max(20).optional(),
  instructions: z.string().trim().max(500).optional(),
});

export const serviceTypeSchema = z.nativeEnum(ServiceType);
export const vehicleCategorySchema = z.nativeEnum(VehicleCategory);
export const paymentMethodSchema = z.nativeEnum(PaymentMethod);

export const quoteDetailsSchema = z
  .object({
    estimatedWeightKg: z.number().min(0).max(60000).optional(),
    itemCount: z.number().int().min(0).max(2000).optional(),
    isFragile: z.boolean().optional(),
    floors: z.number().int().min(0).max(100).optional(),
    hasElevator: z.boolean().optional(),
    rooms: z.number().int().min(0).max(100).optional(),
    furnitureCount: z.number().int().min(0).max(1000).optional(),
    loadingRequired: z.boolean().optional(),
    unloadingRequired: z.boolean().optional(),
    packingRequired: z.boolean().optional(),
    dismantlingRequired: z.boolean().optional(),
    assemblyRequired: z.boolean().optional(),
    storageRequired: z.boolean().optional(),
    additionalServices: z.array(z.enum(ADDITIONAL_SERVICE_CODES)).max(12).optional(),
    passengerCount: z.number().int().min(1).max(6).optional(),
    waitingMinutes: z.number().int().min(0).max(1440).optional(),
    declaredValue: z.number().min(0).max(100_000_000).optional(),
    returnTrip: z.boolean().optional(),
    isScheduled: z.boolean().optional(),
    durationHours: z.number().min(0).max(48).optional(),
    durationDays: z.number().min(0).max(30).optional(),
    cargoLengthCm: z.number().int().min(0).max(2000).optional(),
    cargoWidthCm: z.number().int().min(0).max(2000).optional(),
    cargoHeightCm: z.number().int().min(0).max(2000).optional(),
    propertyType: z.string().trim().max(60).optional(),
    cargoName: z.string().trim().max(160).optional(),
    cargoCategoryCode: z.string().trim().max(60).optional(),
    specialHandling: z.string().trim().max(500).optional(),
    tripPurpose: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strip();

export const quoteInputSchema = z.object({
  serviceType: serviceTypeSchema,
  vehicleCategory: vehicleCategorySchema,
  pickup: latLngSchema,
  destination: latLngSchema,
  details: quoteDetailsSchema.default({}),
  // Nullable because persisted quote snapshots store `promoCode: null` when no promotion was used
  // and the snapshot is re-validated when a booking is created from it.
  promoCode: z.string().trim().max(32).nullable().optional(),
});

export const quoteOptionsInputSchema = quoteInputSchema.omit({ vehicleCategory: true });

export const bookingItemSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional(),
  quantity: z.number().int().min(1).max(999).default(1),
  weightKg: z.number().min(0).max(60000).optional(),
  lengthCm: z.number().int().min(0).max(2000).optional(),
  widthCm: z.number().int().min(0).max(2000).optional(),
  heightCm: z.number().int().min(0).max(2000).optional(),
  isFragile: z.boolean().optional(),
});

export const createBookingSchema = z.object({
  quoteRef: z.string().trim().min(3).max(64),
  pickup: locationSchema,
  destination: locationSchema,
  items: z.array(bookingItemSchema).max(100).optional(),
  photoFileIds: z.array(z.string()).max(20).optional(),
  isScheduled: z.boolean().default(false),
  scheduledAt: z.string().datetime().optional(),
  paymentMethod: paymentMethodSchema,
  mpesaPhone: z.string().trim().max(20).optional(),
  notes: z.string().trim().max(1000).optional(),
  pickupContactName: z.string().trim().max(120).optional(),
  pickupContactPhone: z.string().trim().max(20).optional(),
  destinationContactName: z.string().trim().max(120).optional(),
  destinationContactPhone: z.string().trim().max(20).optional(),
});

export const cancelBookingSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export const driverStatusSchema = z.object({
  action: z.enum(['NAVIGATE', 'ARRIVE', 'START_LOADING', 'START_TRIP', 'ARRIVE_DESTINATION', 'START_UNLOADING', 'COMPLETE']),
  note: z.string().trim().max(500).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  otp: z.string().trim().max(8).optional(),
  pickupPhotoFileIds: z.array(z.string()).max(10).optional(),
  deliveryPhotoFileIds: z.array(z.string()).max(10).optional(),
  signatureFileId: z.string().optional(),
});

export const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
  tags: z.array(z.string().trim().max(40)).max(10).optional(),
});

export const disputeSchema = z.object({
  category: z.enum(['DAMAGE', 'MISSING_ITEM', 'LATE_DELIVERY', 'PAYMENT', 'DRIVER_CONDUCT', 'OTHER']),
  description: z.string().trim().min(10).max(3000),
  evidenceFileIds: z.array(z.string()).max(10).optional(),
});
