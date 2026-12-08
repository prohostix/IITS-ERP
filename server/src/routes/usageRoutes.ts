import express, { Response } from 'express';
import { z } from 'zod';
import { protect, AuthRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import prisma from '../lib/prisma.js';
import { isUsageTrackingDisabled } from '../utils/usageTracking.js';

const router = express.Router();

const usagePingSchema = z
  .object({
    sessionKey: z
      .string()
      .min(8)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/),
    page: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z0-9_-]+$/),
    activeSeconds: z.number().int().min(0).max(120),
  })
  .strict();

const THROTTLE_WINDOW_MS = 20 * 1000;
const lastPingMap = new Map<string, number>();

const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - THROTTLE_WINDOW_MS * 3;
  for (const [k, ts] of lastPingMap.entries()) {
    if (ts < cutoff) lastPingMap.delete(k);
  }
}, 60 * 1000);
if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

export function clearUsagePingThrottle(): void {
  lastPingMap.clear();
}

router.post(
  '/ping',
  protect,
  validateBody(usagePingSchema),
  async (req: AuthRequest, res: Response) => {
    try {
      if (isUsageTrackingDisabled() || !req.user?.id || !req.user?.organizationId) {
        res.status(204).end();
        return;
      }

      const { sessionKey, page, activeSeconds } = req.body as z.infer<typeof usagePingSchema>;
      const userId = String(req.user.id);
      const orgId = String(req.user.organizationId);
      const throttleKey = `${userId}:${sessionKey}:${page}`;
      const nowMs = Date.now();
      const prevMs = lastPingMap.get(throttleKey);

      if (prevMs !== undefined && nowMs - prevMs < THROTTLE_WINDOW_MS) {
        res.status(204).end();
        return;
      }
      lastPingMap.set(throttleKey, nowMs);

      const now = new Date(nowMs);
      await (prisma as any).usageSession.upsert({
        where: {
          userId_sessionKey_page: {
            userId,
            sessionKey,
            page,
          },
        },
        create: {
          orgId,
          userId,
          sessionKey,
          page,
          firstSeenAt: now,
          lastSeenAt: now,
          activeSeconds,
          pings: 1,
        },
        update: {
          activeSeconds: { increment: activeSeconds },
          pings: { increment: 1 },
          lastSeenAt: now,
        },
      });
    } catch (err) {
      console.error('[UsagePing] Failed to record usage ping:', err);
    }

    res.status(204).end();
  }
);

export default router;
