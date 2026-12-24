import { Role } from '@prisma/client';
import env from '../config/env';
import { prisma } from '../lib/prisma';
import { AuthUser } from '../middleware/auth';
import { runDispatchTick } from './dispatch';
import { autoOfflineInactiveDrivers } from './tracking';
import { mpesaConfigured, reconcileMpesaPayment } from './payment';

let timer: NodeJS.Timeout | null = null;
let running = false;
const state = { startedAt: null as Date | null, ticks: 0, lastTickAt: null as Date | null, lastResult: null as Record<string, unknown> | null, lastError: null as string | null };

const systemActor: AuthUser = {
  id: 'system-reconciler',
  role: Role.SUPER_ADMIN,
  status: 'ACTIVE',
  firstName: 'System',
  lastName: 'Scheduler',
  email: null,
  phone: null,
  driverProfile: null,
  companyMemberships: [],
};

/**
 * Reconciles M-Pesa payments stuck in PROCESSING. If Safaricom's callback never arrives
 * (network issues, downtime), the scheduler queries Daraja and finalises the payment.
 */
async function reconcileStuckPayments(): Promise<number> {
  if (!mpesaConfigured()) return 0;
  const cutoff = new Date(Date.now() - 90_000);
  const stuck = await prisma.payment.findMany({
    where: { method: 'MPESA', status: 'PROCESSING', checkoutRequestId: { not: null }, updatedAt: { lt: cutoff } },
    orderBy: { updatedAt: 'asc' },
    take: 10,
    select: { id: true, updatedAt: true },
  });
  let reconciled = 0;
  for (const payment of stuck) {
    // Do not hammer Daraja for very fresh or very old attempts; retry up to 30 minutes after creation.
    if (Date.now() - payment.updatedAt.getTime() > 30 * 60_000) continue;
    try {
      const result = await reconcileMpesaPayment(systemActor, payment.id);
      if (result.reconciled) reconciled += 1;
    } catch (err) {
      console.warn('[scheduler] payment reconciliation failed', payment.id, err instanceof Error ? err.message : err);
    }
  }
  return reconciled;
}

export async function runSchedulerTick(): Promise<Record<string, unknown>> {
  if (running) return { skipped: true };
  running = true;
  try {
    const dispatch = await runDispatchTick();
    const offline = await autoOfflineInactiveDrivers(env.DRIVER_INACTIVITY_MINUTES);
    const reconciled = await reconcileStuckPayments();
    const result = { expiredOffers: dispatch.expired, dispatched: dispatch.dispatched, driversMarkedOffline: offline, paymentsReconciled: reconciled };
    state.ticks += 1;
    state.lastTickAt = new Date();
    state.lastResult = result;
    state.lastError = null;
    return result;
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    console.error('[scheduler] tick failed', err);
    return { error: state.lastError };
  } finally {
    running = false;
  }
}

export function startScheduler(): void {
  if (timer || env.isTest) return;
  state.startedAt = new Date();
  console.log(`[scheduler] started (interval ${env.SCHEDULER_INTERVAL_MS}ms)`);
  setTimeout(() => void runSchedulerTick(), 2000).unref();
  timer = setInterval(() => void runSchedulerTick(), env.SCHEDULER_INTERVAL_MS);
  timer.unref?.();
}

export function stopScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function getSchedulerState() {
  return { ...state, intervalMs: env.SCHEDULER_INTERVAL_MS, active: Boolean(timer) };
}
