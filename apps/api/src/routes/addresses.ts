import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { notFound } from '../lib/errors';

const router = Router();
router.use(authenticate);

const addressSchema = z.object({
  label: z.string().trim().min(1).max(60),
  contactName: z.string().trim().max(120).optional(),
  contactPhone: z.string().trim().max(20).optional(),
  line1: z.string().trim().min(3).max(250),
  line2: z.string().trim().max(250).optional(),
  area: z.string().trim().max(120).optional(),
  city: z.string().trim().max(80).default('Nairobi'),
  county: z.string().trim().max(80).optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  instructions: z.string().trim().max(500).optional(),
  isDefault: z.boolean().optional(),
});

router.get('/', async (req, res) => {
  const addresses = await prisma.address.findMany({ where: { userId: req.user!.id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] });
  res.json({ data: addresses });
});

router.post('/', validate({ body: addressSchema }), async (req, res) => {
  const input = req.body as z.infer<typeof addressSchema>;
  const count = await prisma.address.count({ where: { userId: req.user!.id } });
  const isDefault = input.isDefault === true || count === 0;
  const address = await prisma.$transaction(async (tx) => {
    if (isDefault) await tx.address.updateMany({ where: { userId: req.user!.id, isDefault: true }, data: { isDefault: false } });
    return tx.address.create({ data: { ...input, userId: req.user!.id, isDefault } });
  });
  res.status(201).json({ data: address });
});

router.patch('/:id', validate({ params: z.object({ id: z.string() }), body: addressSchema.partial() }), async (req, res) => {
  const existing = await prisma.address.findUnique({ where: { id: String(req.params.id) } });
  if (!existing || existing.userId !== req.user!.id) throw notFound('Address not found');
  const input = req.body as Partial<z.infer<typeof addressSchema>>;
  const address = await prisma.$transaction(async (tx) => {
    if (input.isDefault === true) await tx.address.updateMany({ where: { userId: req.user!.id, isDefault: true, id: { not: existing.id } }, data: { isDefault: false } });
    return tx.address.update({ where: { id: existing.id }, data: input });
  });
  res.json({ data: address });
});

router.delete('/:id', async (req, res) => {
  const existing = await prisma.address.findUnique({ where: { id: String(req.params.id) } });
  if (!existing || existing.userId !== req.user!.id) throw notFound('Address not found');
  await prisma.address.delete({ where: { id: existing.id } });
  if (existing.isDefault) {
    const next = await prisma.address.findFirst({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' } });
    if (next) await prisma.address.update({ where: { id: next.id }, data: { isDefault: true } });
  }
  res.json({ data: { success: true } });
});

export default router;
