import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { forbidden, notFound } from '../lib/errors';
import { generateReference } from '../lib/utils';
import { getSetting } from '../lib/settings';
import { canAccessBooking } from '../services/booking';
import { notifyUser } from '../services/notify';
import { emitToAdmins } from '../realtime/emitter';

const router = Router();

// ---- Public help centre ----
router.get('/faqs', async (_req, res) => {
  const [articles, platform] = await Promise.all([
    prisma.helpArticle.findMany({ where: { isPublished: true }, orderBy: [{ sortOrder: 'asc' }] }),
    getSetting<Record<string, unknown>>('platform'),
  ]);
  res.json({ data: { articles, contact: { phone: platform.supportPhone, email: platform.supportEmail, whatsapp: platform.whatsapp } } });
});

const ticketSchema = z.object({
  subject: z.string().trim().min(3).max(160),
  category: z.enum(['BOOKING', 'PAYMENT', 'DAMAGE', 'MISSING_ITEM', 'DRIVER', 'ACCOUNT', 'EMERGENCY', 'OTHER']),
  description: z.string().trim().min(10).max(4000),
  bookingId: z.string().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  emergency: z.boolean().default(false),
});
const messageSchema = z.object({ body: z.string().trim().min(1).max(4000) });

const ticketInclude = {
  messages: { orderBy: { createdAt: 'asc' as const }, include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } } },
  booking: { select: { id: true, reference: true, status: true } },
  user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
};

async function loadTicketForUser(user: { id: string; role: string }, ticketId: string) {
  const ticket = await prisma.supportTicket.findUnique({ where: { id: ticketId }, include: ticketInclude });
  if (!ticket) throw notFound('Support ticket not found');
  const isAdmin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
  if (!isAdmin && ticket.userId !== user.id) throw forbidden('You cannot access this support ticket');
  return { ticket, isAdmin };
}

router.use(authenticate);

router.get('/tickets', async (req, res) => {
  const tickets = await prisma.supportTicket.findMany({ where: { userId: req.user!.id }, include: ticketInclude, orderBy: { updatedAt: 'desc' } });
  res.json({ data: tickets });
});

router.post('/tickets', validate({ body: ticketSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof ticketSchema>;
  if (input.bookingId) {
    const booking = await prisma.booking.findUnique({ where: { id: input.bookingId }, include: { driver: { select: { userId: true } } } });
    if (!booking) throw notFound('Booking not found');
    if (!canAccessBooking(req.user!, booking)) throw forbidden('You cannot attach this booking to a ticket');
  }
  const emergency = input.emergency || input.category === 'EMERGENCY' || input.priority === 'URGENT';
  const ticket = await prisma.supportTicket.create({
    data: {
      reference: generateReference('SUP', 4),
      userId: req.user!.id,
      bookingId: input.bookingId ?? null,
      subject: input.subject,
      category: input.category,
      description: input.description,
      priority: emergency ? 'URGENT' : input.priority,
      emergency,
      messages: { create: { senderId: req.user!.id, body: input.description, isStaff: false } },
    },
    include: ticketInclude,
  });
  emitToAdmins('support:new_ticket', { ticketId: ticket.id, reference: ticket.reference, subject: ticket.subject, emergency, priority: ticket.priority });
  const admins = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' }, select: { id: true }, take: 10 });
  await Promise.allSettled(
    admins.map((a) =>
      notifyUser({
        userId: a.id,
        title: emergency ? 'EMERGENCY support ticket' : 'New support ticket',
        body: `${ticket.reference}: ${ticket.subject}`,
        type: emergency ? 'EMERGENCY' : 'SUPPORT_TICKET',
        data: { ticketId: ticket.id },
        sms: emergency,
      }),
    ),
  );
  res.status(201).json({ data: ticket });
});

router.get('/tickets/:id', async (req, res) => {
  const { ticket } = await loadTicketForUser(req.user!, String(req.params.id));
  res.json({ data: ticket });
});

router.post('/tickets/:id/messages', validate({ body: messageSchema }), async (req, res) => {
  const { ticket, isAdmin } = await loadTicketForUser(req.user!, String(req.params.id));
  const input = req.body as z.infer<typeof messageSchema>;
  if (ticket.status === 'CLOSED') throw forbidden('This ticket is closed. Open a new ticket for further help.');
  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.supportMessage.create({ data: { ticketId: ticket.id, senderId: req.user!.id, body: input.body, isStaff: isAdmin }, include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } } });
    await tx.supportTicket.update({ where: { id: ticket.id }, data: { updatedAt: new Date(), status: isAdmin ? 'WAITING_CUSTOMER' : ticket.status === 'WAITING_CUSTOMER' || ticket.status === 'RESOLVED' ? 'IN_PROGRESS' : ticket.status } });
    return created;
  });
  if (isAdmin) {
    void notifyUser({ userId: ticket.userId, title: `Support replied to ${ticket.reference}`, body: input.body.slice(0, 180), type: 'SUPPORT_REPLY', data: { ticketId: ticket.id } });
  } else {
    emitToAdmins('support:ticket_message', { ticketId: ticket.id, reference: ticket.reference });
  }
  res.status(201).json({ data: message });
});

export { ticketInclude };
export default router;
