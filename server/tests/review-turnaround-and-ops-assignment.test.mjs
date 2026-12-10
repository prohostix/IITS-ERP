import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-review-turnaround-32chars';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

const { default: prisma } = await import('../dist/lib/prisma.js');
const { DEFAULT_TEMPLATES } = await import('../dist/utils/performanceScoring.js');
const {
  REVIEW_KPI_MIN_START,
  workingHoursBetween,
  computeMetricsForUsers,
} = await import('../dist/utils/performanceMetrics.js');
const {
  isSubAdminRole,
  buildOpsAssignmentWhereClause,
  matchesOpsReviewAssignment,
} = await import('../dist/utils/teamPermissions.js');
const { default: enrollmentRoutes } = await import('../dist/routes/enrollmentRoutes.js');
const { default: teamPermissionRoutes } = await import('../dist/routes/teamPermissionRoutes.js');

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

test('1. workingHoursBetween handles overnight, weekend (Sunday), and holiday spans in IST', () => {
  // Overnight: Thu 2026-12-10 16:00 IST -> Fri 2026-12-11 11:00 IST => 2h + 2h = 4h
  assert.equal(
    workingHoursBetween(
      new Date('2026-12-10T16:00:00+05:30'),
      new Date('2026-12-11T11:00:00+05:30')
    ),
    4
  );

  // Weekend: Sat 2026-12-12 15:00 IST -> Mon 2026-12-14 12:00 IST => 3h (Sat) + 0h (Sun) + 3h (Mon) = 6h
  assert.equal(
    workingHoursBetween(
      new Date('2026-12-12T15:00:00+05:30'),
      new Date('2026-12-14T12:00:00+05:30')
    ),
    6
  );

  // Holiday: Thu 2026-12-10 15:00 IST -> Sat 2026-12-12 12:00 IST with Fri 2026-12-11 as holiday => 3h + 0h + 3h = 6h
  assert.equal(
    workingHoursBetween(
      new Date('2026-12-10T15:00:00+05:30'),
      new Date('2026-12-12T12:00:00+05:30'),
      new Set(['2026-12-11'])
    ),
    6
  );

  // End before start => 0
  assert.equal(
    workingHoursBetween(
      new Date('2026-12-12T12:00:00+05:30'),
      new Date('2026-12-10T12:00:00+05:30')
    ),
    0
  );
});

test('2. doc_review_within_24h_pct computes 24h share, excludes pre-go-live backlog, and returns null when empty', async () => {
  const preGoLive = new Date(REVIEW_KPI_MIN_START.getTime() - 10 * 24 * 3600 * 1000);

  const restore = patchPrisma({
    holiday: { findMany: async () => [] },
    enrollment: {
      findMany: async () => [
        // 3 items cleared within 24 working hours by u-rev (4h, 6h, 12h)
        {
          createdAt: new Date('2026-12-10T10:00:00+05:30'),
          departmentReviewedBy: 'u-rev',
          departmentReviewedAt: new Date('2026-12-10T14:00:00+05:30'), // 4h
          financeReviewedBy: null,
          financeReviewedAt: null,
        },
        {
          createdAt: new Date('2026-12-10T10:00:00+05:30'),
          departmentReviewedBy: 'u-rev',
          departmentReviewedAt: new Date('2026-12-10T16:00:00+05:30'), // 6h
          financeReviewedBy: 'u-fin',
          financeReviewedAt: new Date('2026-12-11T13:00:00+05:30'), // 2h + 4h = 6h for u-fin
        },
        {
          createdAt: new Date('2026-12-10T12:00:00+05:30'),
          departmentReviewedBy: 'u-rev',
          departmentReviewedAt: new Date('2026-12-11T15:00:00+05:30'), // 6h + 6h = 12h
          financeReviewedBy: null,
          financeReviewedAt: null,
        },
        // 1 item taking > 24 working hours (4 full working days = 36h)
        {
          createdAt: new Date('2026-12-10T09:00:00+05:30'),
          departmentReviewedBy: 'u-rev',
          departmentReviewedAt: new Date('2026-12-15T18:00:00+05:30'), // Thu,Fri,Sat,Mon,Tue = 45h
          financeReviewedBy: null,
          financeReviewedAt: null,
        },
        // Pre-go-live backlog item cleared today -> MUST be excluded by REVIEW_KPI_MIN_START fairness guard!
        {
          createdAt: preGoLive,
          departmentReviewedBy: 'u-rev',
          departmentReviewedAt: new Date('2026-12-10T15:00:00+05:30'),
          financeReviewedBy: null,
          financeReviewedAt: null,
        },
      ],
    },
  });

  try {
    const batch = await computeMetricsForUsers(
      'org-1',
      ['u-rev', 'u-fin', 'u-none'],
      '2026-12',
      new Set(['doc_review_within_24h_pct'])
    );
    // u-rev: 3 of 4 within 24h = 75%; sorted [4, 6, 12, 45] => median (6+12)/2 = 9
    assert.equal(batch.valuesByUser['u-rev'].doc_review_within_24h_pct, 75);
    assert.equal(batch.medianReviewHoursByUser['u-rev'], 9);

    // u-fin: 1 of 1 within 24h = 100%; median = 6
    assert.equal(batch.valuesByUser['u-fin'].doc_review_within_24h_pct, 100);
    assert.equal(batch.medianReviewHoursByUser['u-fin'], 6);

    // u-none: no cleared docs => null
    assert.equal(batch.valuesByUser['u-none'].doc_review_within_24h_pct, null);
    assert.equal(batch.medianReviewHoursByUser['u-none'], null);
  } finally {
    restore();
  }
});

test('3. All templates total 100 and review KRA is in exactly general, operations, and finance (not hr or sales)', () => {
  for (const group of ['general', 'operations', 'finance', 'hr', 'sales']) {
    const kras = DEFAULT_TEMPLATES[group];
    const totalWeight = kras.reduce((sum, k) => sum + k.weight, 0);
    assert.equal(totalWeight, 100, `${group} template must total 100`);
  }

  for (const group of ['general', 'operations', 'finance']) {
    const kras = DEFAULT_TEMPLATES[group];
    const reviewKra = kras.find((k) => k.name === 'Document review turnaround');
    const engKra = kras.find((k) => k.name === 'ERP engagement');
    assert.ok(reviewKra, `${group} must include Document review turnaround KRA`);
    assert.equal(reviewKra.weight, 10);
    assert.equal(reviewKra.kpis.length, 1);
    assert.equal(reviewKra.kpis[0].metricKey, 'doc_review_within_24h_pct');
    assert.equal(reviewKra.kpis[0].target, 80);
    assert.equal(engKra.weight, 20);
  }

  // HR must remain unchanged (30/40/30, no review KRA)
  const hrKras = DEFAULT_TEMPLATES.hr;
  assert.equal(hrKras.find((k) => k.name === 'Document review turnaround'), undefined);
  assert.equal(hrKras.find((k) => k.name === 'ERP engagement').weight, 30);

  // Sales must remain unchanged (no review KRA)
  assert.equal(DEFAULT_TEMPLATES.sales.find((k) => k.name === 'Document review turnaround'), undefined);
});

test('4. isSubAdminRole stays hr/finance only; ops queue filter narrows when assigned and excludes unassigned university', async () => {
  assert.equal(isSubAdminRole('ops_sub_admin'), false);

  // Pure helper checks
  assert.equal(buildOpsAssignmentWhereClause({ universityIds: null, salesUserIds: null }), null);
  assert.equal(
    matchesOpsReviewAssignment(
      { program: { universityId: 'uni-unassigned' }, studyCenter: { referredBy: 'sales-unassigned' } },
      { universityIds: ['uni-a'], salesUserIds: ['sales-1'] }
    ),
    false
  );
  assert.equal(
    matchesOpsReviewAssignment(
      { program: { universityId: 'uni-a' }, studyCenter: { referredBy: 'sales-unassigned' } },
      { universityIds: ['uni-a'], salesUserIds: ['sales-1'] }
    ),
    true
  );
  assert.equal(
    matchesOpsReviewAssignment(
      { program: { universityId: 'uni-unassigned' }, studyCenter: { referredBy: 'sales-1' } },
      { universityIds: ['uni-a'], salesUserIds: ['sales-1'] }
    ),
    true
  );

  // Route-level queue filter & unassigned count check
  let capturedWhere = null;
  let currentPermRow = { allowedUniversityIds: ['uni-a'], allowedSalesUserIds: ['sales-1'] };
  let currentUser = { id: 'ops-sub-1', organizationId: 'org-1', role: 'ops_sub_admin', status: 'active', branchId: null };

  const restore = patchPrisma({
    user: {
      findUnique: async () => ({ ...currentUser }),
    },
    teamPermission: {
      findUnique: async () => currentPermRow,
      findMany: async () => [{ allowedUniversityIds: ['uni-a'], allowedSalesUserIds: ['sales-1'] }],
    },
    enrollment: {
      findMany: async (args) => {
        capturedWhere = args.where;
        if (args.select?.id) {
          return [
            { id: 'e-1', program: { universityId: 'uni-a' }, studyCenter: { referredBy: 'sales-x' } },
            { id: 'e-2', program: { universityId: 'uni-b' }, studyCenter: { referredBy: 'sales-1' } },
            { id: 'e-3', program: { universityId: 'uni-b' }, studyCenter: { referredBy: 'sales-unassigned' } },
          ];
        }
        return [];
      },
    },
    branch: { findMany: async () => [] },
    studyCenter: { findMany: async () => [] },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/enrollment', enrollmentRoutes);
  app.use('/api/v1/team-permissions', teamPermissionRoutes);

  const { server, baseUrl } = await startApp(app);
  try {
    // With assignment: where.AND contains OR(program.universityId, studyCenter.referredBy)
    const subToken = signToken({ id: 'ops-sub-1', role: 'ops_sub_admin', organizationId: 'org-1' });
    const r1 = await fetch(`${baseUrl}/api/v1/enrollment/review`, {
      headers: { Authorization: `Bearer ${subToken}` },
    });
    assert.equal(r1.status, 200);
    assert.ok(Array.isArray(capturedWhere.AND));
    assert.deepEqual(capturedWhere.AND[0], {
      OR: [
        { program: { universityId: { in: ['uni-a'] } } },
        { studyCenter: { referredBy: { in: ['sales-1'] } } },
      ],
    });

    // Without assignment: no where.AND added
    currentPermRow = null;
    capturedWhere = null;
    const r2 = await fetch(`${baseUrl}/api/v1/enrollment/review`, {
      headers: { Authorization: `Bearer ${subToken}` },
    });
    assert.equal(r2.status, 200);
    assert.equal(capturedWhere.AND, undefined);

    // ops_sub_admin cannot call unassigned-count (403)
    const r3 = await fetch(`${baseUrl}/api/v1/enrollment/review/unassigned-count`, {
      headers: { Authorization: `Bearer ${subToken}` },
    });
    assert.equal(r3.status, 403);

    // ops_admin gets count = 1 (only e-3 has both uni-b and sales-unassigned uncovered)
    currentUser = { id: 'ops-admin-1', organizationId: 'org-1', role: 'ops_admin', status: 'active', branchId: null };
    const adminToken = signToken({ id: 'ops-admin-1', role: 'ops_admin', organizationId: 'org-1' });
    const r4 = await fetch(`${baseUrl}/api/v1/enrollment/review/unassigned-count`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(r4.status, 200);
    const body4 = await r4.json();
    assert.equal(body4.data.count, 1);
  } finally {
    restore();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('5. Ops review assignment migration is strictly additive', () => {
  const sql = fs.readFileSync(
    path.join(ROOT_DIR, 'server/prisma/migrations/20261210200000_add_ops_review_assignment/migration.sql'),
    'utf8'
  );
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS "allowed_university_ids" JSONB'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS "allowed_sales_user_ids" JSONB'));
  assert.ok(!/\b(DROP|TRUNCATE|DELETE|UPDATE|INSERT)\b/i.test(sql));
});
