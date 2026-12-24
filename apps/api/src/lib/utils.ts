import crypto from 'crypto';
import { Prisma } from '@prisma/client';

export const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
export const round4 = (value: number): number => Math.round((value + Number.EPSILON) * 10000) / 10000;

export const dec = (value: Prisma.Decimal | number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  return Number(value);
};

export const D = (value: number): Prisma.Decimal => new Prisma.Decimal(round2(value));

export const generateReference = (prefix: string, bytes = 4): string => {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const random = crypto.randomBytes(bytes).toString('hex').toUpperCase().slice(0, bytes * 2);
  return `${prefix}-${stamp}${random}`;
};

export const generateNumericCode = (digits = 6): string => {
  let out = '';
  for (let i = 0; i < digits; i += 1) out += crypto.randomInt(0, 10).toString();
  return out;
};

export const generateToken = (bytes = 48): string => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');
export const hmac = (value: string, secret: string): string => crypto.createHmac('sha256', secret).update(value).digest('hex');

export const normalizePhone = (raw: string): string => {
  let phone = raw.replace(/[\s\-()]/g, '');
  if (phone.startsWith('+')) phone = phone.slice(1);
  if (phone.startsWith('0')) phone = `254${phone.slice(1)}`;
  if (/^[17]\d{8}$/.test(phone)) phone = `254${phone}`;
  return phone;
};

export const isValidKenyanPhone = (phone: string): boolean => /^254[17]\d{8}$/.test(phone);

export const maskPhone = (phone: string | null | undefined): string | null => {
  if (!phone) return null;
  if (phone.length < 6) return '****';
  return `${phone.slice(0, 4)}***${phone.slice(-3)}`;
};

export const slugify = (value: string): string =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

export const pick = <T extends Record<string, unknown>, K extends keyof T>(obj: T, keys: K[]): Pick<T, K> => {
  const out = {} as Pick<T, K>;
  for (const key of keys) if (key in obj) out[key] = obj[key];
  return out;
};

export const startOfDay = (date: Date): Date => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
};

export const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * 86_400_000);

export const addMinutes = (date: Date, minutes: number): Date => new Date(date.getTime() + minutes * 60_000);

export const csvEscape = (value: unknown): string => {
  const str = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
};

export const toCsv = (headers: string[], rows: unknown[][]): string =>
  [headers.map(csvEscape).join(','), ...rows.map((row) => row.map(csvEscape).join(','))].join('\r\n');
