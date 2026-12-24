import { Prisma, PrismaClient } from '@prisma/client';
import env from '../config/env';

const globalForPrisma = globalThis as unknown as { __nexamovePrisma?: PrismaClient };

export const prisma =
  globalForPrisma.__nexamovePrisma ??
  new PrismaClient({
    log: env.isProduction ? ['error'] : ['error', 'warn'],
  });

if (!env.isProduction) globalForPrisma.__nexamovePrisma = prisma;

// Serialize Decimal columns as JSON numbers so API responses are consistent (money and coordinates).
(Prisma.Decimal.prototype as unknown as { toJSON: () => number }).toJSON = function toJSON(this: Prisma.Decimal): number {
  return this.toNumber();
};

export type Tx = Prisma.TransactionClient | PrismaClient;
