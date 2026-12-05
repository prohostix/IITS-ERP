import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'stage5-test-jwt-secret-key-at-least-32-chars-long';

import { prisma } from '../dist/config/database.js';
import healthRoutes from '../dist/routes/healthRoutes.js';
import { redactValue, requestLogger } from '../dist/utils/logger.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

function startApp(setup) {
  const app = express();
  app.use(requestLogger);
  setup(app);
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

test('Health: GET /api/v1/health returns 200 liveness with no versions, hostnames, or secrets', async () => {
  const ctx = await startApp((app) => {
    app.use('/api/v1/health', healthRoutes);
  });
  try {
    const res = await fetch(`${ctx.baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('x-request-id'), 'Must set X-Request-Id header');
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.ok(body.timestamp);
    assert.equal(body.version, undefined);
    assert.equal(body.hostname, undefined);
    assert.deepEqual(Object.keys(body).sort(), ['status', 'timestamp']);
  } finally {
    await ctx.close();
  }
});

test('Health: GET /api/v1/health/ready returns 200 on SELECT 1 success and 503 on DB error without leaking details', async () => {
  const origQueryRaw = prisma.$queryRaw;
  const ctx = await startApp((app) => {
    app.use('/api/v1/health', healthRoutes);
  });
  try {
    // Success case
    prisma.$queryRaw = async () => [{ '?column?': 1 }];
    const okRes = await fetch(`${ctx.baseUrl}/api/v1/health/ready`);
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.status, 'ready');
    assert.equal(okBody.database, 'ok');
    assert.deepEqual(Object.keys(okBody).sort(), ['database', 'status', 'timestamp']);

    // Failure case
    prisma.$queryRaw = async () => {
      throw new Error('connect ECONNREFUSED erp.secret-rds-host.amazonaws.com:5432');
    };
    const failRes = await fetch(`${ctx.baseUrl}/api/v1/health/ready`);
    assert.equal(failRes.status, 503);
    const failBody = await failRes.json();
    assert.equal(failBody.status, 'unavailable');
    assert.equal(failBody.database, 'error');
    const serialized = JSON.stringify(failBody);
    assert.ok(!serialized.includes('amazonaws.com'), 'Must not leak DB hostname');
    assert.ok(!serialized.includes('ECONNREFUSED'), 'Must not leak raw error message');
  } finally {
    prisma.$queryRaw = origQueryRaw;
    await ctx.close();
  }
});

test('Logger redaction: redacts Authorization, cookies, passwords, tokens, and card/bank fields', () => {
  const input = {
    requestId: 'req-123',
    method: 'POST',
    path: '/api/v1/auth/login',
    headers: {
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.secret',
      cookie: 'pype_access_token=abc123; pype_refresh_token=xyz789',
      'user-agent': 'Mozilla/5.0',
    },
    body: {
      email: 'user@iits.in',
      password: 'SuperSecretPassword!',
      refreshToken: 'opaque-refresh-token',
      cardNumber: '4111-1111-1111-1111',
      cvv: '123',
      accountNumber: '001234567890',
      ifscCode: 'HDFC0001234',
      bankName: 'HDFC Bank',
    },
    dbUrl: 'postgresql://postgres:secret@host:5432/db',
  };

  const redacted = redactValue(input);
  assert.equal(redacted.requestId, 'req-123');
  assert.equal(redacted.headers.authorization, '[REDACTED]');
  assert.equal(redacted.headers.cookie, '[REDACTED]');
  assert.equal(redacted.headers['user-agent'], 'Mozilla/5.0');
  assert.equal(redacted.body.email, 'user@iits.in');
  assert.equal(redacted.body.password, '[REDACTED]');
  assert.equal(redacted.body.refreshToken, '[REDACTED]');
  assert.equal(redacted.body.cardNumber, '[REDACTED]');
  assert.equal(redacted.body.cvv, '[REDACTED]');
  assert.equal(redacted.body.accountNumber, '[REDACTED]');
  assert.equal(redacted.body.ifscCode, '[REDACTED]');
  assert.equal(redacted.body.bankName, '[REDACTED]');
  assert.equal(redacted.dbUrl, '[REDACTED_DB_URL]');
});

test('CI & Env config: ci.yml, .env.example, and .gitignore cover required checks and ignore .env', () => {
  const ci = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /pull_request:/);
  assert.match(ci, /gitleaks/);
  assert.match(ci, /npm audit --audit-level=high/);
  assert.match(ci, /node --test/);

  const envEx = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  assert.match(envEx, /^DATABASE_URL=/m);
  assert.match(envEx, /^JWT_SECRET=/m);
  assert.match(envEx, /^CORS_ORIGIN=/m);

  const gi = fs.readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8');
  assert.match(gi, /^\.env$/m);
});
