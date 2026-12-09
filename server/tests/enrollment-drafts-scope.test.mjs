import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import enrollmentRoutes from '../dist/routes/enrollmentRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'EnrollmentDraftsScopeTestSecret_2026_9f8a7b6c';

const usersById = {
  'center-admin-1': {
    id: 'center-admin-1',
    name: 'Center Admin',
    email: 'center@example.test',
    role: 'center_admin',
    status: 'active',
    organizationId: 'org-1',
    studyCenterId: 'center-a-1',
    branchId: null,
    isMainOffice: false,
  },
  'ops-branch-a': {
    id: 'ops-branch-a',
    name: 'Branch A Ops',
    email: 'opsa@example.test',
    role: 'ops_admin',
    status: 'active',
    organizationId: 'org-1',
    branchId: 'branch-a',
    isMainOffice: false,
    branch: { id: 'branch-a', name: 'Branch A' },
  },
  'sales-lead-1': {
    id: 'sales-lead-1',
    name: 'Sales Lead',
    email: 'saleslead@example.test',
    role: 'team_leader',
    status: 'active',
    organizationId: 'org-1',
    branchId: null,
    designationId: null,
    isMainOffice: true,
  },
  'org-admin-1': {
    id: 'org-admin-1',
    name: 'Org Admin',
    email: 'orgadmin@example.test',
    role: 'org_admin',
    status: 'active',
    organizationId: 'org-1',
    branchId: null,
    isMainOffice: true,
  },
  'student-1': {
    id: 'student-1',
    name: 'Student User',
    email: 'student@example.test',
    role: 'student',
    status: 'active',
    organizationId: 'org-1',
    branchId: null,
    isMainOffice: false,
  },
};

const syntheticCenters = [
  { id: 'center-a-1', name: 'Alpha Centre', code: 'ALP1', branchName: 'Branch A', organizationId: 'org-1', referredBy: 'sales-lead-1' },
  { id: 'center-a-2', name: 'Alpha Two', code: 'ALP2', branchName: 'Branch A', organizationId: 'org-1', referredBy: 'sales-rep-1' },
  { id: 'center-b-1', name: 'Beta Centre', code: 'BET1', branchName: 'Branch B', organizationId: 'org-1', referredBy: 'sales-other' },
];

const syntheticDrafts = [
  {
    id: 'draft-a-1',
    organizationId: 'org-1',
    studyCenterId: 'center-a-1',
    data: { studentName: 'Aarav', programName: 'MBA', form: { studentName: 'Aarav', dob: '2000-05-15' } },
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-02T10:00:00Z'),
    studyCenter: { id: 'center-a-1', name: 'Alpha Centre', code: 'ALP1', branchName: 'Branch A' },
  },
  {
    id: 'draft-a-2',
    organizationId: 'org-1',
    studyCenterId: 'center-a-2',
    data: { studentName: 'Meera', programName: 'BBA', form: { studentName: 'Meera', dob: '2001-08-20' } },
    createdAt: new Date('2026-12-01T11:00:00Z'),
    updatedAt: new Date('2026-12-02T11:00:00Z'),
    studyCenter: { id: 'center-a-2', name: 'Alpha Two', code: 'ALP2', branchName: 'Branch A' },
  },
  {
    id: 'draft-b-1',
    organizationId: 'org-1',
    studyCenterId: 'center-b-1',
    data: { studentName: 'Zara', programName: 'MCA', form: { studentName: 'Zara', dob: '1999-03-10' } },
    createdAt: new Date('2026-12-01T12:00:00Z'),
    updatedAt: new Date('2026-12-02T12:00:00Z'),
    studyCenter: { id: 'center-b-1', name: 'Beta Centre', code: 'BET1', branchName: 'Branch B' },
  },
];

const draftFindManyCalls = [];

prisma.user.findUnique = async ({ where }) => usersById[where?.id] || null;
prisma.user.findMany = async ({ where } = {}) => {
  const all = [
    { id: 'sales-lead-1', reportingTo: null, designationId: null, branchId: 'branch-a', organizationId: 'org-1', designationRef: null },
    { id: 'sales-rep-1', reportingTo: 'sales-lead-1', designationId: null, branchId: 'branch-a', organizationId: 'org-1', designationRef: null },
    { id: 'sales-other', reportingTo: null, designationId: null, branchId: 'branch-b', organizationId: 'org-1', designationRef: null },
  ];
  const branchId = where?.OR?.[0]?.branchId || where?.branchId;
  if (branchId) return all.filter((u) => u.branchId === branchId);
  return all;
};
prisma.branch.findUnique = async ({ where }) => {
  if (where?.id === 'branch-a') return { id: 'branch-a', name: 'Branch A', organizationId: 'org-1', managerId: null };
  if (where?.id === 'branch-b') return { id: 'branch-b', name: 'Branch B', organizationId: 'org-1', managerId: null };
  return null;
};
prisma.branch.findFirst = async () => null;
prisma.branch.findMany = async () => [
  { id: 'branch-a', name: 'Branch A', organizationId: 'org-1', managerId: null },
  { id: 'branch-b', name: 'Branch B', organizationId: 'org-1', managerId: null },
];
prisma.designation.findMany = async () => [];
prisma.studyCenterInvite.findMany = async () => [];
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;

prisma.studyCenter.findMany = async ({ where } = {}) => {
  return syntheticCenters.filter((c) => {
    if (where?.organizationId && c.organizationId !== where.organizationId) return false;
    if (where?.referredBy?.in && !where.referredBy.in.includes(c.referredBy)) return false;
    if (where?.OR) {
      const ok = where.OR.some((clause) => {
        if (clause.referredBy?.in && clause.referredBy.in.includes(c.referredBy)) return true;
        if (clause.branchName?.equals && c.branchName.toLowerCase() === clause.branchName.equals.toLowerCase()) return true;
        return false;
      });
      if (!ok) return false;
    }
    return true;
  });
};

prisma.enrollmentDraft = prisma.enrollmentDraft || {};
prisma.enrollmentDraft.findMany = async (args = {}) => {
  draftFindManyCalls.push(args);
  const where = args.where || {};
  return syntheticDrafts.filter((d) => {
    if (where.organizationId && d.organizationId !== where.organizationId) return false;
    if (typeof where.studyCenterId === 'string' && d.studyCenterId !== where.studyCenterId) return false;
    if (where.studyCenterId?.in && !where.studyCenterId.in.includes(d.studyCenterId)) return false;
    return true;
  });
};

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/enrollment', enrollmentRoutes);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('1. center_admin: where is exactly { organizationId, studyCenterId } and items include studyCenter', async () => {
  const srv = await startServer();
  draftFindManyCalls.length = 0;
  try {
    const token = generateToken('center-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/drafts`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.data.length, 1);
    assert.equal(json.data[0].studyCenter?.name, 'Alpha Centre');

    assert.equal(draftFindManyCalls.length, 1);
    assert.deepEqual(draftFindManyCalls[0].where, {
      organizationId: 'org-1',
      studyCenterId: 'center-a-1',
    });
    assert.ok(draftFindManyCalls[0].include?.studyCenter);
  } finally {
    await srv.close();
  }
});

test('2. Branch-scoped ops user: where.studyCenterId is { in: [...] } limited to branch centers', async () => {
  const srv = await startServer();
  draftFindManyCalls.length = 0;
  try {
    const token = generateToken('ops-branch-a');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/drafts`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.data.length, 2);

    assert.equal(draftFindManyCalls.length, 1);
    assert.equal(draftFindManyCalls[0].where.organizationId, 'org-1');
    assert.deepEqual(
      [...draftFindManyCalls[0].where.studyCenterId.in].sort(),
      ['center-a-1', 'center-a-2']
    );
  } finally {
    await srv.close();
  }
});

test('3. Sales user: where.studyCenterId is { in: [...] } limited to hierarchy-referred centers', async () => {
  const srv = await startServer();
  draftFindManyCalls.length = 0;
  try {
    const token = generateToken('sales-lead-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/drafts`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.data.length, 2);

    assert.equal(draftFindManyCalls.length, 1);
    assert.deepEqual(
      [...draftFindManyCalls[0].where.studyCenterId.in].sort(),
      ['center-a-1', 'center-a-2']
    );
  } finally {
    await srv.close();
  }
});

test('4. Org admin / Main Office: where has organizationId and NO studyCenterId filter', async () => {
  const srv = await startServer();
  draftFindManyCalls.length = 0;
  try {
    const token = generateToken('org-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/drafts`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.data.length, 3);

    assert.equal(draftFindManyCalls.length, 1);
    assert.deepEqual(draftFindManyCalls[0].where, { organizationId: 'org-1' });
    assert.equal('studyCenterId' in draftFindManyCalls[0].where, false);
  } finally {
    await srv.close();
  }
});

test('5. Disallowed role (student) gets 403 on GET /enrollment/drafts', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('student-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/drafts`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 403);
  } finally {
    await srv.close();
  }
});

test('6. POST /enrollment/drafts rejects non-centre role (ops_admin) with 403', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('ops-branch-a');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/drafts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ studentName: 'Blocked Draft' }),
    });
    assert.equal(res.status, 403);
  } finally {
    await srv.close();
  }
});
