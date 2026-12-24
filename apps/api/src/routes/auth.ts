import crypto from 'crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Prisma, Role, UserStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import env from '../config/env';
import { AppError, badRequest, conflict, forbidden, notFound, tooMany, unauthorized, unprocessable, serviceUnavailable } from '../lib/errors';
import { hashPassword, verifyPassword } from '../lib/password';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../lib/jwt';
import { addDays, generateNumericCode, hmac, isValidKenyanPhone, normalizePhone, sha256 } from '../lib/utils';
import { sendSms } from '../services/sms';
import { sendEmail } from '../services/email';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { audit } from '../lib/audit';
import { getSetting } from '../lib/settings';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: env.isTest ? 10000 : 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many authentication attempts. Please try again later.' } },
});

const otpLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: env.isTest ? 10000 : 12,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many verification code requests. Please try again later.' } },
});

const phoneSchema = z
  .string()
  .trim()
  .transform(normalizePhone)
  .refine(isValidKenyanPhone, 'Enter a valid Kenyan phone number, e.g. 0712 345 678');

const registerSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  phone: phoneSchema,
  email: z.string().trim().toLowerCase().email().max(160).optional().or(z.literal('')).transform((v) => v || undefined),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
  role: z.enum(['CUSTOMER', 'DRIVER']).default('CUSTOMER'),
});

const verifyOtpSchema = z.object({ phone: phoneSchema, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), purpose: z.enum(['PHONE_VERIFICATION']).default('PHONE_VERIFICATION') });
const resendOtpSchema = z.object({ phone: phoneSchema, purpose: z.enum(['PHONE_VERIFICATION']).default('PHONE_VERIFICATION') });
const loginSchema = z.object({ identifier: z.string().trim().min(3).max(160), password: z.string().min(1).max(128) });
const refreshSchema = z.object({ refreshToken: z.string().min(10) });
const forgotSchema = z.object({ identifier: z.string().trim().min(3).max(160) });
const resetSchema = z.object({
  identifier: z.string().trim().min(3).max(160),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  newPassword: z.string().min(8).max(128).regex(/[A-Za-z]/).regex(/[0-9]/),
});
const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(128).regex(/[A-Za-z]/).regex(/[0-9]/) });
const updateMeSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().toLowerCase().email().max(160).nullable().optional(),
  emergencyContactName: z.string().trim().max(120).nullable().optional(),
  emergencyContactPhone: z.string().trim().max(20).nullable().optional(),
});

const otpHash = (identifier: string, code: string): string => hmac(`${identifier}:${code}`, env.JWT_ACCESS_SECRET);
const looksLikeEmail = (s: string): boolean => s.includes('@');

export function publicUser(user: {
  id: string;
  role: Role;
  status: UserStatus;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  createdAt?: Date;
  customerProfile?: unknown;
  driverProfile?: unknown;
}) {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone,
    avatarUrl: user.avatarUrl,
    createdAt: user.createdAt,
    customerProfile: user.customerProfile,
    driverProfile: user.driverProfile,
  };
}

async function issueTokens(user: { id: string; role: Role }, meta: { ip?: string; userAgent?: string }) {
  const jti = crypto.randomUUID();
  const refreshToken = signRefreshToken(user, jti);
  const accessToken = signAccessToken(user);
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: addDays(new Date(), env.JWT_REFRESH_TTL_DAYS),
      ip: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 250) ?? null,
    },
  });
  return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: env.JWT_ACCESS_TTL_SECONDS };
}

async function createOtp(identifier: string, purpose: string, userId?: string): Promise<{ code: string; expiresAt: Date }> {
  // Invalidate earlier unconsumed codes for the same identifier + purpose.
  await prisma.otpCode.updateMany({ where: { identifier, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
  const code = generateNumericCode(6);
  const expiresAt = new Date(Date.now() + env.OTP_TTL_MINUTES * 60_000);
  await prisma.otpCode.create({ data: { identifier, purpose, userId: userId ?? null, codeHash: otpHash(identifier, code), expiresAt } });
  return { code, expiresAt };
}

async function verifyOtpCode(identifier: string, purpose: string, code: string): Promise<{ userId: string | null }> {
  const otp = await prisma.otpCode.findFirst({
    where: { identifier, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp) throw unprocessable('Verification code is invalid or has expired. Request a new code.');
  if (otp.attempts >= 5) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
    throw tooMany('Too many incorrect attempts for this code. Request a new code.');
  }
  const expected = Buffer.from(otp.codeHash);
  const actual = Buffer.from(otpHash(identifier, code));
  const ok = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!ok) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    throw unprocessable('Verification code is incorrect');
  }
  await prisma.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
  return { userId: otp.userId };
}

async function findUserByIdentifier(identifier: string) {
  const trimmed = identifier.trim();
  if (looksLikeEmail(trimmed)) return prisma.user.findUnique({ where: { email: trimmed.toLowerCase() } });
  const phone = normalizePhone(trimmed);
  return prisma.user.findUnique({ where: { phone } });
}

router.post('/register', authLimiter, validate({ body: registerSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof registerSchema>;
  const existing = await prisma.user.findFirst({ where: { OR: [{ phone: input.phone }, ...(input.email ? [{ email: input.email }] : [])] } });
  if (existing) {
    if (existing.phone === input.phone) throw conflict('An account with this phone number already exists');
    throw conflict('An account with this email already exists');
  }
  const passwordHash = await hashPassword(input.password);
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
        email: input.email ?? null,
        passwordHash,
        role: input.role as Role,
        status: UserStatus.PENDING_VERIFICATION,
        ...(input.role === 'CUSTOMER' ? { customerProfile: { create: {} } } : {}),
      },
    });
    return created;
  });
  const otp = await createOtp(input.phone, 'PHONE_VERIFICATION', user.id);
  await sendSms(input.phone, `Your NexaMove verification code is ${otp.code}. It expires in ${env.OTP_TTL_MINUTES} minutes.`);
  await audit({ actorId: user.id, actorRole: user.role, action: 'AUTH_REGISTER', entityType: 'User', entityId: user.id, req });
  res.status(201).json({
    data: {
      userId: user.id,
      phone: user.phone,
      message: 'Account created. Enter the verification code sent by SMS to activate your account.',
      ...(env.OTP_EXPOSE_IN_DEV && !env.isProduction ? { devOtp: otp.code } : {}),
    },
  });
});

router.post('/verify-otp', otpLimiter, validate({ body: verifyOtpSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof verifyOtpSchema>;
  const user = await prisma.user.findUnique({ where: { phone: input.phone } });
  if (!user) throw notFound('Account not found for this phone number');
  if (user.status === UserStatus.SUSPENDED) throw forbidden('Your account has been suspended. Contact support.');
  if (user.phoneVerifiedAt && user.status === UserStatus.ACTIVE) {
    throw conflict('This phone number is already verified. Please sign in.');
  }
  await verifyOtpCode(input.phone, 'PHONE_VERIFICATION', input.code);
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({ where: { id: user.id }, data: { phoneVerifiedAt: new Date(), status: UserStatus.ACTIVE } });
    if (u.role === Role.CUSTOMER) {
      await tx.customerProfile.upsert({ where: { userId: u.id }, create: { userId: u.id }, update: {} });
    }
    return u;
  });
  const tokens = await issueTokens(updated, { ip: req.ip, userAgent: req.headers['user-agent'] });
  await audit({ actorId: updated.id, actorRole: updated.role, action: 'AUTH_VERIFY_PHONE', entityType: 'User', entityId: updated.id, req });
  res.json({ data: { user: publicUser(updated), tokens } });
});

router.post('/resend-otp', otpLimiter, validate({ body: resendOtpSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof resendOtpSchema>;
  const user = await prisma.user.findUnique({ where: { phone: input.phone } });
  if (!user) throw notFound('Account not found for this phone number');
  if (user.status === UserStatus.ACTIVE && user.phoneVerifiedAt) throw conflict('This phone number is already verified');
  if (user.status === UserStatus.SUSPENDED) throw forbidden('Your account has been suspended');
  const otp = await createOtp(input.phone, 'PHONE_VERIFICATION', user.id);
  const sms = await sendSms(input.phone, `Your NexaMove verification code is ${otp.code}. It expires in ${env.OTP_TTL_MINUTES} minutes.`);
  res.json({
    data: {
      message: 'A new verification code has been sent.',
      smsDelivered: sms.delivered,
      ...(env.OTP_EXPOSE_IN_DEV && !env.isProduction ? { devOtp: otp.code } : {}),
    },
  });
});

router.post('/login', authLimiter, validate({ body: loginSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof loginSchema>;
  const user = await findUserByIdentifier(input.identifier);
  // Constant-ish time behaviour: hash a dummy password when the user is missing.
  const hash = user?.passwordHash ?? '$2a$12$C6UzMDM.H6dfI/f/IKcEeO7Z1n5yqD9cVn0fP5pXQ6Qh1Q9h1Q9h1';
  const ok = await verifyPassword(input.password, hash);
  if (!user || !ok) throw unauthorized('Invalid ' + (looksLikeEmail(input.identifier) ? 'email' : 'phone number') + ' or password');
  if (user.status === UserStatus.SUSPENDED) throw forbidden('Your account has been suspended. Contact support.');
  if (user.status === UserStatus.DELETED) throw unauthorized('Invalid credentials');
  if (user.status === UserStatus.PENDING_VERIFICATION) {
    throw new AppError(403, 'PHONE_NOT_VERIFIED', 'Your phone number is not verified yet. Enter the verification code or request a new one.');
  }
  const tokens = await issueTokens(user, { ip: req.ip, userAgent: req.headers['user-agent'] });
  await audit({ actorId: user.id, actorRole: user.role, action: 'AUTH_LOGIN', entityType: 'User', entityId: user.id, req });
  res.json({ data: { user: publicUser(user), tokens } });
});

router.post('/refresh', authLimiter, validate({ body: refreshSchema }), async (req, res) => {
  const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
  const payload = verifyRefreshToken(refreshToken);
  const hash = sha256(refreshToken);
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hash }, include: { user: true } });
  if (!stored || stored.userId !== payload.sub) throw unauthorized('Invalid refresh token');
  if (stored.revokedAt) {
    // Reuse of a rotated token: revoke the whole session family.
    await prisma.refreshToken.updateMany({ where: { userId: stored.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    throw unauthorized('Refresh token reuse detected. Please sign in again.');
  }
  if (stored.expiresAt.getTime() <= Date.now()) throw unauthorized('Refresh token has expired. Please sign in again.');
  const user = stored.user;
  if (user.status !== UserStatus.ACTIVE) throw forbidden('Account is not active');
  const newJti = crypto.randomUUID();
  const newRefresh = signRefreshToken(user, newJti);
  const newAccess = signAccessToken(user);
  await prisma.$transaction(async (tx) => {
    const created = await tx.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256(newRefresh),
        expiresAt: addDays(new Date(), env.JWT_REFRESH_TTL_DAYS),
        ip: req.ip ?? null,
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 250) || null,
      },
    });
    const rotated = await tx.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null }, data: { revokedAt: new Date(), replacedById: created.id } });
    if (rotated.count !== 1) throw unauthorized('Refresh token was already rotated');
  });
  res.json({ data: { tokens: { accessToken: newAccess, refreshToken: newRefresh, tokenType: 'Bearer', expiresIn: env.JWT_ACCESS_TTL_SECONDS } } });
});

router.post('/logout', validate({ body: refreshSchema }), async (req, res) => {
  const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
  await prisma.refreshToken.updateMany({ where: { tokenHash: sha256(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
  res.json({ data: { success: true } });
});

router.post('/forgot-password', otpLimiter, validate({ body: forgotSchema }), async (req, res) => {
  const { identifier } = req.body as z.infer<typeof forgotSchema>;
  const user = await findUserByIdentifier(identifier);
  // Always return a generic success response to avoid account enumeration.
  const generic = { message: 'If an account matches those details, a reset code has been sent.' };
  if (!user || user.status === UserStatus.SUSPENDED) {
    res.json({ data: generic });
    return;
  }
  const isEmail = looksLikeEmail(identifier);
  const otpIdentifier = isEmail ? (user.email as string) : (user.phone as string);
  const otp = await createOtp(otpIdentifier, 'PASSWORD_RESET', user.id);
  if (isEmail && user.email) {
    await sendEmail(user.email, 'Your NexaMove password reset code', `<p>Your NexaMove password reset code is <strong style="font-size:20px;letter-spacing:3px">${otp.code}</strong>. It expires in ${env.OTP_TTL_MINUTES} minutes. If you did not request this, ignore this email.</p>`);
  } else if (user.phone) {
    await sendSms(user.phone, `Your NexaMove password reset code is ${otp.code}. It expires in ${env.OTP_TTL_MINUTES} minutes.`);
  }
  res.json({ data: { ...generic, ...(env.OTP_EXPOSE_IN_DEV && !env.isProduction ? { devOtp: otp.code } : {}) } });
});

router.post('/reset-password', otpLimiter, validate({ body: resetSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof resetSchema>;
  const user = await findUserByIdentifier(input.identifier);
  if (!user) throw unprocessable('Reset code is invalid or has expired');
  if (user.status === UserStatus.SUSPENDED) throw forbidden('Your account has been suspended');
  const otpIdentifier = looksLikeEmail(input.identifier) ? (user.email as string) : (user.phone as string);
  if (!otpIdentifier) throw unprocessable('Reset code is invalid or has expired');
  await verifyOtpCode(otpIdentifier, 'PASSWORD_RESET', input.code);
  const passwordHash = await hashPassword(input.newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit({ actorId: user.id, actorRole: user.role, action: 'AUTH_RESET_PASSWORD', entityType: 'User', entityId: user.id, req });
  res.json({ data: { message: 'Password reset successfully. You can now sign in with your new password.' } });
});

router.post('/google', authLimiter, validate({ body: z.object({ idToken: z.string().min(20) }) }), async (req, res) => {
  if (!env.GOOGLE_CLIENT_ID) throw serviceUnavailable('Google Sign-In is not configured');
  const { idToken } = req.body as { idToken: string };
  const tokenRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!tokenRes || !tokenRes.ok) throw unauthorized('Google token could not be verified');
  const info = (await tokenRes.json()) as { aud?: string; email?: string; email_verified?: string | boolean; given_name?: string; family_name?: string; sub?: string; picture?: string };
  if (info.aud !== env.GOOGLE_CLIENT_ID || !info.email || !info.sub || String(info.email_verified) !== 'true') {
    throw unauthorized('Google token is not valid for this application');
  }
  const email = info.email.toLowerCase();
  let user = await prisma.user.findFirst({ where: { OR: [{ googleId: info.sub }, { email }] } });
  if (!user) {
    const passwordHash = await hashPassword(crypto.randomBytes(32).toString('hex'));
    user = await prisma.user.create({
      data: {
        email,
        emailVerifiedAt: new Date(),
        googleId: info.sub,
        passwordHash,
        role: Role.CUSTOMER,
        status: UserStatus.ACTIVE,
        firstName: info.given_name || 'Google',
        lastName: info.family_name || 'User',
        avatarUrl: info.picture ?? null,
        customerProfile: { create: {} },
      },
    });
  } else if (user.status === UserStatus.SUSPENDED || user.status === UserStatus.DELETED) {
    throw forbidden('This account cannot sign in');
  } else if (!user.googleId) {
    user = await prisma.user.update({ where: { id: user.id }, data: { googleId: info.sub, emailVerifiedAt: user.emailVerifiedAt ?? new Date(), status: user.status === UserStatus.PENDING_VERIFICATION ? UserStatus.ACTIVE : user.status } });
  }
  const tokens = await issueTokens(user, { ip: req.ip, userAgent: req.headers['user-agent'] });
  res.json({ data: { user: publicUser(user), tokens } });
});

router.get('/me', authenticate, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: req.user!.id },
    include: {
      customerProfile: true,
      driverProfile: { include: { availability: true, company: { select: { id: true, name: true, status: true } } } },
      companyEmployees: { include: { company: { select: { id: true, name: true, slug: true, status: true } } } },
    },
  });
  const platform = await getSetting<Record<string, unknown>>('platform');
  const { passwordHash: _passwordHash, ...safe } = user;
  res.json({ data: { user: safe, platform } });
});

router.patch('/me', authenticate, validate({ body: updateMeSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof updateMeSchema>;
  if (input.email) {
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing && existing.id !== req.user!.id) throw conflict('That email address is already in use');
  }
  const data: Prisma.UserUpdateInput = {};
  if (input.firstName !== undefined) data.firstName = input.firstName;
  if (input.lastName !== undefined) data.lastName = input.lastName;
  if (input.email !== undefined) {
    data.email = input.email;
    if (input.email !== req.user!.email) data.emailVerifiedAt = null;
  }
  if (input.emergencyContactName !== undefined) data.emergencyContactName = input.emergencyContactName;
  if (input.emergencyContactPhone !== undefined) data.emergencyContactPhone = input.emergencyContactPhone;
  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data,
    include: { customerProfile: true, driverProfile: { select: { id: true, approvalStatus: true } } },
  });
  const { passwordHash: _passwordHash, ...safe } = updated;
  res.json({ data: { user: safe } });
});

router.post('/change-password', authenticate, validate({ body: changePasswordSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof changePasswordSchema>;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) throw badRequest('Current password is incorrect');
  const passwordHash = await hashPassword(input.newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit({ action: 'AUTH_CHANGE_PASSWORD', entityType: 'User', entityId: user.id, req });
  res.json({ data: { success: true, message: 'Password changed. Please sign in again.' } });
});

export default router;
