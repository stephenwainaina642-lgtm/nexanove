import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, createAdmin, createUser, prisma, resetDatabase, seedBasics, startTestServer, stopTestServer } from './helpers';
import { Role, UserStatus } from '@prisma/client';

describe('Authentication & access control', () => {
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

  it('registers a customer, requires phone verification, then issues tokens', async () => {
    const reg = await api('POST', '/api/v1/auth/register', {
      body: { firstName: 'Amina', lastName: 'Wanjiku', phone: '0712000001', email: 'amina@example.com', password: 'Password123', role: 'CUSTOMER' },
    });
    expect(reg.status).toBe(201);
    expect(reg.data.devOtp).toMatch(/^\d{6}$/);
    const userId = reg.data.userId as string;

    // Duplicate registration is rejected.
    const dup = await api('POST', '/api/v1/auth/register', {
      body: { firstName: 'Amina', lastName: 'W', phone: '0712000001', password: 'Password123' },
    });
    expect(dup.status).toBe(409);

    // Login before verification is blocked with a distinct error code.
    const early = await api('POST', '/api/v1/auth/login', { body: { identifier: '0712000001', password: 'Password123' } });
    expect(early.status).toBe(403);
    expect(early.error?.code).toBe('PHONE_NOT_VERIFIED');

    // Wrong OTP is rejected.
    const badOtp = await api('POST', '/api/v1/auth/verify-otp', { body: { phone: '0712000001', code: '000000' } });
    expect(badOtp.status).toBe(422);

    // Correct OTP activates the account and returns tokens.
    const verify = await api('POST', '/api/v1/auth/verify-otp', { body: { phone: '0712000001', code: reg.data.devOtp } });
    expect(verify.status).toBe(200);
    expect(typeof verify.data.tokens.accessToken).toBe('string');
    expect(typeof verify.data.tokens.refreshToken).toBe('string');
    expect(verify.data.user.status).toBe('ACTIVE');
    expect(verify.data.user.passwordHash).toBeUndefined();

    const me = await api('GET', '/api/v1/auth/me', { token: verify.data.tokens.accessToken });
    expect(me.status).toBe(200);
    expect(me.data.user.id).toBe(userId);
    // Phone numbers are stored in normalized 2547XXXXXXXX form (no leading plus).
    expect(me.data.user.phone).toBe('254712000001');

    // Password is stored hashed, never in plain text.
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(stored.passwordHash).not.toContain('Password123');
    expect(stored.passwordHash.startsWith('$2')).toBe(true);
  });

  it('rejects invalid registration input with field-level validation errors', async () => {
    const res = await api('POST', '/api/v1/auth/register', {
      body: { firstName: '', lastName: 'W', phone: '123', password: 'short', email: 'not-an-email' },
    });
    expect(res.status).toBe(422);
    expect(res.error?.code).toBe('UNPROCESSABLE_ENTITY');
    expect(Array.isArray(res.error?.details)).toBe(true);
  });

  it('logs in with email or phone, rejects bad credentials, and never leaks whether an account exists', async () => {
    const user = await createUser({ email: 'login@example.com', phone: '254712345678' });
    const okEmail = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'Password123' } });
    expect(okEmail.status).toBe(200);
    const okPhone = await api('POST', '/api/v1/auth/login', { body: { identifier: '0712345678', password: 'Password123' } });
    expect(okPhone.status).toBe(200);

    const badPass = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'WrongPassword1' } });
    expect(badPass.status).toBe(401);
    const noUser = await api('POST', '/api/v1/auth/login', { body: { identifier: 'nobody@example.com', password: 'Password123' } });
    expect(noUser.status).toBe(401);
    expect(noUser.error?.message).toBe(badPass.error?.message);
  });

  it('rotates refresh tokens and revokes the whole family on reuse', async () => {
    const user = await createUser();
    const login = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'Password123' } });
    const first = login.data.tokens.refreshToken as string;

    const rotated = await api('POST', '/api/v1/auth/refresh', { body: { refreshToken: first } });
    expect(rotated.status).toBe(200);
    const second = rotated.data.tokens.refreshToken as string;
    expect(second).not.toBe(first);

    const freshAccess = await api('GET', '/api/v1/auth/me', { token: rotated.data.tokens.accessToken });
    expect(freshAccess.status).toBe(200);

    // Reusing the already-rotated token is treated as theft and revokes the family.
    const reuse = await api('POST', '/api/v1/auth/refresh', { body: { refreshToken: first } });
    expect(reuse.status).toBe(401);
    const afterReuse = await api('POST', '/api/v1/auth/refresh', { body: { refreshToken: second } });
    expect(afterReuse.status).toBe(401);

    // Logout revokes a refresh token.
    const login2 = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'Password123' } });
    await api('POST', '/api/v1/auth/logout', { body: { refreshToken: login2.data.tokens.refreshToken } });
    const afterLogout = await api('POST', '/api/v1/auth/refresh', { body: { refreshToken: login2.data.tokens.refreshToken } });
    expect(afterLogout.status).toBe(401);
  });

  it('supports password reset via a one-time code and invalidates existing sessions', async () => {
    const user = await createUser();
    const login = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'Password123' } });
    const forgot = await api('POST', '/api/v1/auth/forgot-password', { body: { identifier: user.email } });
    expect(forgot.status).toBe(200);
    expect(forgot.data.devOtp).toMatch(/^\d{6}$/);

    const reset = await api('POST', '/api/v1/auth/reset-password', {
      body: { identifier: user.email, code: forgot.data.devOtp, newPassword: 'NewPassword456' },
    });
    expect(reset.status).toBe(200);

    // Code cannot be reused.
    const reuse = await api('POST', '/api/v1/auth/reset-password', {
      body: { identifier: user.email, code: forgot.data.devOtp, newPassword: 'AnotherPass789' },
    });
    expect(reuse.status).toBe(422);

    const oldPass = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'Password123' } });
    expect(oldPass.status).toBe(401);
    const newPass = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'NewPassword456' } });
    expect(newPass.status).toBe(200);

    // The refresh token issued before the reset was revoked.
    const stale = await api('POST', '/api/v1/auth/refresh', { body: { refreshToken: login.data.tokens.refreshToken } });
    expect(stale.status).toBe(401);
  });

  it('enforces authentication and role guards on protected routes', async () => {
    const customer = await createUser();
    const admin = await createAdmin();

    const noToken = await api('GET', '/api/v1/bookings');
    expect(noToken.status).toBe(401);
    const garbage = await api('GET', '/api/v1/bookings', { token: 'not-a-jwt' });
    expect(garbage.status).toBe(401);

    const customerOnAdmin = await api('GET', '/api/v1/admin/dashboard', { token: customer.token });
    expect(customerOnAdmin.status).toBe(403);
    const adminOnAdmin = await api('GET', '/api/v1/admin/dashboard', { token: admin.token });
    expect(adminOnAdmin.status).toBe(200);

    const customerOnDrivers = await api('GET', '/api/v1/drivers/me', { token: customer.token });
    expect(customerOnDrivers.status).toBe(200);
    expect(customerOnDrivers.data.profile).toBeNull();
    const customerOnOffers = await api('GET', '/api/v1/drivers/offers', { token: customer.token });
    expect(customerOnOffers.status).toBe(403);
  });

  it('blocks suspended accounts from logging in or using existing tokens', async () => {
    const user = await createUser();
    await prisma.user.update({ where: { id: user.id }, data: { status: UserStatus.SUSPENDED } });
    const login = await api('POST', '/api/v1/auth/login', { body: { identifier: user.email, password: 'Password123' } });
    expect(login.status).toBe(403);
    const me = await api('GET', '/api/v1/auth/me', { token: user.token });
    expect(me.status).toBe(403);
  });

  it('lets an admin create a user with elevated role and suspend them', async () => {
    const admin = await createAdmin();
    const created = await api('POST', '/api/v1/admin/users', {
      token: admin.token,
      body: { firstName: 'Ops', lastName: 'Admin', email: 'ops@example.com', phone: '0722000002', role: Role.ADMIN, password: 'StrongPass9' },
    });
    expect(created.status).toBe(201);
    expect(created.data.role).toBe('ADMIN');
    const login = await api('POST', '/api/v1/auth/login', { body: { identifier: 'ops@example.com', password: 'StrongPass9' } });
    expect(login.status).toBe(200);
    const opsToken = login.data.tokens.accessToken as string;

    const suspend = await api('POST', `/api/v1/admin/users/${created.data.id}/suspend`, { token: admin.token, body: { reason: 'Test suspension' } });
    expect(suspend.status).toBe(200);
    const blocked = await api('GET', '/api/v1/admin/dashboard', { token: opsToken });
    expect(blocked.status).toBe(403);
  });
});
