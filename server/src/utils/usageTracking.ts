import prisma from '../lib/prisma.js';

export const TRACKING_DISABLED = process.env.USAGE_TRACKING_DISABLED === '1';

export function isUsageTrackingDisabled(): boolean {
  return process.env.USAGE_TRACKING_DISABLED === '1';
}

export interface ActivityQueueItem {
  orgId: string;
  userId: string;
  method: string;
  route: string;
  entityType: string;
  entityId: string | null;
  statusCode: number;
  createdAt?: Date;
}

const MAX_QUEUE_SIZE = 5000;
const FLUSH_BATCH_SIZE = 50;
const FLUSH_INTERVAL_MS = 5000;

const activityQueue: ActivityQueueItem[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;
let maintenanceStarted = false;

export async function flushActivityQueue(): Promise<void> {
  if (flushing || activityQueue.length === 0) return;
  if (isUsageTrackingDisabled()) {
    activityQueue.length = 0;
    return;
  }
  flushing = true;
  const batch = activityQueue.splice(0, FLUSH_BATCH_SIZE);
  try {
    await (prisma as any).activityLog.createMany({
      data: batch.map((row) => ({
        orgId: row.orgId,
        userId: row.userId,
        method: row.method,
        route: row.route,
        entityType: row.entityType,
        entityId: row.entityId,
        statusCode: row.statusCode,
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
      })),
    });
  } catch (err) {
    console.error('[UsageTracking] Failed to flush activityLog batch (dropping batch):', err);
  } finally {
    flushing = false;
  }
}

function ensureFlushTimer(): void {
  if (flushTimer) return;
  flushTimer = setInterval(() => {
    void flushActivityQueue();
  }, FLUSH_INTERVAL_MS);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }
}

export function enqueueActivity(item: ActivityQueueItem): void {
  try {
    if (isUsageTrackingDisabled()) return;
    if (activityQueue.length >= MAX_QUEUE_SIZE) {
      // Cap queue at 5000 by dropping oldest entries
      activityQueue.splice(0, activityQueue.length - MAX_QUEUE_SIZE + 1);
    }
    activityQueue.push(item);
    ensureFlushTimer();
    if (activityQueue.length >= FLUSH_BATCH_SIZE) {
      void flushActivityQueue();
    }
  } catch (err) {
    console.error('[UsageTracking] enqueueActivity error:', err);
  }
}

export function getActivityQueueLength(): number {
  return activityQueue.length;
}

export function clearActivityQueueForTest(): void {
  activityQueue.length = 0;
}

async function runRetentionCleanup(): Promise<void> {
  if (isUsageTrackingDisabled()) return;
  try {
    const now = Date.now();
    const usageCutoff = new Date(now - 90 * 24 * 60 * 60 * 1000);
    const activityCutoff = new Date(now - 365 * 24 * 60 * 60 * 1000);

    try {
      await (prisma as any).usageSession.deleteMany({
        where: { lastSeenAt: { lt: usageCutoff } },
      });
    } catch (err) {
      console.error('[UsageTracking] usageSession retention cleanup failed:', err);
    }

    try {
      await (prisma as any).activityLog.deleteMany({
        where: { createdAt: { lt: activityCutoff } },
      });
    } catch (err) {
      console.error('[UsageTracking] activityLog retention cleanup failed:', err);
    }
  } catch (err) {
    console.error('[UsageTracking] maintenance error:', err);
  }
}

export function startUsageMaintenance(): void {
  if (maintenanceStarted || isUsageTrackingDisabled()) return;
  maintenanceStarted = true;
  try {
    const initialTimer = setTimeout(() => {
      void runRetentionCleanup();
      const dailyTimer = setInterval(() => {
        void runRetentionCleanup();
      }, 24 * 60 * 60 * 1000);
      if (typeof dailyTimer.unref === 'function') {
        dailyTimer.unref();
      }
    }, 60 * 1000);
    if (typeof initialTimer.unref === 'function') {
      initialTimer.unref();
    }
  } catch (err) {
    console.error('[UsageTracking] Failed to schedule maintenance:', err);
  }
}
