import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { getSetting } from '../lib/settings';
import { emitToUser } from '../realtime/emitter';
import { sendSms } from './sms';
import { sendEmail } from './email';
import { maskPhone, normalizePhone } from '../lib/utils';

export interface NotifyInput {
  userId: string;
  title: string;
  body: string;
  type: string;
  data?: Record<string, unknown>;
  sms?: boolean;
  email?: boolean;
  /** Optional explicit destination (defaults to the user's phone/email) */
  phone?: string;
  emailAddress?: string;
  /** Do not reveal the destination in in-app text (OTP use cases) */
  sensitive?: boolean;
}

/**
 * Creates an in-app notification, pushes it over Socket.IO, and optionally sends
 * SMS/email through the configured providers. Notifications never break the main workflow.
 */
export async function notifyUser(input: NotifyInput): Promise<void> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, phone: true, email: true, status: true },
    });
    if (!user) return;

    const inApp = await prisma.notification.create({
      data: {
        userId: user.id,
        title: input.title,
        body: input.body,
        type: input.type,
        channel: 'IN_APP',
        data: (input.data ?? {}) as Prisma.InputJsonValue,
      },
    });
    emitToUser(user.id, 'notification:new', {
      id: inApp.id,
      title: inApp.title,
      body: inApp.body,
      type: inApp.type,
      data: inApp.data,
      createdAt: inApp.createdAt,
    });

    const prefs = await getSetting<Record<string, unknown>>('notification');
    const phone = input.phone ?? user.phone ?? undefined;
    if (input.sms === true || prefs.smsEnabled) {
      if (phone) {
        const smsText = input.sensitive ? input.title : `${input.title}\n${input.body}\n- NexaMove`;
        await sendSms(phone, smsText);
      }
    }
    const email = input.emailAddress ?? user.email ?? undefined;
    if ((input.email || prefs.emailEnabled) && email) {
      await sendEmail(
        email,
        input.title,
        `<div style="font-family:Arial,sans-serif;color:#0b1f3a"><h2 style="margin:0 0 8px">NexaMove</h2><h3>${escapeHtml(input.title)}</h3><p>${escapeHtml(input.body)}</p><p style="color:#64748b;font-size:12px">Nexalink · Nairobi, Kenya</p></div>`,
      );
    }
  } catch (err) {
    console.error('[notify] failed', err);
  }
}

export async function notifyMany(userIds: string[], payload: Omit<NotifyInput, 'userId'>): Promise<void> {
  await Promise.allSettled(userIds.map((userId) => notifyUser({ ...payload, userId })));
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

export { maskPhone, normalizePhone };
