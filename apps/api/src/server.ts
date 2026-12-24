import http from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import createApp from './app';
import env, { validateEnv } from './config/env';
import { prisma } from './lib/prisma';
import { setIO } from './realtime/emitter';
import { verifyAccessToken } from './lib/jwt';
import { loadAuthUser, AuthUser } from './middleware/auth';
import { canAccessBooking } from './services/booking';
import { locationSchema, updateDriverLocation } from './services/tracking';
import { startScheduler, stopScheduler } from './services/scheduler';

validateEnv();

const app = createApp();
const server = http.createServer(app);

const io = new SocketIOServer(server, {
  path: '/socket.io',
  serveClient: false,
  cors: {
    origin(origin, callback) {
      if (!origin || env.CORS_ORIGINS.includes('*') || env.CORS_ORIGINS.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: ['GET', 'POST'],
  },
  pingInterval: 25_000,
  pingTimeout: 20_000,
});

interface SocketData {
  user: AuthUser;
  lastLocationAt?: number;
}

type AppSocket = Socket<Record<string, (...args: never[]) => void>, Record<string, (...args: never[]) => void>, Record<string, never>, SocketData>;

/** Joins the personal rooms that drive realtime notifications for a signed-in user. */
async function joinUserRooms(socket: AppSocket, user: AuthUser): Promise<void> {
  await socket.join(`user:${user.id}`);
  if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') await socket.join('admins');
  if (user.driverProfile) await socket.join(`driver:${user.driverProfile.id}`);
  for (const membership of user.companyMemberships) {
    if (membership.status === 'ACTIVE' && membership.role !== 'DRIVER') await socket.join(`company:${membership.companyId}`);
  }
}

io.use(async (socket, next) => {
  try {
    const authToken = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : undefined;
    const header = socket.handshake.headers.authorization;
    const headerToken = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    const token = authToken || headerToken;
    if (!token) return next(new Error('unauthorized'));
    const payload = verifyAccessToken(token);
    const user = await loadAuthUser(payload.sub);
    if (!user || user.status !== 'ACTIVE') return next(new Error('unauthorized'));
    (socket.data as SocketData).user = user;
    return next();
  } catch {
    return next(new Error('unauthorized'));
  }
});

io.on('connection', (rawSocket) => {
  const socket = rawSocket as unknown as AppSocket;
  const user = socket.data.user;
  void joinUserRooms(socket, user);

  // Subscribe to live tracking for a single booking (authorization re-checked on subscribe).
  socket.on('booking:subscribe', async (payload: unknown, ack?: (result: { ok: boolean; error?: string }) => void) => {
    try {
      const bookingId = typeof payload === 'string' ? payload : (payload as { bookingId?: string } | null)?.bookingId;
      if (!bookingId) return ack?.({ ok: false, error: 'bookingId required' });
      const booking = await prisma.booking.findUnique({
        where: { id: String(bookingId) },
        select: { customerId: true, companyId: true, driver: { select: { userId: true } } },
      });
      if (!booking || !canAccessBooking(user, booking)) return ack?.({ ok: false, error: 'forbidden' });
      await socket.join(`booking:${bookingId}`);
      ack?.({ ok: true });
    } catch {
      ack?.({ ok: false, error: 'subscription failed' });
    }
    return undefined;
  });

  socket.on('booking:unsubscribe', async (payload: unknown) => {
    const bookingId = typeof payload === 'string' ? payload : (payload as { bookingId?: string } | null)?.bookingId;
    if (bookingId) await socket.leave(`booking:${bookingId}`);
  });

  socket.on('company:subscribe', async (payload: unknown, ack?: (result: { ok: boolean; error?: string }) => void) => {
    const companyId = typeof payload === 'string' ? payload : (payload as { companyId?: string } | null)?.companyId;
    const allowed = Boolean(
      companyId && user.companyMemberships.some((m) => m.companyId === companyId && m.status === 'ACTIVE' && m.role !== 'DRIVER'),
    );
    if (!allowed) return ack?.({ ok: false, error: 'forbidden' });
    await socket.join(`company:${companyId}`);
    ack?.({ ok: true });
    return undefined;
  });

  // High-frequency GPS updates travel over the socket for online drivers; persisted and fanned out by the tracking service.
  socket.on('driver:location', async (payload: unknown, ack?: (result: { ok: boolean; error?: string }) => void) => {
    try {
      const driver = user.driverProfile;
      if (!driver || driver.approvalStatus !== 'APPROVED') return ack?.({ ok: false, error: 'driver not approved' });
      const now = Date.now();
      if (socket.data.lastLocationAt && now - socket.data.lastLocationAt < env.LOCATION_MIN_INTERVAL_MS) {
        return ack?.({ ok: false, error: 'rate_limited' });
      }
      const parsed = locationSchema.safeParse(payload);
      if (!parsed.success) return ack?.({ ok: false, error: 'invalid_location' });
      socket.data.lastLocationAt = now;
      await updateDriverLocation(user, parsed.data);
      return ack?.({ ok: true });
    } catch {
      return ack?.({ ok: false, error: 'location update failed' });
    }
  });

  socket.on('driver:heartbeat', async (_payload: unknown, ack?: (result: { ok: boolean }) => void) => {
    try {
      const driverId = user.driverProfile?.id;
      if (driverId) {
        await prisma.driverAvailability.updateMany({ where: { driverId }, data: { lastHeartbeatAt: new Date() } });
      }
      ack?.({ ok: true });
    } catch {
      ack?.({ ok: false });
    }
  });
});

setIO(io);

server.listen(env.PORT, () => {
  console.log(`[nexamove-api] listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  console.log(`[nexamove-api] CORS origins: ${env.CORS_ORIGINS.join(', ')}`);
  if (env.MPESA_CONSUMER_KEY) {
    console.log(`[nexamove-api] M-Pesa STK configured (${env.MPESA_ENV}); callbacks will be verified via STK Query.`);
  } else {
    console.log('[nexamove-api] M-Pesa credentials not configured — M-Pesa checkout disabled, cash bookings still work.');
  }
});
startScheduler();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[nexamove-api] ${signal} received, shutting down gracefully...`);
  stopScheduler();
  io.close();
  server.close(async () => {
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  });
  // Force exit if connections refuse to close within 10 seconds.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[nexamove-api] unhandled rejection', reason);
});
