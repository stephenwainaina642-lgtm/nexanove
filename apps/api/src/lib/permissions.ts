import { Role } from '@prisma/client';
import { forbidden } from './errors';

export const COMPANY_PERMISSIONS = [
  'company.view',
  'company.manage',
  'fleet.view',
  'fleet.manage',
  'drivers.view',
  'drivers.manage',
  'bookings.view',
  'bookings.assign',
  'fleet.track',
  'earnings.view',
  'reports.view',
  'staff.manage',
  'support.manage',
] as const;

export type CompanyPermission = (typeof COMPANY_PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<string, CompanyPermission[]> = {
  COMPANY_OWNER: [...COMPANY_PERMISSIONS],
  FLEET_MANAGER: ['company.view', 'fleet.view', 'fleet.manage', 'drivers.view', 'drivers.manage', 'bookings.view', 'fleet.track', 'support.manage'],
  DISPATCHER: ['company.view', 'fleet.view', 'drivers.view', 'bookings.view', 'bookings.assign', 'fleet.track', 'support.manage'],
  ACCOUNTANT: ['company.view', 'bookings.view', 'earnings.view', 'reports.view'],
  DRIVER: [],
};

export const COMPANY_ROLES: Role[] = [Role.COMPANY_OWNER, Role.FLEET_MANAGER, Role.DISPATCHER, Role.ACCOUNTANT];

export const hasCompanyPermission = (
  membership: { role: Role | string; permissions?: string[] | null },
  permission: CompanyPermission,
): boolean => {
  const rolePerms = ROLE_PERMISSIONS[String(membership.role)] || [];
  const explicit = membership.permissions || [];
  return rolePerms.includes(permission) || explicit.includes(permission);
};

export const assertCompanyPermission = (
  membership: { role: Role | string; permissions?: string[] | null } | undefined,
  permission: CompanyPermission,
): void => {
  if (!membership || !hasCompanyPermission(membership, permission)) {
    throw forbidden(`Missing company permission: ${permission}`);
  }
};
