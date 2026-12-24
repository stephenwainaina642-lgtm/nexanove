import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { quoteInputSchema, quoteOptionsInputSchema } from '../schemas/booking';
import { previewQuote, quoteOptions } from '../services/pricing';

const router = Router();
router.use(authenticate);

router.post('/options', validate({ body: quoteOptionsInputSchema }), async (req, res) => {
  const data = await quoteOptions(req.user!.id, req.body);
  res.json({ data });
});

router.post('/', validate({ body: quoteInputSchema }), async (req, res) => {
  const quote = await previewQuote(req.user!.id, req.body);
  res.status(201).json({ data: quote });
});

export default router;
