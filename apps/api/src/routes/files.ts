import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { FilePurpose, Prisma, Role } from '@prisma/client';
import env from '../config/env';
import { prisma } from '../lib/prisma';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { authenticate } from '../middleware/auth';
import { DOCUMENT_MIME_TYPES, IMAGE_MIME_TYPES, extensionForMime, sanitizeFileName, storage } from '../lib/storage';
import { canAccessBooking } from '../services/booking';
import { hasCompanyPermission } from '../lib/permissions';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!extensionForMime(file.mimetype)) return cb(badRequest('Unsupported file type. Upload JPG, PNG, WebP or PDF files.'));
    cb(null, true);
  },
});

const purposes = Object.values(FilePurpose) as [FilePurpose, ...FilePurpose[]];
const uploadFieldsSchema = z.object({
  purpose: z.enum(purposes).default('OTHER'),
  bookingId: z.string().optional(),
});

const PHOTO_PURPOSES: FilePurpose[] = ['AVATAR', 'VEHICLE_PHOTO', 'CARGO_PHOTO', 'PICKUP_PROOF', 'DELIVERY_PROOF', 'SIGNATURE', 'MESSAGE_ATTACHMENT'];
const DOCUMENT_PURPOSES: FilePurpose[] = ['DOCUMENT', 'EVIDENCE'];

router.post('/', authenticate, upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('No file uploaded. Send multipart/form-data with a "file" field.');
  const fields = uploadFieldsSchema.parse(req.body ?? {});
  const isDocument = DOCUMENT_PURPOSES.includes(fields.purpose);
  const isPhoto = PHOTO_PURPOSES.includes(fields.purpose);
  if (isDocument && !DOCUMENT_MIME_TYPES.includes(req.file.mimetype)) throw badRequest('Documents must be JPG, PNG, WebP or PDF');
  if (isPhoto && !IMAGE_MIME_TYPES.includes(req.file.mimetype)) throw badRequest('Photos must be JPG, PNG or WebP images');
  if (fields.bookingId) {
    const booking = await prisma.booking.findUnique({
      where: { id: fields.bookingId },
      include: { driver: { select: { userId: true } } },
    });
    if (!booking) throw notFound('Booking not found');
    if (!canAccessBooking(req.user!, booking)) throw forbidden('You cannot attach files to this booking');
  }
  const saved = await storage.save(req.file.buffer, {
    folder: `${fields.purpose.toLowerCase()}/${req.user!.id}`,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype,
  });
  const asset = await prisma.fileAsset.create({
    data: {
      ownerId: req.user!.id,
      bookingId: fields.bookingId ?? null,
      storageKey: saved.storageKey,
      fileName: sanitizeFileName(req.file.originalname),
      mimeType: req.file.mimetype,
      sizeBytes: saved.sizeBytes,
      purpose: fields.purpose,
      isPublic: false,
    },
    select: { id: true, fileName: true, mimeType: true, sizeBytes: true, purpose: true, bookingId: true, createdAt: true },
  });
  res.status(201).json({ data: asset });
});

router.get('/:id', authenticate, async (req, res) => {
  const asset = await prisma.fileAsset.findUnique({
    where: { id: String(req.params.id) },
    include: {
      booking: { include: { driver: { select: { userId: true } } } },
      owner: { select: { id: true, driverProfile: { select: { companyId: true } } } },
    },
  });
  if (!asset) throw notFound('File not found');
  const user = req.user!;
  const isAdmin = user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN;
  const isOwner = asset.ownerId === user.id;
  let allowed = isAdmin || isOwner;

  if (!allowed && asset.booking) {
    allowed = canAccessBooking(user, asset.booking);
  }
  if (!allowed && asset.owner.driverProfile?.companyId) {
    const membership = user.companyMemberships.find((m) => m.companyId === asset.owner.driverProfile?.companyId);
    allowed = Boolean(membership && hasCompanyPermission(membership, 'drivers.view'));
  }
  if (!allowed) throw forbidden('You do not have access to this file');

  res.setHeader('Content-Type', asset.mimeType);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(asset.fileName)}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const buffer = await storage.read(asset.storageKey);
  res.send(buffer);
});

export default router;
