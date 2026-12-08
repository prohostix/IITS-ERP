import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.js';
import { enqueueActivity, isUsageTrackingDisabled } from '../utils/usageTracking.js';

const TRACKED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const EXCLUDED_PREFIXES = [
  '/api/v1/auth',
  '/api/v1/usage',
  '/api/v1/health',
  '/api/v1/performance',
  '/uploads',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS_RE = /^\d+$/;
const LONG_TOKEN_RE = /^[A-Za-z0-9._-]{20,}$/;

export function normaliseActivityPath(originalUrl: string): {
  normalisedPath: string;
  entityType: string;
  entityId: string | null;
} {
  const withoutQuery = (originalUrl || '').split('?')[0].split('#')[0];
  const stripped = withoutQuery.replace(/^\/api\/v\d+/i, '') || '/';
  const rawSegments = stripped.split('/').filter(Boolean);

  let entityId: string | null = null;
  const normSegments: string[] = [];
  const staticSegments: string[] = [];

  for (const seg of rawSegments) {
    if (UUID_RE.test(seg)) {
      if (!entityId) entityId = seg;
      normSegments.push(':id');
    } else if (DIGITS_RE.test(seg) || LONG_TOKEN_RE.test(seg)) {
      normSegments.push(':id');
    } else {
      normSegments.push(seg);
      if (staticSegments.length < 3) {
        staticSegments.push(seg);
      }
    }
  }

  return {
    normalisedPath: '/' + normSegments.join('/'),
    entityType: staticSegments.join('/') || 'root',
    entityId,
  };
}

export function activityLogger(req: AuthRequest, res: Response, next: NextFunction): void {
  try {
    res.on('finish', () => {
      try {
        if (isUsageTrackingDisabled()) return;

        const method = String(req.method || '').toUpperCase();
        if (!TRACKED_METHODS.has(method)) return;

        const statusCode = res.statusCode;
        if (statusCode < 200 || statusCode > 299) return;

        const userId = req.user?.id;
        const orgId = req.user?.organizationId;
        if (!userId || !orgId) return;

        const rawPath = String(req.originalUrl || req.url || '').split('?')[0];
        for (const prefix of EXCLUDED_PREFIXES) {
          if (rawPath === prefix || rawPath.startsWith(`${prefix}/`)) {
            return;
          }
        }

        const { normalisedPath, entityType, entityId } = normaliseActivityPath(rawPath);
        const route = `${method} ${normalisedPath}`.slice(0, 160);

        enqueueActivity({
          orgId: String(orgId),
          userId: String(userId),
          method,
          route,
          entityType,
          entityId,
          statusCode,
          createdAt: new Date(),
        });
      } catch (err) {
        console.error('[ActivityLogger] finish handler error:', err);
      }
    });
  } catch (err) {
    console.error('[ActivityLogger] attach error:', err);
  }
  next();
}
