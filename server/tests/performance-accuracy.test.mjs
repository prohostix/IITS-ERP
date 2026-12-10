import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-performance-accuracy-32chars';

const { default: prisma } = await import('../dist/lib/prisma.js');
const {
  DEFAULT_TEMPLATES,
  computeProrationFactor,
  effectiveTarget,
  evaluateTemplate,
} = await import('../dist/utils/performanceScoring.js');
const {
  countWorkingDays,
  computeMetricsForUsers,
  getCurrentIstMonth,
} = await import('../dist/utils/performanceMetrics.js');
const { default: performanceRoutes } = await import('../dist/routes/performanceRoutes.js');
const { default: ceoRoutes } = await import('../dist/routes/ceoRoutes.js');

function signToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1h' });
}

function startApp(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function patchPrisma(patches) {
  const originals = [];
  for (const [model, methods] of Object.entries(patches)) {
    const target = prisma[model];
    for (const [fn, impl] of Object.entries(methods)) {
      originals.push([target, fn, target[fn]]);
      target[fn] = impl;
    }
  }
  return () => {
    for (const [target, fn, orig] of originals.reverse()) {
      target[fn] = orig;
    }
  };
}

test('1. Proration helpers scale count units only and never scale percentage or rate units', () => {
  assert.equal(computeProrationFactor(10, 25), 0.4);
  assert.equal(computeProrationFactor(25, 25), 1);
  assert.equal(computeProrationFactor(0, 25), 0);
  assert.equal(computeProrationFactor(30, 25), 1);

  // Count units are scaled
  assert.deepEqual(effectiveTarget(10, 'tasks', 0.4), { target: 4, prorated: true });
  assert.deepEqual(effectiveTarget(30, 'leads', 0.5), { target: 15, prorated: true });
  assert.deepEqual(effectiveTarget(60, 'updates', 0.5), { target: 30, prorated: true });
  assert.deepEqual(effectiveTarget(18, 'days', 0.5), { target: 9, prorated: true });
  assert.deepEqual(effectiveTarget(10, 'enrollments', 0.4), { target: 4, prorated: true });
  assert.deepEqual(effectiveTarget(5, 'centers', 0.4), { target: 2, prorated: true });
  assert.deepEqual(effectiveTarget(5, 'centres', 0.4), { target: 2, prorated: true });

  // Percentage and rate units are NEVER scaled
  assert.deepEqual(effectiveTarget(95, '%', 0.4), { target: 95, prorated: false });
  assert.deepEqual(effectiveTarget(240, 'min', 0.4), { target: 240, prorated: false });
  assert.deepEqual(effectiveTarget(8, 'hrs', 0.4), { target: 8, prorated: false });

  // Completed past month (factor = 1) leaves count targets unchanged
  assert.deepEqual(effectiveTarget(10, 'tasks', 1), { target: 10, prorated: false });

  const scored = evaluateTemplate(
    DEFAULT_TEMPLATES.general,
    { attendance_present_pct: 95, punctuality_pct: 90, tasks_on_time_pct: 85, tasks_completed: 4, usage_active_days: 7, usage_avg_active_minutes: 240 },
    {},
    { prorationFactor: 0.4 }
  );
  assert.equal(scored.prorationFactor, 0.4);
  const allKpis = scored.kras.flatMap((k) => k.kpis);
  const tasksKpi = allKpis.find((k) => k.metricKey === 'tasks_completed');
  const attKpi = allKpis.find((k) => k.metricKey === 'attendance_present_pct');
  const minKpi = allKpis.find((k) => k.metricKey === 'usage_avg_active_minutes');

  assert.equal(tasksKpi.target, 4);
  assert.equal(tasksKpi.targetProrated, true);
  assert.equal(tasksKpi.fullMonthTarget, 10);
  assert.equal(tasksKpi.attainment, 100);

  assert.equal(attKpi.target, 95);
  assert.equal(attKpi.targetProrated, undefined);
  assert.equal(minKpi.target, 240);
  assert.equal(minKpi.targetProrated, undefined);
});

test('2. Working days counter excludes Sundays & holidays; empty userIds still returns progress', async () => {
  // Dec 2026: Dec 1 is Tue, Sundays are 6, 13, 20, 27 (4 Sundays -> 27 working days without holidays)
  assert.equal(countWorkingDays(2026, 12, 31, new Set()), 27);
  assert.equal(countWorkingDays(2026, 12, 31, new Set(['2026-12-25'])), 26);

  const restore = patchPrisma({
    holiday: {
      findMany: async () => [{ date: new Date('2026-12-25T00:00:00.000Z') }],
    },
  });
  try {
    const res = await computeMetricsForUsers('org-1', [], '2026-12');
    assert.equal(res.progress.totalWorkingDays, 26);
    assert.ok(res.progress.elapsedWorkingDays >= 0 && res.progress.elapsedWorkingDays <= 26);
    assert.ok(res.progress.factor >= 0 && res.progress.factor <= 1);
  } finally {
    restore();
  }
});

test('3. Bug A (future task deadlines excluded) and Bug B (prior-month lead conversions excluded)', async () => {
  const currentMonth = getCurrentIstMonth();
  const now = Date.now();
  const yesterday = new Date(now - 24 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000);
  const nextWeek = new Date(now + 7 * 24 * 60 * 60 * 1000);
  const priorMonth = new Date(now - 45 * 24 * 60 * 60 * 1000);

  const restore = patchPrisma({
    holiday: { findMany: async () => [] },
    attendance: { findMany: async () => [] },
    task: {
      findMany: async () => [
        // 1 task with passed deadline completed on time
        { assignedTo: 'u-1', createdAt: twoDaysAgo, deadline: yesterday, completedAt: twoDaysAgo, status: 'completed' },
        // 1 task due next week (not completed yet) -> must NOT penalize tasks_on_time_pct!
        { assignedTo: 'u-1', createdAt: twoDaysAgo, deadline: nextWeek, completedAt: null, status: 'pending' },
      ],
    },
    lead: {
      findMany: async () => [
        // 2 leads created this month: 1 converted, 1 open -> 50%
        { referredBy: 'u-1', status: 'converted', createdAt: twoDaysAgo, convertedAt: yesterday },
        { referredBy: 'u-1', status: 'new', createdAt: twoDaysAgo, convertedAt: null },
        // 1 old lead from prior month converted today -> must NOT inflate conversion rate!
        { referredBy: 'u-1', status: 'converted', createdAt: priorMonth, convertedAt: yesterday },
      ],
    },
    enrollment: { findMany: async () => [] },
    studyCenter: { findMany: async () => [] },
    target: { findMany: async () => [] },
    usageSession: { findMany: async () => [] },
    activityLog: { findMany: async () => [] },
  });

  try {
    const batch = await computeMetricsForUsers(
      'org-1',
      ['u-1'],
      currentMonth,
      new Set(['tasks_on_time_pct', 'tasks_completed', 'leads_created', 'lead_conversion_pct'])
    );
    assert.equal(batch.valuesByUser['u-1'].tasks_on_time_pct, 100);
    assert.equal(batch.valuesByUser['u-1'].tasks_completed, 1);
    assert.equal(batch.valuesByUser['u-1'].leads_created, 2);
    assert.equal(batch.valuesByUser['u-1'].lead_conversion_pct, 50);
  } finally {
    restore();
  }
});

test('4. GET /ceo/kpi-kra-report matches GET /performance/report scores, employees, and proration', async () => {
  const currentMonth = getCurrentIstMonth();
  const now = Date.now();
  const yesterday = new Date(now - 24 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000);

  const mockUsers = [
    {
      id: 'emp-1',
      userId: 'EMP001',
      name: 'Anita Menon',
      email: 'anita@iits-org.in',
      designation: 'Operations Executive',
      role: 'ops_sub_admin',
      status: 'active',
      departmentId: 'dept-ops',
      department: { id: 'dept-ops', name: 'Operations' },
    },
    {
      id: 'emp-2',
      userId: 'EMP002',
      name: 'Rahul Nair',
      email: 'rahul@iits-org.in',
      designation: 'BDE',
      role: 'bde',
      status: 'active',
      departmentId: 'dept-sales',
      department: { id: 'dept-sales', name: 'Sales' },
    },
    {
      id: 'emp-test',
      userId: 'TEST001',
      name: 'Test Account',
      email: 'testuser@example.com',
      designation: 'Tester',
      role: 'employee',
      status: 'active',
      isTest: true,
      departmentId: 'dept-ops',
      department: { id: 'dept-ops', name: 'Operations' },
    },
  ];

  const restore = patchPrisma({
    user: {
      findUnique: async () => ({
        id: 'ceo-1',
        organizationId: 'org-1',
        role: 'ceo',
        status: 'active',
        name: 'CEO User',
        email: 'ceo@example.com',
      }),
      findMany: async () => mockUsers,
    },
    performanceKra: { findMany: async () => [] },
    performanceKpi: { findMany: async () => [] },
    holiday: { findMany: async () => [] },
    attendance: {
      findMany: async () => [
        { userId: 'emp-1', date: yesterday, status: 'present', isLate: false, workingHours: 8 },
        { userId: 'emp-1', date: twoDaysAgo, status: 'present', isLate: false, workingHours: 8 },
        { userId: 'emp-2', date: yesterday, status: 'present', isLate: false, workingHours: 8 },
      ],
    },
    task: {
      findMany: async () => [
        { assignedTo: 'emp-1', createdAt: twoDaysAgo, deadline: yesterday, completedAt: twoDaysAgo, status: 'completed' },
        { assignedTo: 'emp-1', createdAt: twoDaysAgo, deadline: yesterday, completedAt: twoDaysAgo, status: 'completed' },
      ],
    },
    lead: {
      findMany: async () => [
        { referredBy: 'emp-2', status: 'converted', createdAt: twoDaysAgo, convertedAt: yesterday },
        { referredBy: 'emp-2', status: 'new', createdAt: twoDaysAgo, convertedAt: null },
      ],
    },
    enrollment: {
      findMany: async () => [{ salesUserId: 'emp-2' }, { salesUserId: 'emp-2' }],
    },
    studyCenter: { findMany: async () => [] },
    target: { findMany: async () => [] },
    usageSession: {
      findMany: async () => [
        { userId: 'emp-1', lastSeenAt: yesterday, activeSeconds: 14400 },
        { userId: 'emp-1', lastSeenAt: twoDaysAgo, activeSeconds: 14400 },
        { userId: 'emp-2', lastSeenAt: yesterday, activeSeconds: 7200 },
      ],
    },
    activityLog: {
      findMany: async () => [
        { userId: 'emp-2', entityType: 'sales/leads' },
        { userId: 'emp-2', entityType: 'sales/leads' },
      ],
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/performance', performanceRoutes);
  app.use('/api/v1/ceo', ceoRoutes);

  const { server, baseUrl } = await startApp(app);
  try {
    const token = signToken({ id: 'ceo-1', role: 'ceo', organizationId: 'org-1' });
    const headers = { Authorization: `Bearer ${token}` };

    const [perfRes, ceoRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/performance/report?month=${currentMonth}`, { headers }).then((r) => r.json()),
      fetch(`${baseUrl}/api/v1/ceo/kpi-kra-report?month=${currentMonth}`, { headers }).then((r) => r.json()),
    ]);

    assert.equal(perfRes.success, true);
    assert.equal(ceoRes.success, true);
    assert.equal(ceoRes.month, currentMonth);
    assert.deepEqual(ceoRes.proration, perfRes.proration);

    // Same real employees (test account excluded)
    assert.equal(perfRes.data.length, 2);
    assert.equal(ceoRes.data.length, 2);
    assert.deepEqual(
      ceoRes.data.map((e) => e.userId),
      perfRes.data.map((e) => e.id)
    );

    // Exact same overallScore and band for every employee
    for (let i = 0; i < perfRes.data.length; i++) {
      assert.equal(ceoRes.data[i].overallScore, perfRes.data[i].overallScore);
      assert.equal(ceoRes.data[i].band, perfRes.data[i].band);
    }

    // Check prorated count targets vs unchanged percentage targets
    const emp1 = ceoRes.data[0];
    const tasksKpi = emp1.kpis.find((k) => k.metricKey === 'tasks_completed');
    const attKpi = emp1.kpis.find((k) => k.metricKey === 'attendance_present_pct');
    assert.equal(attKpi.target, 95);
    assert.equal(attKpi.targetProrated, false);
    if (ceoRes.proration.factor < 1) {
      assert.equal(tasksKpi.targetProrated, true);
      assert.equal(tasksKpi.fullMonthTarget, 10);
      assert.ok(tasksKpi.target < 10);
    }

    // Check no_data KPI status on emp-2 (target_attainment_pct has no targets)
    const emp2 = ceoRes.data[1];
    const targetKpi = emp2.kpis.find((k) => k.metricKey === 'target_attainment_pct');
    assert.equal(targetKpi.status, 'no_data');
    assert.equal(targetKpi.achieved, null);
  } finally {
    restore();
    await new Promise((resolve) => server.close(resolve));
  }
});
