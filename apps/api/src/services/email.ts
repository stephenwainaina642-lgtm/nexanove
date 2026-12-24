import nodemailer from 'nodemailer';
import env from '../config/env';
import type { DeliveryResult } from './sms';

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (!env.SMTP_HOST) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
}

/** Email abstraction using SMTP. Falls back to logging when SMTP is not configured. */
export async function sendEmail(to: string, subject: string, html: string, text?: string): Promise<DeliveryResult> {
  try {
    const tx = getTransporter();
    if (!tx) {
      console.log(`[email:console] to=${to} subject=${subject}`);
      return { delivered: false, provider: 'console', detail: 'SMTP not configured; email logged only' };
    }
    const info = await tx.sendMail({ from: env.EMAIL_FROM, to, subject, html, text: text ?? html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() });
    return { delivered: Boolean(info.accepted?.length), provider: 'smtp', detail: info.messageId };
  } catch (err) {
    console.error('[email] send failed', err);
    return { delivered: false, provider: 'smtp', detail: err instanceof Error ? err.message : 'unknown error' };
  }
}
