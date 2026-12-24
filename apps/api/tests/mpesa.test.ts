import http from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  api,
  createBooking,
  createDriver,
  createUser,
  prisma,
  resetDatabase,
  seedBasics,
  startTestServer,
  stopTestServer,
  waitForOffer,
} from './helpers';

/**
 * M-Pesa tests use a local mock of the Daraja API (env.MPESA_BASE_URL points here).
 * The production M-Pesa client code is exercised end-to-end over HTTP:
 * OAuth token -> STK Push -> callback -> STK Query verification.
 */

let mock: http.Server;
let stkCounter = 0;
const stkRequests: any[] = [];
const queryResults = new Map<string, Record<string, unknown>>();
let queryCalls = 0;

function sendJson(res: http.ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function successQuery(checkoutRequestId: string, amount: number, receipt = 'QKJ1234567', phone = '254712000001') {
  queryResults.set(checkoutRequestId, {
    ResponseCode: '0',
    ResultCode: '0',
    ResultDesc: 'The service request is processed successfully.',
    CheckoutRequestID: checkoutRequestId,
    CallbackMetadata: {
      Item: [
        { Name: 'Amount', Value: amount },
        { Name: 'MpesaReceiptNumber', Value: receipt },
        { Name: 'PhoneNumber', Value: phone },
      ],
    },
  });
}

function callbackBody(checkoutRequestId: string, opts: { resultCode?: number; amount?: number; receipt?: string; merchantId?: string } = {}) {
  const resultCode = opts.resultCode ?? 0;
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: opts.merchantId ?? 'MR-TEST-1',
        CheckoutRequestID: checkoutRequestId,
        ResultCode: resultCode,
        ResultDesc: resultCode === 0 ? 'The process has been successfully completed.' : 'The request was cancelled by the user.',
        ...(resultCode === 0
          ? {
              CallbackMetadata: {
                Item: [
                  { Name: 'Amount', Value: opts.amount ?? 1 },
                  { Name: 'MpesaReceiptNumber', Value: opts.receipt ?? 'CALLBACKFAKE1' },
                  { Name: 'PhoneNumber', Value: 254712000001 },
                ],
              },
            }
          : {}),
      },
    },
  };
}

describe('M-Pesa payments (mocked Daraja API)', () => {
  beforeAll(async () => {
    await startTestServer();
    mock = http.createServer(async (req, res) => {
      const url = req.url ?? '';
      if (url.startsWith('/oauth/v1/generate')) {
        return sendJson(res, { access_token: 'mock-access-token', expires_in: '3599' });
      }
      if (url.startsWith('/mpesa/stkpush/v1/processrequest')) {
        const body = await readBody(req);
        stkRequests.push(body);
        const checkoutRequestId = `ws_CO_TEST${++stkCounter}`;
        return sendJson(res, {
          MerchantRequestID: `MR-TEST-${stkCounter}`,
          CheckoutRequestID: checkoutRequestId,
          ResponseCode: '0',
          ResponseDescription: 'Success. Request accepted for processing',
          CustomerMessage: 'Success. Request accepted for processing',
        });
      }
      if (url.startsWith('/mpesa/stkpushquery/v1/query')) {
        const body = await readBody(req);
        queryCalls += 1;
        const result = queryResults.get(body.CheckoutRequestID);
        if (!result) return sendJson(res, { ResponseCode: '1', errorCode: '500.001.1001', errorMessage: 'Transaction not found' });
        return sendJson(res, result);
      }
      return sendJson(res, { errorMessage: 'not found' }, 404);
    });
    await new Promise<void>((resolve) => mock.listen(4599, '127.0.0.1', resolve));
    const addr = mock.address() as AddressInfo;
    if (addr.port !== 4599) throw new Error('Mock Daraja server did not bind to the configured test port');
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => mock.close(() => resolve()));
    await stopTestServer();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
    await seedBasics();
    queryResults.clear();
    stkRequests.length = 0;
    queryCalls = 0;
  });

  it('initiates an STK push, then activates the booking only after the callback is verified by STK Query', async () => {
    const customer = await createUser({ firstName: 'Mpesa', lastName: 'Payer' });
    const driver = await createDriver({ lat: -1.2622, lng: 36.8065 });

    const { booking, payment, quote } = await createBooking(customer, { paymentMethod: 'MPESA', mpesaPhone: '0712000001' });
    expect(booking.status).toBe('PENDING_CONFIRMATION');
    expect(booking.paymentStatus).toBe('PENDING');
    expect(payment.status).toBe('PROCESSING');
    expect(payment.checkoutRequestId).toMatch(/^ws_CO_TEST\d+$/);
    expect(payment.phoneNumber).toBe('254712000001');

    // The outgoing STK request used the server-side booking amount and normalised phone number.
    expect(stkRequests.length).toBe(1);
    expect(stkRequests[0].Amount).toBe(Math.round(quote.total));
    expect(stkRequests[0].PhoneNumber).toBe('254712000001');
    // Daraja limits AccountReference to 12 characters; the full reference lives on the booking.
    expect(stkRequests[0].AccountReference).toBe(booking.reference.slice(0, 12));
    expect(stkRequests[0].BusinessShortCode).toBe('174379');

    // No dispatch happens until payment is confirmed.
    await new Promise((r) => setTimeout(r, 400));
    expect(await prisma.dispatchOffer.count({ where: { bookingId: booking.id } })).toBe(0);

    // Configure the authoritative Daraja STK Query response.
    successQuery(payment.checkoutRequestId, Math.round(quote.total), 'QKJ9876543');

    const merchantId = (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).merchantRequestId!;
    expect(merchantId).toMatch(/^MR-TEST-/);
    const cb = await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody(payment.checkoutRequestId, { amount: Math.round(quote.total), receipt: 'CALLBACKIGNORED', merchantId }) });
    expect(cb.status).toBe(200);
    expect(cb.body.ResultCode).toBe(0);
    expect(queryCalls).toBeGreaterThanOrEqual(1);

    const paymentRow = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(paymentRow.status).toBe('SUCCEEDED');
    // Receipt comes from the verified query, not from the callback body.
    expect(paymentRow.receiptNumber).toBe('QKJ9876543');
    expect(paymentRow.verifiedAt).not.toBeNull();

    const bookingRow = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(bookingRow.status).toBe('SEARCHING_FOR_DRIVER');
    expect(bookingRow.paymentStatus).toBe('SUCCEEDED');
    // nextDispatchAt is set by activateBookingAfterPayment; if somehow null (rare), wait briefly for dispatch to schedule.
    expect(bookingRow.nextDispatchAt).not.toBeNull() || await new Promise((r) => setTimeout(r, 800));

    // Verified payment triggers dispatch to the online driver.
    const offer = await waitForOffer(booking.id);
    expect(offer.driverId).toBe(driver.driverId);

    // Replaying the callback is idempotent and creates no duplicate ledger entries.
    const replay = await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody(payment.checkoutRequestId, { merchantId }) });
    expect(replay.status).toBe(200);
    expect(await prisma.dispatchOffer.count({ where: { bookingId: booking.id } })).toBe(1);
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id, toStatus: 'SEARCHING_FOR_DRIVER' } })).toBe(1);

    // Payment status history records the full lifecycle.
    const history = await prisma.paymentStatusHistory.findMany({ where: { paymentId: payment.id }, orderBy: { createdAt: 'asc' } });
    expect(history.map((h) => h.status)).toEqual(expect.arrayContaining(['PENDING', 'PROCESSING', 'SUCCEEDED']));
  });

  it('rejects a forged success callback when Daraja STK Query reports failure', async () => {
    const customer = await createUser();
    await createDriver();
    const { booking, payment } = await createBooking(customer, { paymentMethod: 'MPESA', mpesaPhone: '0712000001' });
    const checkoutId = payment.checkoutRequestId as string;

    // Daraja says the customer cancelled / never paid, even though the callback claims success.
    queryResults.set(checkoutId, { ResponseCode: '0', ResultCode: '1032', ResultDesc: 'Request cancelled by user' });
    const merchantId = (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).merchantRequestId!;
    const cb = await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody(checkoutId, { receipt: 'FAKERECEIPT', merchantId }) });
    expect(cb.status).toBe(200);

    const paymentRow = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(paymentRow.status).toBe('FAILED');
    expect(paymentRow.receiptNumber).toBeNull();
    const bookingRow = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(bookingRow.status).toBe('PENDING_CONFIRMATION');
    expect(bookingRow.paymentStatus).toBe('PENDING');
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.dispatchOffer.count({ where: { bookingId: booking.id } })).toBe(0);
  });

  it('rejects a payment when the verified amount does not match the booking total', async () => {
    const customer = await createUser();
    const { booking, payment, quote } = await createBooking(customer, { paymentMethod: 'MPESA', mpesaPhone: '0712000001' });
    const checkoutId = payment.checkoutRequestId as string;
    successQuery(checkoutId, Math.round(quote.total) - 100);
    const merchantId = (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).merchantRequestId!;
    await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody(checkoutId, { merchantId }) });

    const paymentRow = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(paymentRow.status).toBe('FAILED');
    expect(paymentRow.failureReason).toMatch(/does not match/i);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('PENDING_CONFIRMATION');
  });

  it('marks a failed STK attempt, allows a retry and reconciles a pending payment via STK Query', async () => {
    const customer = await createUser();
    const otherCustomer = await createUser();
    await createDriver();
    const { booking, payment, quote } = await createBooking(customer, { paymentMethod: 'MPESA', mpesaPhone: '0712000001' });

    // Customer cancels the first prompt.
    const merchantId = (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).merchantRequestId!;
    await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody(payment.checkoutRequestId, { resultCode: 1032, merchantId }) });
    const failed = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(failed.status).toBe('FAILED');
    expect(failed.failureReason).toMatch(/cancelled/i);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('PENDING_CONFIRMATION');

    // Retry from the booking page: a new payment attempt with a fresh CheckoutRequestID.
    const retry = await api('POST', '/api/v1/payments/mpesa/stkpush', { token: customer.token, body: { bookingId: booking.id, phone: '0712000001' } });
    expect(retry.status).toBe(200);
    expect(retry.data.payment.status).toBe('PROCESSING');
    expect(retry.data.payment.id).not.toBe(payment.id);
    const second = await prisma.payment.findUniqueOrThrow({ where: { id: retry.data.payment.id } });
    expect(second.checkoutRequestId).not.toBe(payment.checkoutRequestId);

    // An unrelated user cannot reconcile or read this payment.
    expect((await api('POST', `/api/v1/payments/${second.id}/reconcile`, { token: otherCustomer.token })).status).toBe(403);
    expect((await api('GET', `/api/v1/payments/${second.id}`, { token: otherCustomer.token })).status).toBe(403);
    expect((await api('GET', `/api/v1/payments/${second.id}`, { token: customer.token })).status).toBe(200);

    // STK Query now confirms the payment (the callback was lost/delayed).
    successQuery(second.checkoutRequestId!, Math.round(quote.total), 'QKJ5555555');
    const reconciled = await api('POST', `/api/v1/payments/${second.id}/reconcile`, { token: customer.token });
    expect(reconciled.status).toBe(200);
    expect(reconciled.data.reconciled).toBe(true);
    expect(reconciled.data.status).toBe('SUCCEEDED');
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: second.id } })).receiptNumber).toBe('QKJ5555555');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('SEARCHING_FOR_DRIVER');

    // Reconciling again is a no-op.
    const again = await api('POST', `/api/v1/payments/${second.id}/reconcile`, { token: customer.token });
    expect(again.status).toBe(200);
    expect(again.data.reconciled).toBe(false);
  });

  it('keeps the booking pending when Daraja reports the transaction is still processing', async () => {
    const customer = await createUser();
    const { booking, payment, quote } = await createBooking(customer, { paymentMethod: 'MPESA', mpesaPhone: '0712000001' });
    // No ResultCode in the query response means "still processing".
    queryResults.set(payment.checkoutRequestId, { ResponseCode: '0', ResultDesc: 'The transaction is being processed' });
    const merchantId = (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).merchantRequestId!;
    await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody(payment.checkoutRequestId, { merchantId }) });
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PROCESSING');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('PENDING_CONFIRMATION');

    // Reconciling while still processing does not activate the booking.
    const rec = await api('POST', `/api/v1/payments/${payment.id}/reconcile`, { token: customer.token });
    expect(rec.status).toBe(200);
    expect(rec.data.reconciled).toBe(false);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('PENDING_CONFIRMATION');

    // Later the query succeeds, and reconciliation finishes the job.
    successQuery(payment.checkoutRequestId!, Math.round(quote.total), 'QKJ7777777');
    const done = await api('POST', `/api/v1/payments/${payment.id}/reconcile`, { token: customer.token });
    expect(done.data.reconciled).toBe(true);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('SEARCHING_FOR_DRIVER');
  });

  it('rejects malformed and unknown callbacks without changing any state', async () => {
    const customer = await createUser();
    const { booking, payment } = await createBooking(customer, { paymentMethod: 'MPESA', mpesaPhone: '0712000001' });

    expect((await api('POST', '/api/v1/payments/mpesa/callback', { body: { nonsense: true } })).status).toBe(200);
    expect((await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody('ws_CO_UNKNOWN') })).status).toBe(200);
    // A callback with the right CheckoutRequestID but a wrong MerchantRequestID is ignored.
    await api('POST', '/api/v1/payments/mpesa/callback', { body: callbackBody(payment.checkoutRequestId!, { merchantId: 'MR-SOMEONE-ELSE' }) });

    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PROCESSING');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('PENDING_CONFIRMATION');
    expect(queryCalls).toBe(0);
  });
});
