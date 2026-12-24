import express, { Express, Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import env from './config/env';
import { prisma } from './lib/prisma';
import { notFoundHandler, errorHandler } from './middleware/error';

import authRoutes from './routes/auth';
import catalogRoutes from './routes/catalog';
import geoRoutes from './routes/geo';
import addressRoutes from './routes/addresses';
import fileRoutes from './routes/files';
import supportRoutes from './routes/support';
import notificationRoutes from './routes/notifications';
import quoteRoutes from './routes/quotes';
import bookingRoutes from './routes/bookings';
import driverRoutes from './routes/drivers';
import companyRoutes from './routes/companies';
import paymentRoutes from './routes/payments';
import adminRoutes from './routes/admin';
import adminFinanceRoutes from './routes/adminFinance';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  if (env.isProduction) app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: false, // API only serves JSON; the web app sets its own CSP at the edge.
    }),
  );
  app.use(
    cors({
      origin(origin, callback) {
        // Allow same-origin/server-to-server requests (no Origin header) and configured web/mobile origins.
        if (!origin || env.CORS_ORIGINS.includes('*') || env.CORS_ORIGINS.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Coarse global limiter. Stricter per-route limiters exist on auth, OTP, geo and payment endpoints.
  app.use(
    '/api/',
    rateLimit({
      windowMs: 60_000,
      limit: env.isTest ? 100_000 : 600,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (req) => req.path.startsWith('/v1/payments/mpesa/callback') || req.path.startsWith('/v1/payments/mpesa/b2c'),
      message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please slow down and try again shortly.' } },
    }),
  );

  app.get('/health', async (_req: Request, res: Response) => {
    let database = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'unavailable';
    }
    const ok = database === 'ok';
    res.status(ok ? 200 : 503).json({
      data: {
        status: ok ? 'ok' : 'degraded',
        service: 'nexamove-api',
        version: '1.0.0',
        database,
        time: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
      },
    });
  });

  const v1 = express.Router();
  v1.use('/auth', authRoutes);
  v1.use('/catalog', catalogRoutes);
  v1.use('/geo', geoRoutes);
  v1.use('/addresses', addressRoutes);
  v1.use('/files', fileRoutes);
  v1.use('/support', supportRoutes);
  v1.use('/notifications', notificationRoutes);
  v1.use('/quotes', quoteRoutes);
  v1.use('/bookings', bookingRoutes);
  v1.use('/drivers', driverRoutes);
  v1.use('/companies', companyRoutes);
  v1.use('/payments', paymentRoutes);
  v1.use('/admin', adminRoutes);
  v1.use('/admin', adminFinanceRoutes);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export default createApp;
