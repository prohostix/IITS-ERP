import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import operationsRoutes from '../dist/routes/operationsRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'CenterOptionsTestSecret_2026_9f8a7b6c1234';

// Synthetic dataset: 75 active centers (30 in Branch A, 45 in Branch B) + 5 inactive centers in Branch B
const syntheticCenters = [];
for (let i = 1; i <= 75; i++) {
  const isBranchA = i <= 30;
  syntheticCenters.push({
    id: `center-active-${i}`,
    name: `Center ${String(i).padStart(3, '0')}`,
    code: `SC${String(i).padStart(3, '0')}`,
    organizationId: 'org-1',
    status: 'active',
    branchName: isBranchA ? 'Branch A' : 'Branch B',
    referredBy: isBranchA ? 'staff-a' : 'staff-b',
    universityIds: ['uni-1'],
    createdAt: new Date(Date.UTC(2026, 0, (i % 28) + 1)),
    referrer: {
      id: isBranchA ? 'staff-a' : 'staff-b',
      name: isBranchA ? 'Staff A' : 'Staff B',
      branch: { id: isBranchA ? 'branch-a' : 'branch-b', name: isBranchA ? 'Branch A' : 'Branch B' },
      designationRef: null,
    },
  });
}
for (let i = 1; i <= 5; i++) {
  syntheticCenters.push({
    id: `center-inactive-${i}`,
    name: `Archived Center ${i}`,
    code: `SCA${i}`,
    organizationId: 'org-1',
    status: 'inactive',
    branchName: 'Branch B',
    referredBy: 'staff-b',
    universityIds: ['uni-1'],
    createdAt: new Date(Date.UTC(2025, 11, i)),
    referrer: {
      id: 'staff-b',
      name: 'Staff B',
      branch: { id: 'branch-b', name: 'Branch B' },
      designationRef: null,
    },
  });
}

const users = {
  'global-admin': {
    id: 'global-admin',
    email: 'global@example.test',
    name: 'Global Admin',
    role: 'org_admin',
    status: 'active',
    organizationId: 'org-1',
    branchId: null,
    isMainOffice: true,
    departmentId: null,
    studyCenterId: null,
    department: null,
    branch: null,
    designationRef: null,
    studyCenter: null,
    subDepartment: null,
    managedDepartments: [],
    managedSubDepartments: [],
    managedBranch: null,
    subordinates: [],
  },
  'branch-a-mgr': {
    id: 'branch-a-mgr',
    email: 'brancha@example.test',
    name: 'Branch A Manager',
    role: 'branch_manager',
    status: 'active',
    organizationId: 'org-1',
    branchId: 'branch-a',
    isMainOffice: false,
    departmentId: null,
    studyCenterId: null,
    department: null,
    branch: { id: 'branch-a', name: 'Branch A' },
    designationRef: null,
    studyCenter: null,
    subDepartment: null,
    managedDepartments: [],
    managedSubDepartments: [],
    managedBranch: { id: 'branch-a', name: 'Branch A' },
    subordinates: [],
  },
};

function matchesWhere(center, where = {}) {
  if (!where) return true;
  if (where.organizationId && center.organizationId !== where.organizationId) return false;
  if (where.id?.in && !where.id.in.includes(center.id)) return false;
  if (typeof where.status === 'string' && center.status !== where.status) return false;
  if (where.status?.in && !where.status.in.includes(center.status)) return false;
  if (where.OR) {
    const anyMatch = where.OR.some((clause) => {
      if (clause.referredBy?.in && clause.referredBy.in.includes(center.referredBy)) return true;
      if (clause.branchName?.equals && center.branchName.toLowerCase() === clause.branchName.equals.toLowerCase()) return true;
      return false;
    });
    if (!anyMatch) return false;
  }
  return true;
}

const findManyCalls = [];
const findUniqueCalls = [];

prisma.user.findUnique = async ({ where }) => users[where?.id] || null;
prisma.user.findMany = async ({ where } = {}) => {
  const staff = [
    { id: 'staff-a', branchId: 'branch-a', organizationId: 'org-1', designationRef: null },
    { id: 'staff-b', branchId: 'branch-b', organizationId: 'org-1', designationRef: null },
  ];
  const branchId = where?.OR?.[0]?.branchId || where?.branchId;
  if (branchId) return staff.filter((s) => s.branchId === branchId);
  return staff;
};
prisma.branch.findUnique = async ({ where }) => {
  if (where?.id === 'branch-a') return { id: 'branch-a', name: 'Branch A', organizationId: 'org-1', managerId: 'branch-a-mgr' };
  if (where?.id === 'branch-b') return { id: 'branch-b', name: 'Branch B', organizationId: 'org-1', managerId: null };
  return null;
};
prisma.branch.findFirst = async ({ where }) => {
  if (where?.managerId === 'branch-a-mgr') return { id: 'branch-a', name: 'Branch A', organizationId: 'org-1', managerId: 'branch-a-mgr' };
  return null;
};
prisma.branch.findMany = async () => [
  { id: 'branch-a', name: 'Branch A', organizationId: 'org-1', managerId: 'branch-a-mgr' },
  { id: 'branch-b', name: 'Branch B', organizationId: 'org-1', managerId: null },
];
prisma.designation.findMany = async () => [];
prisma.studyCenterInvite.findMany = async () => [];
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;

prisma.studyCenter.findMany = async (args = {}) => {
  findManyCalls.push(args);
  const filtered = syntheticCenters.filter((c) => matchesWhere(c, args.where));
  const skip = args.skip || 0;
  if (typeof args.take === 'number') return filtered.slice(skip, skip + args.take);
  return filtered;
};
prisma.studyCenter.count = async ({ where } = {}) =>
  syntheticCenters.filter((c) => matchesWhere(c, where)).length;
prisma.studyCenter.findUnique = async (args) => {
  findUniqueCalls.push(args);
  return null;
};

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/operations', operationsRoutes);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('1 & 3 & 6. GET /operations/centers/options?status=active lifts 50-cap (returns all 75), avoids :id route, and returns lightweight shape', async () => {
  const srv = await startServer();
  findManyCalls.length = 0;
  findUniqueCalls.length = 0;
  try {
    const token = generateToken('global-admin');
    const res = await fetch(`${srv.baseUrl}/api/v1/operations/centers/options?status=active`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.count, 75);
    assert.equal(json.data.length, 75);

    // Route order: must NOT hit /:id (findUnique never called)
    assert.equal(findUniqueCalls.length, 0);

    // Captured findMany call for options has NO skip/take and orders by name asc
    const optionsCall = findManyCalls.find((c) => c.orderBy?.name === 'asc');
    assert.ok(optionsCall, 'Expected findMany call with orderBy name asc');
    assert.equal(optionsCall.take, undefined);
    assert.equal(optionsCall.skip, undefined);
    assert.equal(optionsCall.where.status, 'active');

    // Shape check
    const first = json.data[0];
    assert.deepEqual(Object.keys(first).sort(), [
      'branchName',
      'code',
      'id',
      'name',
      'resolvedBranchId',
      'resolvedBranchName',
      'status',
    ]);
    assert.equal(first.resolvedBranchId, 'branch-a');
    assert.equal(first.resolvedBranchName, 'Branch A');
  } finally {
    await srv.close();
  }
});

test('2. GET /operations/centers list endpoint still paginates with take: 50 by default', async () => {
  const srv = await startServer();
  findManyCalls.length = 0;
  try {
    const token = generateToken('global-admin');
    const res = await fetch(`${srv.baseUrl}/api/v1/operations/centers`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.data.length, 50);

    const listCall = findManyCalls.find((c) => c.orderBy?.createdAt === 'desc');
    assert.ok(listCall, 'Expected list endpoint findMany call');
    assert.equal(listCall.take, 50);
    assert.equal(listCall.skip, 0);
  } finally {
    await srv.close();
  }
});

test('4. GET /operations/centers/options without status param sends no status filter and includes historical centers', async () => {
  const srv = await startServer();
  findManyCalls.length = 0;
  try {
    const token = generateToken('global-admin');
    const res = await fetch(`${srv.baseUrl}/api/v1/operations/centers/options`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.count, 80); // 75 active + 5 inactive
    assert.equal(json.data.length, 80);

    const optionsCall = findManyCalls.find((c) => c.orderBy?.name === 'asc');
    assert.ok(optionsCall);
    assert.equal(optionsCall.where.status, undefined);
  } finally {
    await srv.close();
  }
});

test('5. Branch-scoped user gets id-in-centerIds restriction on /operations/centers/options matching list endpoint', async () => {
  const srv = await startServer();
  findManyCalls.length = 0;
  try {
    const token = generateToken('branch-a-mgr');
    const res = await fetch(`${srv.baseUrl}/api/v1/operations/centers/options?status=active`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    // Only Branch A's 30 active centers returned
    assert.equal(json.count, 30);
    assert.equal(json.data.length, 30);
    assert.ok(json.data.every((c) => c.resolvedBranchId === 'branch-a'));

    const optionsCall = findManyCalls.find((c) => c.orderBy?.name === 'asc');
    assert.ok(optionsCall);
    assert.ok(Array.isArray(optionsCall.where.id?.in), 'Expected where.id.in branch scope restriction');
    assert.equal(optionsCall.where.id.in.length, 30);
  } finally {
    await srv.close();
  }
});
