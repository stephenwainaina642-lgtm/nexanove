import env, { mpesaB2cConfigured, mpesaConfigured } from '../../config/env';
import { AppError, serviceUnavailable } from '../../lib/errors';

export class MpesaError extends Error {
  code: string;
  raw?: unknown;
  constructor(code: string, message: string, raw?: unknown) {
    super(message);
    this.name = 'MpesaError';
    this.code = code;
    this.raw = raw;
  }
}

const baseUrl = (): string =>
  env.MPESA_BASE_URL || (env.MPESA_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke');

let tokenCache: { token: string; expiresAt: number; key: string } | null = null;

/** East Africa Time timestamp in YYYYMMDDHHmmss used by Daraja. */
export function mpesaTimestamp(date = new Date()): string {
  const eat = new Date(date.getTime() + 3 * 3600_000);
  return eat.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
}

export async function getMpesaAccessToken(): Promise<string> {
  if (!mpesaConfigured()) throw serviceUnavailable('M-Pesa Daraja is not configured');
  const cacheKey = `${env.MPESA_ENV}:${env.MPESA_CONSUMER_KEY}`;
  if (tokenCache && tokenCache.key === cacheKey && tokenCache.expiresAt > Date.now() + 30_000) return tokenCache.token;
  const auth = Buffer.from(`${env.MPESA_CONSUMER_KEY}:${env.MPESA_CONSUMER_SECRET}`).toString('base64');
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new MpesaError('MPESA_NETWORK', `Could not reach M-Pesa: ${err instanceof Error ? err.message : 'network error'}`);
  }
  const text = await res.text();
  if (!res.ok) throw new MpesaError('MPESA_AUTH_FAILED', `M-Pesa authentication failed (HTTP ${res.status})`, text);
  let json: { access_token?: string; expires_in?: string } = {};
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    throw new MpesaError('MPESA_AUTH_INVALID', 'M-Pesa returned an invalid authentication response', text);
  }
  if (!json.access_token) throw new MpesaError('MPESA_AUTH_FAILED', 'M-Pesa did not return an access token', json);
  const ttl = Math.max(60, Number(json.expires_in || 3599));
  tokenCache = { token: json.access_token, expiresAt: Date.now() + ttl * 1000, key: cacheKey };
  return json.access_token;
}

export interface StkPushInput {
  phone: string;
  amount: number;
  accountReference: string;
  transactionDesc: string;
  callbackUrl?: string;
}

export interface StkPushResult {
  merchantRequestId: string;
  checkoutRequestId: string;
  customerMessage: string;
  raw: Record<string, unknown>;
}

/** Initiates an M-Pesa STK Push (Lipa na M-Pesa Online). */
export async function stkPush(input: StkPushInput): Promise<StkPushResult> {
  if (!mpesaConfigured()) throw serviceUnavailable('M-Pesa Daraja is not configured');
  const token = await getMpesaAccessToken();
  const timestamp = mpesaTimestamp();
  const password = Buffer.from(`${env.MPESA_SHORTCODE}${env.MPESA_PASSKEY}${timestamp}`).toString('base64');
  const payload = {
    BusinessShortCode: env.MPESA_SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: Math.round(input.amount),
    PartyA: input.phone,
    PartyB: env.MPESA_SHORTCODE,
    PhoneNumber: input.phone,
    CallBackURL: input.callbackUrl || env.MPESA_CALLBACK_URL,
    AccountReference: input.accountReference.slice(0, 12),
    TransactionDesc: input.transactionDesc.slice(0, 13),
  };
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new MpesaError('MPESA_NETWORK', `Could not reach M-Pesa: ${err instanceof Error ? err.message : 'network error'}`);
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new MpesaError('MPESA_INVALID_RESPONSE', `M-Pesa returned an invalid STK response (HTTP ${res.status})`, text);
  }
  const responseCode = String(json.ResponseCode ?? '');
  if (!res.ok || responseCode !== '0' || !json.CheckoutRequestID) {
    throw new MpesaError(
      'MPESA_STK_REJECTED',
      String(json.errorMessage || json.ResponseDescription || json.CustomerMessage || `STK Push failed (HTTP ${res.status})`),
      json,
    );
  }
  return {
    merchantRequestId: String(json.MerchantRequestID),
    checkoutRequestId: String(json.CheckoutRequestID),
    customerMessage: String(json.CustomerMessage ?? 'Enter your M-Pesa PIN to complete payment'),
    raw: json,
  };
}

export interface StkQueryResult {
  resultCode: number;
  resultDesc: string;
  receiptNumber?: string;
  amount?: number;
  phoneNumber?: string;
  raw: Record<string, unknown>;
}

function extractItems(metadata: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const items = (metadata as { Item?: { Name?: string; Value?: unknown }[] } | undefined)?.Item;
  if (Array.isArray(items)) for (const item of items) if (item?.Name) out[item.Name] = item.Value;
  return out;
}

/** Queries the status of an STK Push. Used for server-side verification of callbacks and reconciliation. */
export async function stkQuery(checkoutRequestId: string): Promise<StkQueryResult> {
  if (!mpesaConfigured()) throw serviceUnavailable('M-Pesa Daraja is not configured');
  const token = await getMpesaAccessToken();
  const timestamp = mpesaTimestamp();
  const password = Buffer.from(`${env.MPESA_SHORTCODE}${env.MPESA_PASSKEY}${timestamp}`).toString('base64');
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/mpesa/stkpushquery/v1/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        BusinessShortCode: env.MPESA_SHORTCODE,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new MpesaError('MPESA_NETWORK', `Could not reach M-Pesa: ${err instanceof Error ? err.message : 'network error'}`);
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new MpesaError('MPESA_INVALID_RESPONSE', `M-Pesa returned an invalid query response (HTTP ${res.status})`, text);
  }
  // ResultCode is returned as a string by Daraja. Error responses may use errorCode/errorMessage.
  if (json.ResultCode === undefined) {
    // A "transaction still being processed" style response has no ResultCode yet; treat as pending, not failure.
    return { resultCode: -1, resultDesc: String(json.ResultDesc || json.errorMessage || 'Payment is still being processed'), raw: json };
  }
  const items = extractItems(json.CallbackMetadata);
  return {
    resultCode: Number(json.ResultCode),
    resultDesc: String(json.ResultDesc ?? ''),
    receiptNumber: items.MpesaReceiptNumber ? String(items.MpesaReceiptNumber) : json.MpesaReceiptNumber ? String(json.MpesaReceiptNumber) : undefined,
    amount: items.Amount !== undefined ? Number(items.Amount) : json.Amount !== undefined ? Number(json.Amount) : undefined,
    phoneNumber: items.PhoneNumber !== undefined ? String(items.PhoneNumber) : undefined,
    raw: json,
  };
}

export interface ParsedStkCallback {
  merchantRequestId?: string;
  checkoutRequestId?: string;
  resultCode: number;
  resultDesc: string;
  receiptNumber?: string;
  amount?: number;
  phoneNumber?: string;
}

export function parseStkCallback(body: unknown): ParsedStkCallback | null {
  const callback = (body as { Body?: { stkCallback?: Record<string, unknown> } } | null)?.Body?.stkCallback;
  if (!callback || !callback.CheckoutRequestID) return null;
  const items = extractItems(callback.CallbackMetadata);
  return {
    merchantRequestId: callback.MerchantRequestID ? String(callback.MerchantRequestID) : undefined,
    checkoutRequestId: String(callback.CheckoutRequestID),
    resultCode: Number(callback.ResultCode ?? -1),
    resultDesc: String(callback.ResultDesc ?? ''),
    receiptNumber: items.MpesaReceiptNumber ? String(items.MpesaReceiptNumber) : undefined,
    amount: items.Amount !== undefined ? Number(items.Amount) : undefined,
    phoneNumber: items.PhoneNumber !== undefined ? String(items.PhoneNumber) : undefined,
  };
}

export interface B2cInput {
  phone: string;
  amount: number;
  remarks: string;
  occasion?: string;
  resultUrl?: string;
  timeoutUrl?: string;
}

export interface B2cResult {
  conversationId: string;
  originatorConversationId: string;
  raw: Record<string, unknown>;
}

/** Initiates an M-Pesa B2C payout. Requires B2C credentials (separate from STK credentials). */
export async function b2cPayment(input: B2cInput): Promise<B2cResult> {
  if (!mpesaB2cConfigured()) throw serviceUnavailable('M-Pesa B2C payouts are not configured');
  const token = await getMpesaAccessToken();
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/mpesa/b2c/v1/paymentrequest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        OriginatorConversationID: `NXM-${Date.now()}`,
        InitiatorName: env.MPESA_B2C_INITIATOR_NAME,
        SecurityCredential: env.MPESA_B2C_SECURITY_CREDENTIAL,
        CommandID: env.MPESA_B2C_COMMAND_ID,
        Amount: Math.round(input.amount),
        PartyA: env.MPESA_B2C_SHORTCODE,
        PartyB: input.phone,
        Remarks: input.remarks.slice(0, 100),
        Occasion: (input.occasion || 'NexaMove payout').slice(0, 100),
        QueueTimeOutURL: input.timeoutUrl || env.MPESA_B2C_TIMEOUT_URL,
        ResultURL: input.resultUrl || env.MPESA_B2C_RESULT_URL,
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new MpesaError('MPESA_NETWORK', `Could not reach M-Pesa: ${err instanceof Error ? err.message : 'network error'}`);
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new MpesaError('MPESA_INVALID_RESPONSE', `M-Pesa returned an invalid B2C response (HTTP ${res.status})`, text);
  }
  if (!res.ok || String(json.ResponseCode ?? '') !== '0') {
    throw new MpesaError('MPESA_B2C_REJECTED', String(json.errorMessage || json.ResponseDescription || 'B2C request failed'), json);
  }
  return { conversationId: String(json.ConversationID ?? ''), originatorConversationId: String(json.OriginatorConversationID ?? ''), raw: json };
}

export interface ParsedB2CResult {
  originatorConversationId?: string;
  conversationId?: string;
  resultCode: number;
  resultDesc: string;
  transactionId?: string;
  amount?: number;
  phoneNumber?: string;
}

export function parseB2CResult(body: unknown): ParsedB2CResult | null {
  const result = (body as { Result?: Record<string, unknown> } | null)?.Result;
  if (!result) return null;
  const params = extractItems(result.ResultParameters);
  return {
    originatorConversationId: result.OriginatorConversationID ? String(result.OriginatorConversationID) : undefined,
    conversationId: result.ConversationID ? String(result.ConversationID) : undefined,
    resultCode: Number(result.ResultCode ?? -1),
    resultDesc: String(result.ResultDesc ?? ''),
    transactionId: result.TransactionID ? String(result.TransactionID) : params.TransactionID ? String(params.TransactionID) : undefined,
    amount: params.TransactionAmount !== undefined ? Number(params.TransactionAmount) : undefined,
    phoneNumber: params.ReceiverPartyPublicName ? String(params.ReceiverPartyPublicName) : undefined,
  };
}

export { mpesaConfigured, mpesaB2cConfigured };
