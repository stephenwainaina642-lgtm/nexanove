import { NextFunction, Request, Response } from 'express';
import { DriverApprovalStatus, Role, UserStatus } from '@prisma/client';
import { verifyAccessToken } from '../lib/jwt';
import { prisma } from '../lib/prisma';
import { forbidden, unauthorized } from '../lib/errors';

export interface AuthUser {
  id: string;
  role: Role;
  status: UserStatus;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  driverProfile: { id: string; approvalStatus: DriverApprovalStatus; companyId: string | null; licenseExpiry: Date } | null;
  companyMemberships: { companyId: string; role: Role; permissions: string[]; status: string }[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function loadAuthUser(userId: string): Promise<AuthUser | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      status: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      deletedAt: true,
      driverProfile: { select: { id: true, approvalStatus: true, companyId: true, licenseExpiry: true } },
      companyEmployees: { where: { status: 'ACTIVE' }, select: { companyId: true, role: true, permissions: true, status: true } },
    },
  });
  if (!user || user.deletedAt) return null;
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone,
    driverProfile: user.driverProfile,
    companyMemberships: user.companyEmployees,
  };
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) throw unauthorized('Missing bearer token');
    const token = header.slice(7).trim();
    const payload = verifyAccessToken(token);
    const user = await loadAuthUser(payload.sub);
    if (!user) throw unauthorized('Account no longer exists');
    if (user.status === UserStatus.SUSPENDED) throw forbidden('Your account has been suspended. Contact support.');
    if (user.status !== UserStatus.ACTIVE) throw forbidden('Your account is not active. Verify your account first.');
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRoles(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden('Your role cannot access this resource'));
    next();
  };
}

export const requireAdmin = requireRoles(Role.ADMIN, Role.SUPER_ADMIN);

export function requireDriver(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(unauthorized());
  if (!req.user.driverProfile) return next(forbidden('Driver profile required'));
  if (req.user.driverProfile.approvalStatus !== DriverApprovalStatus.APPROVED) {
    return next(forbidden('Your driver account is not approved yet'));
  }
  next();
}

/** Optional auth for public endpoints that behave differently when signed in. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      const payload = verifyAccessToken(header.slice(7).trim());
      req.user = (await loadAuthUser(payload.sub)) ?? undefined;
    }
    next();
  } catch {
    next();
  }
}
