import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { REFRESH_TOKEN_TTL_DAYS } from '../utils/jwt.js';

export const ACCESS_COOKIE_NAME = 'pype_access_token';
export const REFRESH_COOKIE_NAME = 'pype_refresh_token';
export const CSRF_COOKIE_NAME = 'pype_csrf_token';

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function cookieParserMiddleware(req: Request, _res: Response, next: NextFunction): void {
  (req as any).cookies = parseCookieHeader(req.headers.cookie);
  next();
}

export function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string,
  csrfToken: string
): void {
  const isProd = process.env.NODE_ENV === 'production';

  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 1000, // 1 hour
  });

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/api',
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });

  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false, // readable by SPA for X-CSRF-Token double-submit header
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res: Response): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.clearCookie(ACCESS_COOKIE_NAME, { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/' });
  res.clearCookie(REFRESH_COOKIE_NAME, { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/api' });
  res.clearCookie(CSRF_COOKIE_NAME, { httpOnly: false, secure: isProd, sameSite: 'lax', path: '/' });
}

function getAllowedOrigins(): string[] {
  return (process.env.CORS_ORIGIN || process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o !== '' && o !== '*');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection for cookie-authenticated mutating requests.
 * - Requests authenticated via Authorization: Bearer are exempt (not auto-sent by browser).
 * - Pre-auth login endpoint is exempt.
 * - Cookie-authenticated mutating requests must:
 *   1. Have a valid Origin header (if present) in the CORS allowlist, AND
 *   2. Provide X-CSRF-Token matching the pype_csrf_token cookie (double-submit pattern).
 */
export function csrfProtect(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  // Exempt pre-auth login and public registration routes
  const fullPath = `${req.baseUrl || ''}${req.path || ''}`;
  if (fullPath.endsWith('/auth/login') || fullPath.includes('/public/')) {
    next();
    return;
  }

  // Bearer-authenticated requests are not vulnerable to ambient cookie CSRF
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    next();
    return;
  }

  const cookies = ((req as any).cookies || parseCookieHeader(req.headers.cookie)) as Record<string, string>;
  const hasAuthCookie = Boolean(cookies[ACCESS_COOKIE_NAME] || cookies[REFRESH_COOKIE_NAME]);
  if (!hasAuthCookie) {
    next();
    return;
  }

  // 1. Origin check (if Origin header is sent by browser)
  const origin = req.headers.origin;
  if (origin) {
    const allowed = getAllowedOrigins();
    if (!allowed.includes(origin)) {
      res.status(403).json({ success: false, message: 'CSRF check failed: disallowed origin' });
      return;
    }
  }

  // 2. Double-submit CSRF token check
  const cookieToken = cookies[CSRF_COOKIE_NAME] || '';
  const headerToken = String(req.headers['x-csrf-token'] || '');
  if (!cookieToken || !headerToken || !timingSafeEqualStr(cookieToken, headerToken)) {
    res.status(403).json({ success: false, message: 'CSRF token missing or invalid' });
    return;
  }

  next();
}
