import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { getSetting } from '../lib/settings';
import { ADDITIONAL_SERVICES } from '../lib/constants';

const router = Router();

router.get('/services', async (_req, res) => {
  const services = await prisma.serviceCategory.findMany({ orderBy: { sortOrder: 'asc' } });
  res.json({ data: services });
});

router.get('/vehicle-categories', async (_req, res) => {
  const categories = await prisma.vehicleCategoryConfig.findMany({ orderBy: { sortOrder: 'asc' } });
  res.json({ data: categories });
});

router.get('/cargo-categories', async (_req, res) => {
  const categories = await prisma.cargoCategory.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
  res.json({ data: categories });
});

router.get('/regions', async (_req, res) => {
  const regions = await prisma.operatingRegion.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
  res.json({ data: regions });
});

router.get('/additional-services', (_req, res) => {
  res.json({ data: ADDITIONAL_SERVICES });
});

router.get('/help', async (_req, res) => {
  const articles = await prisma.helpArticle.findMany({ where: { isPublished: true }, orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }] });
  res.json({ data: articles });
});

router.get('/promotions', async (_req, res) => {
  const now = new Date();
  const promotions = await prisma.promotion.findMany({
    where: { isActive: true, validFrom: { lte: now }, validUntil: { gte: now } },
    select: {
      id: true, code: true, title: true, description: true, type: true, value: true, minBookingAmount: true, maxDiscount: true,
      serviceTypes: true, vehicleCategories: true, validUntil: true, usageLimit: true, usedCount: true,
    },
    orderBy: { validUntil: 'asc' },
    take: 6,
  });
  res.json({ data: promotions });
});

router.get('/config', async (_req, res) => {
  const [platform, features, payment] = await Promise.all([
    getSetting<Record<string, unknown>>('platform'),
    getSetting<Record<string, unknown>>('features'),
    getSetting<Record<string, unknown>>('payment'),
  ]);
  res.json({
    data: {
      platform: { name: platform.name, tagline: platform.tagline, currency: platform.currency, supportPhone: platform.supportPhone, supportEmail: platform.supportEmail, whatsapp: platform.whatsapp },
      features,
      payment,
    },
  });
});

export default router;
