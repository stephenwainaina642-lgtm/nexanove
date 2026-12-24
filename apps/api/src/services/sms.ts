import env from '../config/env';
import { normalizePhone } from '../lib/utils';

export interface DeliveryResult {
  delivered: boolean;
  provider: string;
  detail?: string;
}

/**
 * SMS provider abstraction. Configure SMS_PROVIDER=africastalking|twilio for live delivery.
 * The console provider only logs the message so local development never pretends an SMS was sent.
 */
export async function sendSms(rawPhone: string, message: string): Promise<DeliveryResult> {
  const phone = normalizePhone(rawPhone);
  try {
    if (env.SMS_PROVIDER === 'africastalking' && env.AFRICASTALKING_USERNAME && env.AFRICASTALKING_API_KEY) {
      const body = new URLSearchParams({ username: env.AFRICASTALKING_USERNAME, to: `+${phone}`, message });
      if (env.AFRICASTALKING_SENDER_ID) body.set('from', env.AFRICASTALKING_SENDER_ID);
      const res = await fetch('https://api.africastalking.com/version1/messaging', {
        method: 'POST',
        headers: {
          apiKey: env.AFRICASTALKING_API_KEY,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
      });
      if (!res.ok) return { delivered: false, provider: 'africastalking', detail: `HTTP ${res.status}` };
      const json = (await res.json()) as { SMSMessageData?: { Recipients?: { status: string }[] } };
      const status = json.SMSMessageData?.Recipients?.[0]?.status;
      return { delivered: status === 'Success', provider: 'africastalking', detail: status };
    }

    if (env.SMS_PROVIDER === 'twilio' && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM) {
      const body = new URLSearchParams({ To: `+${phone}`, From: env.TWILIO_FROM, Body: message });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });
      return { delivered: res.ok, provider: 'twilio', detail: res.ok ? 'queued' : `HTTP ${res.status}` };
    }

    console.log(`[sms:console] to=+${phone} message=${message}`);
    return { delivered: false, provider: 'console', detail: 'SMS provider not configured; message logged only' };
  } catch (err) {
    console.error('[sms] send failed', err);
    return { delivered: false, provider: env.SMS_PROVIDER, detail: err instanceof Error ? err.message : 'unknown error' };
  }
}
