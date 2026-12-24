import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import env from '../config/env';
import { geocodeSearch, reverseGeocode } from '../services/geo';

const router = Router();
const geoLimiter = rateLimit({
  windowMs: 60_000,
  limit: env.isTest ? 10000 : 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many address lookups. Please slow down.' } },
});

const searchSchema = z.object({
  q: z.string().trim().min(2).max(160),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});
const reverseSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

router.get('/search', geoLimiter, async (req, res) => {
  const query = searchSchema.parse(req.query);
  const results = await geocodeSearch(query.q, query.lat !== undefined && query.lng !== undefined ? { lat: query.lat, lng: query.lng } : undefined);
  res.json({ data: results });
});

router.get('/reverse', geoLimiter, async (req, res) => {
  const query = reverseSchema.parse(req.query);
  const result = await reverseGeocode(query.lat, query.lng);
  res.json({ data: result });
});

export default router;
