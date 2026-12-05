import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { validateBody } from '../dist/middleware/validate.js';
import { errorHandler, AppError } from '../dist/middleware/errorHandler.js';
import {
  authLoginSchema,
  authRegisterSchema,
  userCreateSchema,
  payrollMonthSchema,
  walletTopUpSchema,
  enrollmentCreateSchema,
  studentCreateSchema,
  universityWalletTransactionSchema,
} from '../dist/validation/coreSchemas.js';
import debugRoutes from '../dist/routes/debugRoutes.js';
import { isTestAccount, excludeTestAccounts } from '../dist/utils/testAccounts.js';

function startTestApp(setupFn) {
  const app = express();
  app.use(express.json());
  setupFn(app);
  app.use(errorHandler);
  const server = createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('Validation: rejects unknown fields with 400 on auth, users, payroll, wallet, students, enrollments', async () => {
  const ctx = await startTestApp((app) => {
    app.post('/auth/login', validateBody(authLoginSchema), (req, res) => res.json({ ok: true, body: req.body }));
    app.post('/auth/register', validateBody(authRegisterSchema), (req, res) => res.json({ ok: true }));
    app.post('/users', validateBody(userCreateSchema), (req, res) => res.json({ ok: true }));
    app.post('/payroll/generate', validateBody(payrollMonthSchema), (req, res) => res.json({ ok: true }));
    app.post('/wallet/topup', validateBody(walletTopUpSchema), (req, res) => res.json({ ok: true }));
    app.post('/finance/uni-wallet', validateBody(universityWalletTransactionSchema), (req, res) => res.json({ ok: true }));
    app.post('/students', validateBody(studentCreateSchema), (req, res) => res.json({ ok: true }));
    app.post('/enrollments', validateBody(enrollmentCreateSchema), (req, res) => res.json({ ok: true }));
  });

  try {
    const cases = [
      ['/auth/login', { email: 'a@b.com', password: 'secret', isAdmin: true }],
      ['/auth/register', { name: 'Alice', email: 'a@b.com', password: 'Password123!', injected: 'x' }],
      ['/users', { name: 'Bob', email: 'b@c.com', extraField: 1 }],
      ['/payroll/generate', { month: '2026-07', bypass: true }],
      ['/wallet/topup', { amount: 5000, hackBalance: 999999 }],
      ['/finance/uni-wallet', { type: 'credit', amount: 1000, unknownKey: 'nope' }],
      ['/students', { name: 'John', email: 'j@k.com', unknownProp: true }],
      ['/enrollments', { studentName: 'John', studentEmail: 'j@k.com', programId: 'p1', evil: 1 }],
    ];

    for (const [path, payload] of cases) {
      const res = await fetch(`${ctx.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `Expected 400 for unknown field on ${path}`);
      const json = await res.json();
      assert.equal(json.success, false);
      assert.equal(json.message, 'Validation failed');
      assert.ok(Array.isArray(json.errors) && json.errors.length > 0);
    }

    // Valid login succeeds
    const okRes = await fetch(`${ctx.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.com', password: 'secret' }),
    });
    assert.equal(okRes.status, 200);

    // Invalid month format returns 400
    const badMonth = await fetch(`${ctx.baseUrl}/payroll/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: '2026-13' }),
    });
    assert.equal(badMonth.status, 400);
  } finally {
    await ctx.close();
  }
});

test('ErrorHandler: production hides stack, SQL, file paths, raw error.message and returns errorId', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';

  const logged = [];
  const origConsoleError = console.error;
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  console.error = (...args) => logged.push(args);
  process.stderr.write = (chunk, ...rest) => {
    logged.push(String(chunk));
    return origStderrWrite(chunk, ...rest);
  };

  const ctx = await startTestApp((app) => {
    app.get('/boom', () => {
      throw new Error('SELECT * FROM users WHERE id = 1 failed at /Users/retro/app/src/db.ts:42:10');
    });
    app.get('/prisma-dup', (_req, _res, next) => {
      const e = new Error('Unique constraint failed on email');
      e.code = 'P2002';
      next(e);
    });
    app.get('/prisma-missing', (_req, _res, next) => {
      const e = new Error('Record not found');
      e.code = 'P2025';
      next(e);
    });
    app.get('/leaky-400', (_req, _res, next) => {
      next(new AppError('Invalid `prisma.user.findUnique()` in /app/src/user.ts', 400));
    });
  });

  try {
    // 500 error in production
    const res = await fetch(`${ctx.baseUrl}/boom`);
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.message, 'An unexpected error occurred');
    assert.match(body.errorId, /^[0-9a-f-]{36}$/i);
    assert.equal(body.stack, undefined);
    const serialized = JSON.stringify(body);
    assert.ok(!serialized.includes('SELECT'), 'Must not leak SQL');
    assert.ok(!serialized.includes('/Users/'), 'Must not leak file path');
    assert.ok(logged.length >= 1, 'Must log full error server-side');

    // Prisma P2002 -> 409
    const dupRes = await fetch(`${ctx.baseUrl}/prisma-dup`);
    assert.equal(dupRes.status, 409);
    const dupBody = await dupRes.json();
    assert.ok(dupBody.errorId);
    assert.ok(!dupBody.message.includes('Unique constraint'));

    // Prisma P2025 -> 404
    const missRes = await fetch(`${ctx.baseUrl}/prisma-missing`);
    assert.equal(missRes.status, 404);

    // 4xx with sensitive path/prisma string is sanitized
    const leakyRes = await fetch(`${ctx.baseUrl}/leaky-400`);
    assert.equal(leakyRes.status, 400);
    const leakyBody = await leakyRes.json();
    assert.equal(leakyBody.message, 'Bad request');
    assert.ok(!JSON.stringify(leakyBody).includes('/app/src/'));
  } finally {
    console.error = origConsoleError;
    process.stderr.write = origStderrWrite;
    process.env.NODE_ENV = prevEnv;
    await ctx.close();
  }
});

test('DebugRoutes: blocked with 404 when NODE_ENV is production', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const ctx = await startTestApp((app) => {
    app.use('/api/v1/debug', debugRoutes);
  });

  try {
    const res = await fetch(`${ctx.baseUrl}/api/v1/debug/fee-structures-check`);
    assert.equal(res.status, 404);
  } finally {
    process.env.NODE_ENV = prevEnv;
    await ctx.close();
  }
});

test('TestAccounts: excludes isTest flag and known test name/email patterns while keeping real staff', () => {
  const sample = [
    { id: '1', name: 'Dhanya K V', email: 'dhanya@iits.in' },
    { id: '2', name: 'Sreekanth S', email: 'sreekanth@iits.in' },
    { id: '3', name: 'Real Name', email: 'real@iits.in', isTest: true },
    { id: '4', name: 'TEST 1', email: 'TEST1@GMAIL.COM' },
    { id: '5', name: 'hasna test', email: 'zxc@gmail.com' },
    { id: '6', name: 'TRAINING CHECK', email: '123@GMAIL.COM' },
    { id: '7', name: '24/11 TEST2', email: 'QAZXSE@GMAIL.COM' },
    { id: '8', name: 'QA User', email: 'qa@example.com' },
  ];

  assert.equal(isTestAccount(sample[0]), false);
  assert.equal(isTestAccount(sample[2]), true);
  assert.equal(isTestAccount(sample[3]), true);

  const filtered = excludeTestAccounts(sample);
  assert.deepEqual(
    filtered.map((u) => u.id),
    ['1', '2']
  );
});
