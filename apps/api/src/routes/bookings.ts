import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import {
  BOOKING_INCLUDE,
  addStatusHistory,
  assertCanAccessBooking,
  cancelBooking,
  confirmDeliveryByCustomer,
  createBookingFromQuote,
  createConversationIfMissing,
  getBookingDetail,
  getBookingForUser,
  presentBooking,
} from '../services/booking';
import { cancelBookingSchema, createBookingSchema, disputeSchema, reviewSchema } from '../schemas/booking';
import { initiateMpesaForBooking } from '../services/payment';
import { getTrackingSnapshot } from '../services/tracking';
import { emitToAdmins, emitToBooking, emitToUser } from '../realtime/emitter';
import { notifyUser } from '../services/notify';
import { generateReference, dec } from '../lib/utils';

const router = Router();
router.use(authenticate);

const listQuerySchema = z.object({
  status: z.string().optional(),
  serviceType: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

router.post('/', validate({ body: createBookingSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof createBookingSchema>;
  const booking = await createBookingFromQuote(req.user!, input);
  let payment: Record<string, unknown> | null = null;
  let paymentError: string | undefined;
  if (input.paymentMethod === 'MPESA') {
    try {
      const p = await initiateMpesaForBooking(req.user!, booking.id, input.mpesaPhone);
      payment = { id: p.id, reference: p.reference, status: p.status, checkoutRequestId: p.checkoutRequestId, phoneNumber: p.phoneNumber, amount: dec(p.amount) };
    } catch (err) {
      paymentError = err instanceof Error ? err.message : 'Could not start M-Pesa payment';
      const fresh = await prisma.payment.findFirst({ where: { bookingId: booking.id, method: 'MPESA' }, orderBy: { createdAt: 'desc' } });
      if (fresh) payment = { id: fresh.id, reference: fresh.reference, status: fresh.status, failureReason: fresh.failureReason, amount: dec(fresh.amount) };
    }
  }
  const fresh = await getBookingDetail(booking.id);
  // Cash bookings do not start a provider transaction, but the pending payment record is still
  // returned so the client can render payment status consistently across payment methods.
  if (!payment) {
    const row = fresh.payments[0];
    if (row) {
      payment = {
        id: row.id,
        reference: row.reference,
        status: row.status,
        amount: dec(row.amount),
        method: row.method,
        provider: row.provider,
      };
    }
  }
  res.status(201).json({
    data: {
      booking: presentBooking(fresh, req.user!),
      payment,
      ...(paymentError ? { paymentError } : {}),
      message: input.paymentMethod === 'MPESA' ? 'Booking created. Complete the M-Pesa prompt on your phone to start matching with a driver.' : 'Booking created. We are searching for a driver.',
    },
  });
});

router.get('/', async (req, res) => {
  const query = listQuerySchema.parse(req.query);
  const statuses = query.status?.split(',').filter(Boolean);
  const where: Record<string, unknown> = { customerId: req.user!.id };
  if (statuses?.length) {
    if (statuses.includes('ACTIVE')) {
      const active = ['SEARCHING_FOR_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'AT_PICKUP', 'LOADING', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'];
      const rest = statuses.filter((s) => s !== 'ACTIVE');
      where.status = rest.length ? { in: [...active, ...rest] } : { in: active };
    } else {
      where.status = { in: statuses };
    }
  }
  if (query.serviceType) where.serviceType = query.serviceType;
  const bookings = await prisma.booking.findMany({
    where,
    include: BOOKING_INCLUDE,
    orderBy: { createdAt: 'desc' },
    take: query.limit,
  });
  res.json({ data: bookings.map((b) => presentBooking(b, req.user!)) });
});

router.get('/:id', async (req, res) => {
  const booking = await getBookingForUser(req.user!, String(req.params.id));
  res.json({ data: booking });
});

router.get('/:id/tracking', async (req, res) => {
  const data = await getTrackingSnapshot(req.user!, String(req.params.id));
  res.json({ data });
});

router.post('/:id/cancel', validate({ body: cancelBookingSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof cancelBookingSchema>;
  const result = await cancelBooking(req.user!, String(req.params.id), input.reason);
  const booking = await getBookingForUser(req.user!, String(req.params.id));
  res.json({ data: { ...result, booking } });
});

router.post('/:id/confirm-delivery', async (req, res) => {
  const booking = await confirmDeliveryByCustomer(req.user!, String(req.params.id));
  res.json({ data: booking });
});

router.post('/:id/reviews', validate({ body: reviewSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof reviewSchema>;
  const booking = await prisma.booking.findUnique({ where: { id: String(req.params.id) }, include: { driver: true } });
  if (!booking) throw notFound('Booking not found');
  if (booking.status !== 'COMPLETED') throw conflict('Reviews can only be submitted for completed bookings');
  const isCustomer = booking.customerId === req.user!.id;
  const isAssignedDriver = Boolean(booking.driver && booking.driver.userId === req.user!.id);
  if (!isCustomer && !isAssignedDriver) throw forbidden('Only the customer and assigned driver can review this booking');
  if (isCustomer && !booking.driver) throw conflict('This booking has no driver to review');
  const direction = isCustomer ? 'CUSTOMER_TO_DRIVER' : 'DRIVER_TO_CUSTOMER';
  const subjectId = isCustomer ? booking.driver!.userId : booking.customerId;
  const existing = await prisma.review.findUnique({ where: { bookingId_direction: { bookingId: booking.id, direction } } });
  if (existing) throw conflict('You have already reviewed this booking');
  const review = await prisma.$transaction(async (tx) => {
    const created = await tx.review.create({
      data: { bookingId: booking.id, authorId: req.user!.id, subjectId, direction, rating: input.rating, comment: input.comment, tags: input.tags ?? [] },
    });
    if (direction === 'CUSTOMER_TO_DRIVER' && booking.driver) {
      const agg = await tx.review.aggregate({ where: { subjectId, direction: 'CUSTOMER_TO_DRIVER' }, _avg: { rating: true }, _count: { _all: true } });
      await tx.driverProfile.update({
        where: { id: booking.driver.id },
        data: { ratingAvg: Number((agg._avg.rating ?? 0).toFixed(2)), ratingCount: agg._count._all },
      });
    }
    return created;
  });
  if (direction === 'CUSTOMER_TO_DRIVER' && booking.driver) {
    void notifyUser({ userId: booking.driver.userId, title: 'New customer rating', body: `You received a ${input.rating}-star rating for booking ${booking.reference}.`, type: 'NEW_REVIEW', data: { bookingId: booking.id } });
  }
  res.status(201).json({ data: review });
});

router.post('/:id/disputes', validate({ body: disputeSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof disputeSchema>;
  const booking = await getBookingDetail(String(req.params.id));
  assertCanAccessBooking(req.user!, booking);
  const isParty = booking.customerId === req.user!.id || (booking.driver && booking.driver.userId === req.user!.id);
  if (!isParty) throw forbidden('Only the customer or assigned driver can raise a dispute for this booking');
  if (!['COMPLETED', 'CANCELLED', 'DISPUTED', 'IN_TRANSIT', 'AT_DESTINATION', 'UNLOADING'].includes(booking.status)) {
    throw conflict('Disputes can be raised for completed, cancelled or in-transit bookings. For an active booking open an emergency support ticket.');
  }
  const fileIds = input.evidenceFileIds ?? [];
  if (fileIds.length) {
    const files = await prisma.fileAsset.findMany({ where: { id: { in: fileIds }, ownerId: req.user!.id } });
    if (files.length !== fileIds.length) throw badRequest('One or more evidence files are invalid');
  }
  const dispute = await prisma.$transaction(async (tx) => {
    const created = await tx.dispute.create({
      data: {
        reference: generateReference('DSP', 4),
        bookingId: booking.id,
        raisedById: req.user!.id,
        category: input.category,
        description: input.description,
        status: 'OPEN',
      },
    });
    for (const fid of fileIds) {
      const file = await tx.fileAsset.update({ where: { id: fid }, data: { bookingId: booking.id, purpose: 'EVIDENCE' } });
      await tx.disputeEvidence.create({
        data: { disputeId: created.id, uploadedById: req.user!.id, fileId: file.id, storageKey: file.storageKey, fileName: file.fileName, mimeType: file.mimeType },
      });
    }
    if (booking.status !== 'DISPUTED') {
      await tx.booking.update({ where: { id: booking.id }, data: { status: 'DISPUTED' } });
      await addStatusHistory(tx, {
        bookingId: booking.id, fromStatus: booking.status, toStatus: 'DISPUTED', actorId: req.user!.id,
        actorRole: booking.customerId === req.user!.id ? 'CUSTOMER' : 'DRIVER', note: `Dispute raised: ${input.category}`,
      });
    }
    return tx.dispute.findUniqueOrThrow({ where: { id: created.id }, include: { evidence: true } });
  });
  emitToAdmins('dispute:new', { disputeId: dispute.id, reference: dispute.reference, bookingId: booking.id, category: dispute.category });
  emitToBooking(booking.id, 'booking:status', { bookingId: booking.id, status: 'DISPUTED', message: 'A dispute has been opened' });
  const admins = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' }, select: { id: true }, take: 10 });
  await Promise.allSettled(admins.map((a) => notifyUser({ userId: a.id, title: 'New dispute opened', body: `${dispute.reference} · ${input.category} · booking ${booking.reference}`, type: 'DISPUTE_OPENED', data: { disputeId: dispute.id, bookingId: booking.id } })));
  res.status(201).json({ data: dispute });
});

// ---- In-app messaging (customer <-> assigned driver) ----

const messageInput = z.object({ body: z.string().trim().min(1).max(2000) });

router.get('/:id/messages', async (req, res) => {
  const booking = await getBookingDetail(String(req.params.id));
  assertCanAccessBooking(req.user!, booking);
  if (!booking.conversation) {
    res.json({ data: { conversation: null, messages: [] } });
    return;
  }
  const messages = await prisma.message.findMany({
    where: { conversationId: booking.conversation.id },
    orderBy: { createdAt: 'asc' },
    take: 200,
    include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } },
  });
  res.json({ data: { conversation: booking.conversation, messages } });
});

router.post('/:id/messages', validate({ body: messageInput }), async (req, res) => {
  const input = req.body as z.infer<typeof messageInput>;
  const booking = await getBookingDetail(String(req.params.id));
  const isCustomer = booking.customerId === req.user!.id;
  const isAssignedDriver = Boolean(booking.driver && booking.driver.userId === req.user!.id);
  if (!isCustomer && !isAssignedDriver) throw forbidden('Only the customer and assigned driver can send messages in this conversation');
  if (!booking.driver) throw conflict('Messaging becomes available once a driver is assigned');
  if (['CANCELLED', 'COMPLETED'].includes(booking.status)) throw conflict('This booking is closed. Contact support if you still need help.');
  const conversation = await prisma.$transaction(async (tx) => {
    const conv = (await createConversationIfMissing(tx, { id: booking.id, customerId: booking.customerId, driverId: booking.driverId }, booking.driver!.userId))!;
    const created = await tx.message.create({
      data: { conversationId: conv.id, senderId: req.user!.id, body: input.body },
      include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } },
    });
    await tx.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date() } });
    return created;
  });
  const recipientId = isCustomer ? booking.driver!.userId : booking.customerId;
  emitToBooking(booking.id, 'message:new', { bookingId: booking.id, message: conversation });
  emitToUser(recipientId, 'message:new', { bookingId: booking.id, message: conversation });
  void notifyUser({
    userId: recipientId,
    title: `New message · ${booking.reference}`,
    body: input.body.slice(0, 160),
    type: 'NEW_MESSAGE',
    data: { bookingId: booking.id },
  });
  res.status(201).json({ data: conversation });
});

export default router;
