import express, { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

// GET /api/v1/health — liveness check (no auth, no DB dependency, no versions/hostnames/secrets)
router.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// GET /api/v1/health/ready — readiness check (verifies DB with SELECT 1; returns 503 if unavailable)
router.get('/ready', async (_req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      status: 'ready',
      database: 'ok',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('health_ready_failed', {
      reason: err instanceof Error ? err.name : 'database_error',
    });
    res.status(503).json({
      status: 'unavailable',
      database: 'error',
      timestamp: new Date().toISOString(),
    });
  }
});

export default router;
