import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import env from '../config/env';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { forbidden, notFound } from '../lib/errors';
import { dec } from '../lib/utils';
import { getPaymentForUser, handleMpesaCallback, initiateMpesaForBooking, reconcileMpesaPayment } from '../services/payment';
import { handleB2CResultCallback } from '../services/payout';
import { assertCanAccessBooking, getBookingDetail } from '../services/booking';
import { emitToUser } from '../realtime/emitter';
import { notifyUser } from '../services/notify';

const router = Router();

// ---------------------------------------------------------------------------
// M-Pesa Daraja webhooks (public; verified server-side before changing state)
// ---------------------------------------------------------------------------

/**
 * Safaricom STK callback endpoint. Configure this URL as MPESA_CALLBACK_URL
 * (e.g. https://api.yourdomain.co.ke/api/v1/payments/mpesa/callback).
 * The callback payload is never trusted on its own: successful results are
 * independently confirmed with Daraja STK Query before a booking is activated.
 */
router.post('/mpesa/callback', async (req, res) => {
  try {
    const result = await handleMpesaCallback(req.body);
    console.log('[mpesa] STK callback processed:', result.status);
  } catch (err) {
    // Always acknowledge receipt so Safaricom does not retry endlessly; errors are logged for reconciliation.
    console.error('[mpesa] STK callback error', err);
  }
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

router.post('/mpesa/b2c/result', async (req, res) => {
  try {
    const result = await handleB2CResultCallback(req.body);
    console.log('[mpesa] B2C result processed:', result.status);
  } catch (err) {
    console.error('[mpesa] B2C result error', err);
  }
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

router.post('/mpesa/b2c/timeout', (req, res) => {
  console.warn('[mpesa] B2C queue timeout received', JSON.stringify(req.body ?? {}).slice(0, 500));
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

// ---------------------------------------------------------------------------
// Authenticated payment endpoints
// ---------------------------------------------------------------------------

const webhookLimiter = rateLimit({
  windowMs: 60_000,
  limit: env.isTest ? 10000 : 240,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests' } },
});

const stkSchema = z.object({
  bookingId: z.string().min(1),
  phone: z.string().trim().min(9).max(20).optional(),
});

/** Starts or retries an M-Pesa STK Push for a booking awaiting payment. */
router.post('/mpesa/stkpush', authenticate, webhookLimiter, validate({ body: stkSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof stkSchema>;
  const payment = await initiateMpesaForBooking(req.user!, input.bookingId, input.phone);
  res.json({
    data: {
      payment: { id: payment.id, reference: payment.reference, status: payment.status, checkoutRequestId: payment.checkoutRequestId, phoneNumber: payment.phoneNumber, amount: dec(payment.amount) },
      message: 'An M-Pesa prompt has been sent to your phone. Enter your PIN to complete payment.',
    },
  });
});

router.get('/booking/:bookingId', authenticate, async (req, res) => {
  const booking = await getBookingDetail(String(req.params.bookingId));
  assertCanAccessBooking(req.user!, booking);
  const isCustomer = booking.customerId === req.user!.id;
  const isAdmin = req.user!.role === 'ADMIN' || req.user!.role === 'SUPER_ADMIN';
  res.json({
    data: booking.payments.map((p) => ({
      id: p.id,
      reference: p.reference,
      amount: dec(p.amount),
      currency: p.currency,
      method: p.method,
      provider: p.provider,
      status: p.status,
      receiptNumber: p.receiptNumber,
      checkoutRequestId: p.checkoutRequestId,
      phoneNumber: p.phoneNumber,
      failureReason: p.failureReason,
      paidAt: p.paidAt,
      createdAt: p.createdAt,
      refunds: (isCustomer || isAdmin) ? p.refunds.map((r) => ({ id: r.id, reference: r.reference, amount: dec(r.amount), status: r.status, reason: r.reason, createdAt: r.createdAt, processedAt: r.processedAt })) : undefined,
    })),
  });
});

router.get('/:id', authenticate, async (req, res) => {
  const payment = await getPaymentForUser(req.user!, String(req.params.id));
  res.json({ data: { ...payment, amount: dec(payment.amount), refunds: payment.refunds.map((r) => ({ ...r, amount: dec(r.amount) })) } });
});

router.post('/:id/reconcile', authenticate, webhookLimiter, async (req, res) => {
  const result = await reconcileMpesaPayment(req.user!, String(req.params.id));
  res.json({ data: result });
});

/** Marks a cash payment as received (customer confirmation shortcut is not allowed; only the driver settles cash on delivery). */
router.post('/:id/cash/remind', authenticate, async (req, res) => {
  const payment = await prisma.payment.findUnique({ where: { id: String(req.params.id) }, include: { booking: { select: { reference: true, driver: { select: { userId: true } } } } } });
  if (!payment) throw notFound('Payment not found');
  if (payment.customerId !== req.user!.id) throw forbidden('You cannot access this payment');
  if (payment.method !== 'CASH') throw forbidden('Only cash payments can be reminded');
  if (payment.booking.driver) {
    emitToUser(payment.booking.driver.userId, 'payment:cash_reminder', { paymentId: payment.id, bookingReference: payment.booking.reference });
    void notifyUser({ userId: payment.booking.driver.userId, title: 'Cash payment reminder', body: `The customer will pay KES ${dec(payment.amount).toLocaleString('en-KE')} in cash for booking ${payment.booking.reference}. Collect on delivery.`, type: 'PAYMENT_REMINDER', data: { bookingId: payment.bookingId } });
  }
  res.json({ data: { success: true, message: 'Reminder sent to your driver.' } });
});

export default router;
