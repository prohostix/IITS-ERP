import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer } from 'node:http';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'stage4-test-jwt-secret-key-at-least-32-chars-long';
process.env.CORS_ORIGIN = 'http://localhost:5173';

import prisma from '../dist/lib/prisma.js';
import { assertJwtConfig, hashRefreshToken } from '../dist/utils/jwt.js';
import { cookieParserMiddleware, csrfProtect, ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME, CSRF_COOKIE_NAME } from '../dist/middleware/cookiesAndCsrf.js';
import { resetAllLoginLockouts } from '../dist/utils/loginLockout.js';
import authRoutes from '../dist/routes/authRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

// In-memory mock store for Prisma User, RefreshToken, AuditLog
const mockState = {
  users: new Map(),
  refreshTokens: new Map(), // key: tokenHash
  auditLogs: [],
};

function setupPrismaMocks() {
  prisma.user.findFirst = async ({ where }) => {
    const orList = where?.OR || [where];
    for (const u of mockState.users.values()) {
      for (const cond of orList) {
        if (cond?.email && u.email === cond.email) return u;
        if (cond?.userId && u.userId === cond.userId) return u;
      }
    }
    return null;
  };
  prisma.user.findUnique = async ({ where }) => {
    return mockState.users.get(where?.id) || null;
  };
  prisma.user.update = async ({ where, data }) => {
    const u = mockState.users.get(where.id);
    if (!u) throw new Error('Not found');
    Object.assign(u, data);
    return u;
  };
  prisma.refreshToken.create = async ({ data }) => {
    const rec = { id: `rt-${mockState.refreshTokens.size + 1}`, revokedAt: null, replacedByTokenHash: null, ...data };
    mockState.refreshTokens.set(rec.tokenHash, rec);
    return rec;
  };
  prisma.refreshToken.findUnique = async ({ where, include }) => {
    const rec = mockState.refreshTokens.get(where?.tokenHash);
    if (!rec) return null;
    return include?.user ? { ...rec, user: mockState.users.get(rec.userId) } : rec;
  };
  prisma.refreshToken.update = async ({ where, data }) => {
    for (const rec of mockState.refreshTokens.values()) {
      if (rec.id === where.id) {
        Object.assign(rec, data);
        return rec;
      }
    }
    throw new Error('RefreshToken not found');
  };
  prisma.refreshToken.updateMany = async ({ where, data }) => {
    let count = 0;
    for (const rec of mockState.refreshTokens.values()) {
      const matchHash = !where.tokenHash || rec.tokenHash === where.tokenHash;
      const matchUser = !where.userId || rec.userId === where.userId;
      const matchRevoked = where.revokedAt === undefined || rec.revokedAt === where.revokedAt;
      if (matchHash && matchUser && matchRevoked) {
        Object.assign(rec, data);
        count++;
      }
    }
    return { count };
  };
  prisma.$transaction = async (ops) => Promise.all(ops);
  prisma.auditLog.create = async ({ data }) => {
    mockState.auditLogs.push(data);
    return data;
  };
}

function parseSetCookies(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const map = {};
  for (const line of raw) {
    const [pair] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) {
      map[pair.slice(0, eq).trim()] = { value: pair.slice(eq + 1).trim(), raw: line };
    }
  }
  return map;
}

function startApp() {
  const app = express();
  app.use(cookieParserMiddleware);
  app.use(express.json());
  app.use('/api', csrfProtect);
  app.use('/api/v1/auth', authRoutes);
  app.post('/api/v1/protected-action', (_req, res) => res.json({ success: true, ok: true }));
  app.use(errorHandler);
  const server = createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('JWT config: refuses weak or short (<32 chars) JWT_SECRET in production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'secret';
    assert.throws(() => assertJwtConfig(), /weak\/default/);

    process.env.JWT_SECRET = 'short-20-char-secret';
    assert.throws(() => assertJwtConfig(), /at least 32 characters/);

    process.env.JWT_SECRET = '';
    assert.throws(() => assertJwtConfig(), /required/);

    process.env.JWT_SECRET = 'a-very-strong-production-secret-at-least-32-chars-long';
    assert.doesNotThrow(() => assertJwtConfig());
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.JWT_SECRET = prevSecret;
  }
});

test('Auth session flow: login sets httpOnly cookies, refresh rotates & detects reuse, logout revokes, CSRF & lockout enforced', async () => {
  setupPrismaMocks();
  resetAllLoginLockouts();
  mockState.users.clear();
  mockState.refreshTokens.clear();
  mockState.auditLogs.length = 0;

  const pwHash = await bcrypt.hash('StrongPass123!', 10);
  mockState.users.set('u-1', {
    id: 'u-1',
    organizationId: 'org-1',
    name: 'Test User',
    email: 'user@iits.in',
    password: pwHash,
    role: 'employee',
    status: 'active',
  });

  const ctx = await startApp();
  try {
    // 1. Login sets httpOnly access + refresh cookies + CSRF cookie and logs AuditLog
    const loginRes = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@iits.in', password: 'StrongPass123!' }),
    });
    assert.equal(loginRes.status, 200);
    const cookies = parseSetCookies(loginRes);
    assert.ok(cookies[ACCESS_COOKIE_NAME]?.value, 'Access cookie set');
    assert.match(cookies[ACCESS_COOKIE_NAME].raw, /HttpOnly/i);
    assert.match(cookies[ACCESS_COOKIE_NAME].raw, /SameSite=Lax/i);
    assert.ok(cookies[REFRESH_COOKIE_NAME]?.value, 'Refresh cookie set');
    assert.match(cookies[REFRESH_COOKIE_NAME].raw, /HttpOnly/i);
    assert.ok(cookies[CSRF_COOKIE_NAME]?.value, 'CSRF cookie set');
    assert.ok(mockState.refreshTokens.has(hashRefreshToken(cookies[REFRESH_COOKIE_NAME].value)), 'Refresh token stored hashed');
    assert.ok(mockState.auditLogs.some((l) => l.action === 'AUTH_LOGIN_SUCCESS'), 'AuditLog records login success');

    const cookieHeader = `${ACCESS_COOKIE_NAME}=${cookies[ACCESS_COOKIE_NAME].value}; ${REFRESH_COOKIE_NAME}=${cookies[REFRESH_COOKIE_NAME].value}; ${CSRF_COOKIE_NAME}=${cookies[CSRF_COOKIE_NAME].value}`;

    // 2. CSRF protection on cookie-authenticated POST
    const noCsrfRes = await fetch(`${ctx.baseUrl}/api/v1/protected-action`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(noCsrfRes.status, 403, 'Missing X-CSRF-Token must be rejected with 403');

    const badOriginRes = await fetch(`${ctx.baseUrl}/api/v1/protected-action`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-CSRF-Token': cookies[CSRF_COOKIE_NAME].value,
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(badOriginRes.status, 403, 'Disallowed Origin must be rejected with 403');

    const okCsrfRes = await fetch(`${ctx.baseUrl}/api/v1/protected-action`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-CSRF-Token': cookies[CSRF_COOKIE_NAME].value,
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(okCsrfRes.status, 200, 'Valid CSRF token + origin succeeds');

    // Legacy Bearer fallback works without CSRF header
    const bearerRes = await fetch(`${ctx.baseUrl}/api/v1/protected-action`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cookies[ACCESS_COOKIE_NAME].value}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(bearerRes.status, 200, 'Legacy Bearer fallback must still work');

    // 3. Refresh token rotation
    const refreshRes = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-CSRF-Token': cookies[CSRF_COOKIE_NAME].value,
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(refreshRes.status, 200);
    const rotatedCookies = parseSetCookies(refreshRes);
    assert.ok(rotatedCookies[REFRESH_COOKIE_NAME]?.value);
    assert.notEqual(rotatedCookies[REFRESH_COOKIE_NAME].value, cookies[REFRESH_COOKIE_NAME].value, 'Refresh token must rotate');

    // Reuse of old revoked refresh token must fail with 401 and revoke all sessions
    const reuseRes = await fetch(`${ctx.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-CSRF-Token': cookies[CSRF_COOKIE_NAME].value,
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(reuseRes.status, 401, 'Reusing rotated refresh token must fail with 401');

    // 4. Logout clears cookies
    const logoutRes = await fetch(`${ctx.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: `${REFRESH_COOKIE_NAME}=${rotatedCookies[REFRESH_COOKIE_NAME].value}; ${CSRF_COOKIE_NAME}=${rotatedCookies[CSRF_COOKIE_NAME].value}`,
        'X-CSRF-Token': rotatedCookies[CSRF_COOKIE_NAME].value,
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(logoutRes.status, 200);
    const cleared = parseSetCookies(logoutRes);
    assert.equal(cleared[ACCESS_COOKIE_NAME]?.value, '', 'Access cookie cleared on logout');
    assert.equal(cleared[REFRESH_COOKIE_NAME]?.value, '', 'Refresh cookie cleared on logout');

    // 5. Lockout after 5 failed login attempts
    for (let i = 0; i < 5; i++) {
      const failRes = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user@iits.in', password: 'WrongPassword!' }),
      });
      assert.equal(failRes.status, 401);
    }
    const lockedRes = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@iits.in', password: 'StrongPass123!' }),
    });
    assert.equal(lockedRes.status, 429, '6th attempt must be locked out with 429');
    assert.ok(lockedRes.headers.get('retry-after'), 'Retry-After header present');
    assert.ok(mockState.auditLogs.some((l) => l.action === 'AUTH_LOGIN_LOCKED'), 'AuditLog records lockout');
  } finally {
    await ctx.close();
  }
});

test('Migration: 20261205120000_add_refresh_tokens is strictly additive (no DROP or TRUNCATE)', () => {
  const sql = fs.readFileSync(
    path.join(ROOT_DIR, 'server/prisma/migrations/20261205120000_add_refresh_tokens/migration.sql'),
    'utf8'
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "RefreshToken"/);
  assert.ok(!/\b(DROP|TRUNCATE)\b/i.test(sql), 'Must not contain DROP or TRUNCATE');
});
