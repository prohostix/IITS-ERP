import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import operationsRoutes from '../dist/routes/operationsRoutes.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.JWT_SECRET = 'StudyCentersCountsTestSecret_2026_9f8a7b6c';

// Synthetic in-memory dataset: 65 centers across 2 branches in org-1
// Branch A: 25 centers (15 active, 6 pending/pending_verification/pending_payment, 4 inactive/suspended)
// Branch B: 40 centers (30 active, 5 pending, 5 deactive)
const syntheticCenters = [];
for (let i = 1; i <= 25; i++) {
  let status = 'active';
  if (i > 15 && i <= 17) status = 'pending';
  else if (i > 17 && i <= 19) status = 'pending_verification';
  else if (i > 19 && i <= 21) status = 'pending_payment';
  else if (i > 21 && i <= 23) status = 'inactive';
  else if (i > 23) status = 'suspended';
  syntheticCenters.push({
    id: `center-a-${i}`,
    name: `Branch A Center ${i}`,
    code: `SCA${String(i).padStart(3, '0')}`,
    organizationId: 'org-1',
    status,
    branchName: 'Branch A',
    referredBy: 'staff-a',
    universityIds: i <= 10 ? ['uni-1'] : ['uni-2'],
    createdAt: new Date(Date.UTC(2026, 0, i)),
    referrer: null,
  });
}
for (let i = 1; i <= 40; i++) {
  let status = 'active';
  if (i > 30 && i <= 35) status = 'pending';
  else if (i > 35) status = 'deactive';
  syntheticCenters.push({
    id: `center-b-${i}`,
    name: `Branch B Center ${i}`,
    code: `SCB${String(i).padStart(3, '0')}`,
    organizationId: 'org-1',
    status,
    branchName: 'Branch B',
    referredBy: 'staff-b',
    universityIds: i <= 5 ? ['uni-1'] : ['uni-2'],
    createdAt: new Date(Date.UTC(2026, 1, (i % 28) + 1)),
    referrer: null,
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
  if (where.universityIds?.has && !center.universityIds.includes(where.universityIds.has)) return false;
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

prisma.user.findUnique = async ({ where }) => {
  if (where?.id) return users[where.id] || null;
  return null;
};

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

prisma.studyCenter.findMany = async ({ where, skip = 0, take } = {}) => {
  const filtered = syntheticCenters.filter((c) => matchesWhere(c, where));
  if (typeof take === 'number') return filtered.slice(skip, skip + take);
  return filtered;
};

prisma.studyCenter.count = async ({ where } = {}) => {
  return syntheticCenters.filter((c) => matchesWhere(c, where)).length;
};

prisma.studyCenter.groupBy = async ({ where } = {}) => {
  const filtered = syntheticCenters.filter((c) => matchesWhere(c, where));
  const map = new Map();
  for (const c of filtered) {
    map.set(c.status, (map.get(c.status) || 0) + 1);
  }
  return Array.from(map.entries()).map(([status, count]) => ({
    status,
    _count: { _all: count },
  }));
};

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/operations', operationsRoutes);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('GET /operations/centers/counts matches GET /operations/centers total for global/Main Office and supports pagination', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const token = generateToken('global-admin');
    const headers = { Authorization: `Bearer ${token}` };

    const [page1Res, page2Res, countsRes, pendingListRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/operations/centers?page=1&limit=50`, { headers }),
      fetch(`${baseUrl}/api/v1/operations/centers?page=2&limit=50`, { headers }),
      fetch(`${baseUrl}/api/v1/operations/centers/counts`, { headers }),
      fetch(`${baseUrl}/api/v1/operations/centers?page=1&limit=50&status=pending`, { headers }),
    ]);

    assert.equal(page1Res.status, 200);
    assert.equal(page2Res.status, 200);
    assert.equal(countsRes.status, 200);
    assert.equal(pendingListRes.status, 200);

    const page1 = await page1Res.json();
    const page2 = await page2Res.json();
    const counts = await countsRes.json();
    const pendingList = await pendingListRes.json();

    assert.equal(page1.data.length, 50);
    assert.equal(page2.data.length, 15);
    assert.equal(page1.pagination.total, 65);
    assert.equal(page1.pagination.totalPages, 2);

    assert.equal(counts.total, page1.pagination.total);
    assert.equal(counts.active, 45);
    assert.equal(counts.pending, 11);
    assert.equal(counts.deactive, 9);
    assert.equal(pendingList.pagination.total, counts.pending);
  } finally {
    server.close();
  }
});

test('GET /operations/centers/counts matches branch-scoped list total and never widens for branch users', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const token = generateToken('branch-a-mgr');
    const headers = { Authorization: `Bearer ${token}` };

    const [listRes, countsRes, widenAttemptRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/operations/centers?page=1&limit=50`, { headers }),
      fetch(`${baseUrl}/api/v1/operations/centers/counts`, { headers }),
      fetch(`${baseUrl}/api/v1/operations/centers/counts?branchId=branch-b`, { headers }),
    ]);

    assert.equal(listRes.status, 200);
    assert.equal(countsRes.status, 200);
    assert.equal(widenAttemptRes.status, 200);

    const list = await listRes.json();
    const counts = await countsRes.json();
    const widenAttempt = await widenAttemptRes.json();

    assert.equal(list.pagination.total, 25);
    assert.equal(counts.total, list.pagination.total);
    assert.equal(counts.active, 15);
    assert.equal(counts.pending, 6);
    assert.equal(counts.deactive, 4);

    // Narrow-only: branchId=branch-b query param cannot widen a branch_manager's counts
    assert.equal(widenAttempt.total, 25);
    assert.equal(widenAttempt.active, 15);
  } finally {
    server.close();
  }
});
