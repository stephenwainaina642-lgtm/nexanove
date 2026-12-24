import { Prisma } from '@prisma/client';
import { Request } from 'express';
import { prisma } from './prisma';

interface AuditInput {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  req?: Request;
}

/** Writes an audit log row. Never throws into the request path. */
export async function audit(input: AuditInput): Promise<void> {
  try {
    const ip = input.req?.ip || input.req?.socket?.remoteAddress;
    const userAgent = input.req?.headers['user-agent'];
    await prisma.auditLog.create({
      data: {
        actorId: input.actorId ?? input.req?.user?.id ?? null,
        actorRole: input.actorRole ?? input.req?.user?.role ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
        ip: ip ?? null,
        userAgent: userAgent ?? null,
      },
    });
  } catch (err) {
    console.error('[audit] failed to write audit log', err);
  }
}
