import { ServiceType, VehicleCategory } from '@prisma/client';

export const SERVICE_CATALOG: { code: ServiceType; name: string; description: string; icon: string; sortOrder: number }[] = [
  { code: 'CARGO', name: 'Cargo Transport', description: 'Parcels, furniture, stock, construction materials and commercial freight.', icon: 'package', sortOrder: 1 },
  { code: 'HOUSE_RELOCATION', name: 'House Relocation', description: 'Complete household moves with optional packing, loading and assembly.', icon: 'home', sortOrder: 2 },
  { code: 'OFFICE_RELOCATION', name: 'Office Relocation', description: 'Office furniture, IT equipment, documents and machinery moves.', icon: 'building', sortOrder: 3 },
  { code: 'PASSENGER', name: 'Passenger Transport', description: 'Individual rides, group transfers, airport and corporate travel.', icon: 'users', sortOrder: 4 },
];

export const VEHICLE_CATALOG: {
  code: VehicleCategory;
  name: string;
  description: string;
  maxWeightKg: number;
  maxVolumeM3: number;
  maxPassengers: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  sortOrder: number;
  icon: string;
}[] = [
  { code: 'MOTORCYCLE', name: 'Motorcycle', description: 'Fast small parcels and documents up to 40 kg.', maxWeightKg: 40, maxVolumeM3: 0.15, maxPassengers: 0, lengthCm: 50, widthCm: 40, heightCm: 40, sortOrder: 1, icon: 'bike' },
  { code: 'TUK_TUK', name: 'Tuk-tuk', description: 'Compact three-wheeler for light cargo and short trips.', maxWeightKg: 250, maxVolumeM3: 1.2, maxPassengers: 0, lengthCm: 120, widthCm: 90, heightCm: 100, sortOrder: 2, icon: 'truck' },
  { code: 'PICKUP', name: 'Pickup', description: 'Open-bed pickup for tools, stock and small furniture.', maxWeightKg: 800, maxVolumeM3: 2.5, maxPassengers: 0, lengthCm: 180, widthCm: 140, heightCm: 60, sortOrder: 3, icon: 'truck' },
  { code: 'SMALL_VAN', name: 'Small Van', description: 'Enclosed van for parcel runs and small deliveries.', maxWeightKg: 700, maxVolumeM3: 3.5, maxPassengers: 0, lengthCm: 180, widthCm: 120, heightCm: 120, sortOrder: 4, icon: 'truck' },
  { code: 'PANEL_VAN', name: 'Panel Van', description: 'Enclosed panel van for furniture and appliances.', maxWeightKg: 1200, maxVolumeM3: 8, maxPassengers: 0, lengthCm: 280, widthCm: 150, heightCm: 160, sortOrder: 5, icon: 'truck' },
  { code: 'CANTER', name: 'Canter', description: 'Light commercial truck for house and office moves.', maxWeightKg: 3500, maxVolumeM3: 18, maxPassengers: 0, lengthCm: 420, widthCm: 200, heightCm: 200, sortOrder: 6, icon: 'truck' },
  { code: 'LIGHT_TRUCK', name: 'Light Truck', description: 'Versatile truck for commercial cargo up to 5 tonnes.', maxWeightKg: 5000, maxVolumeM3: 24, maxPassengers: 0, lengthCm: 480, widthCm: 220, heightCm: 220, sortOrder: 7, icon: 'truck' },
  { code: 'MEDIUM_TRUCK', name: 'Medium Truck', description: 'Mid-size truck for wholesale and construction loads.', maxWeightKg: 10000, maxVolumeM3: 40, maxPassengers: 0, lengthCm: 650, widthCm: 240, heightCm: 250, sortOrder: 8, icon: 'truck' },
  { code: 'HEAVY_TRUCK', name: 'Heavy Truck', description: 'Heavy-duty haulage for industrial and bulk cargo.', maxWeightKg: 28000, maxVolumeM3: 70, maxPassengers: 0, lengthCm: 900, widthCm: 250, heightCm: 300, sortOrder: 9, icon: 'truck' },
  { code: 'FLATBED_TRUCK', name: 'Flatbed Truck', description: 'Open flatbed for machinery, steel and oversized loads.', maxWeightKg: 15000, maxVolumeM3: 50, maxPassengers: 0, lengthCm: 800, widthCm: 250, heightCm: 150, sortOrder: 10, icon: 'truck' },
  { code: 'REFRIGERATED_TRUCK', name: 'Refrigerated Truck', description: 'Temperature-controlled transport for perishable goods.', maxWeightKg: 5000, maxVolumeM3: 22, maxPassengers: 0, lengthCm: 450, widthCm: 210, heightCm: 210, sortOrder: 11, icon: 'snowflake' },
  { code: 'MOVING_VEHICLE', name: 'Specialized Moving Vehicle', description: 'Moving truck with tail-lift and securing equipment.', maxWeightKg: 4500, maxVolumeM3: 30, maxPassengers: 0, lengthCm: 520, widthCm: 220, heightCm: 240, sortOrder: 12, icon: 'truck' },
  { code: 'PASSENGER_VEHICLE', name: 'Passenger Vehicle', description: 'Vetted passenger car or van for personal and corporate travel.', maxWeightKg: 0, maxVolumeM3: 0, maxPassengers: 6, lengthCm: 0, widthCm: 0, heightCm: 0, sortOrder: 13, icon: 'car' },
];

export const ADDITIONAL_SERVICES: { code: string; name: string; description: string; services: ServiceType[] }[] = [
  { code: 'LOADING', name: 'Loading', description: 'Professional crew loads items onto the vehicle at pickup.', services: ['CARGO', 'HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
  { code: 'UNLOADING', name: 'Unloading', description: 'Professional crew unloads items at destination.', services: ['CARGO', 'HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
  { code: 'PACKING', name: 'Packing', description: 'Careful packing of household or office items before transit.', services: ['HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
  { code: 'FURNITURE_DISMANTLING', name: 'Furniture Dismantling', description: 'Dismantle beds, wardrobes and large furniture before moving.', services: ['HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
  { code: 'FURNITURE_ASSEMBLY', name: 'Furniture Assembly', description: 'Reassemble furniture at the destination.', services: ['HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
  { code: 'TEMPORARY_STORAGE', name: 'Temporary Storage', description: 'Secure short-term storage for items in transit.', services: ['HOUSE_RELOCATION', 'OFFICE_RELOCATION', 'CARGO'] },
  { code: 'PACKAGING_MATERIALS', name: 'Packaging Materials', description: 'Boxes, tape, bubble wrap and protective covers.', services: ['HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
  { code: 'INSURANCE', name: 'Transit Insurance', description: 'Optional declared-value insurance for your goods.', services: ['CARGO', 'HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
  { code: 'RETURN_TRIP', name: 'Return Trip', description: 'Reserve the vehicle for a return journey.', services: ['CARGO', 'HOUSE_RELOCATION', 'OFFICE_RELOCATION'] },
];

export const CARGO_CATEGORIES = [
  { code: 'HOUSEHOLD_GOODS', name: 'Household goods', isFragile: false },
  { code: 'FURNITURE', name: 'Furniture', isFragile: false },
  { code: 'ELECTRONICS', name: 'Electronics', isFragile: true },
  { code: 'CONSTRUCTION_MATERIALS', name: 'Construction materials', isFragile: false },
  { code: 'WHOLESALE_GOODS', name: 'Wholesale goods', isFragile: false },
  { code: 'RETAIL_STOCK', name: 'Retail stock', isFragile: false },
  { code: 'AGRICULTURAL_PRODUCTS', name: 'Agricultural products', isFragile: false },
  { code: 'INDUSTRIAL_EQUIPMENT', name: 'Industrial equipment', isFragile: false },
  { code: 'GENERAL_COMMERCIAL_CARGO', name: 'General commercial cargo', isFragile: false },
  { code: 'PARCELS_AND_BULK', name: 'Parcels and bulk deliveries', isFragile: false },
];

export const ACTIVE_BOOKING_STATUSES = [
  'DRIVER_ASSIGNED',
  'DRIVER_ARRIVING',
  'AT_PICKUP',
  'LOADING',
  'IN_TRANSIT',
  'AT_DESTINATION',
  'UNLOADING',
] as const;

export const PRE_ASSIGNMENT_STATUSES = ['DRAFT', 'PENDING_CONFIRMATION', 'SEARCHING_FOR_DRIVER'] as const;

export const NAIROBI_REGION = { code: 'NAIROBI', name: 'Nairobi Metro', county: 'Nairobi', centerLat: -1.286389, centerLng: 36.817223, radiusKm: 65 };
