import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import userRoutes from '../dist/routes/userRoutes.js';
import salesRoutes from '../dist/routes/salesRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.JWT_SECRET = 'UserSearchLeaderboardTestSecret_2026_9f8a7b6c';

const syntheticUsers = [
  {
    id: 'hr-admin-1',
    userId: 'HR001',
    name: 'HR Admin',
    email: 'hr@example.test',
    role: 'hr_admin',
    designation: 'HR Admin',
    status: 'active',
    organizationId: 'org-1',
    departmentId: 'dept-hr',
    branchId: null,
    isMainOffice: true,
    reportingTo: null,
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 1)),
    department: { id: 'dept-hr', name: 'HR', type: 'hr' },
    organization: { name: 'Test Org' },
    branch: null,
    designationRef: null,
    studyCenter: null,
    subDepartment: null,
    managedDepartments: [],
    managedSubDepartments: [],
    managedBranch: null,
    subordinates: [],
  },
  {
    id: 'emp-null-status',
    userId: 'EMP002',
    name: 'Isha Legacy',
    email: 'isha.legacy@example.test',
    role: 'employee',
    designation: 'Counselor',
    status: null, // legacy row with null status
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    isMainOffice: true,
    reportingTo: null,
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 2)),
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    organization: { name: 'Test Org' },
  },
  {
    id: 'emp-empty-status',
    userId: 'EMP003',
    name: 'Isha Empty',
    email: 'isha.empty@example.test',
    role: 'employee',
    designation: 'BDE',
    status: '', // legacy row with empty string status
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    isMainOffice: true,
    reportingTo: null,
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 3)),
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    organization: { name: 'Test Org' },
  },
  {
    id: 'emp-suspended',
    userId: 'EMP004',
    name: 'Isha Suspended',
    email: 'isha.suspended@example.test',
    role: 'employee',
    designation: 'BDE',
    status: 'suspended',
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    isMainOffice: true,
    reportingTo: null,
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 4)),
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    organization: { name: 'Test Org' },
  },
  {
    id: 'emp-resigned',
    userId: 'EMP005',
    name: 'Resigned Staff',
    email: 'resigned@example.test',
    role: 'employee',
    designation: 'BDE',
    status: 'resigned',
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    isMainOffice: true,
    reportingTo: null,
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 5)),
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    organization: { name: 'Test Org' },
  },
  {
    id: 'sales-lead-1',
    userId: 'SL001',
    name: 'Team Lead One',
    email: 'lead@example.test',
    role: 'sales_admin',
    designation: 'Sales Lead',
    status: 'active',
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    isMainOffice: true,
    reportingTo: null,
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 6)),
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    organization: { name: 'Test Org' },
    branch: null,
    designationRef: null,
    studyCenter: null,
    subDepartment: null,
    managedDepartments: [],
    managedSubDepartments: [],
    managedBranch: null,
    subordinates: [],
  },
  {
    id: 'mgr-1',
    userId: 'MGR001',
    name: 'Manager Alpha',
    email: 'mgr@example.test',
    role: 'team_leader',
    designation: 'Team Leader',
    status: 'active',
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    isMainOffice: true,
    reportingTo: 'sales-lead-1',
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 7)),
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    organization: { name: 'Test Org' },
  },
  {
    id: 'rep-1',
    userId: 'REP001',
    name: 'Rep Beta',
    email: 'rep@example.test',
    role: 'bde',
    designation: 'BDE',
    status: 'active',
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    isMainOffice: true,
    reportingTo: 'mgr-1',
    designationId: null,
    createdAt: new Date(Date.UTC(2026, 0, 8)),
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    organization: { name: 'Test Org' },
  },
];

const syntheticTargets = [
  {
    id: 't-mgr-1',
    organizationId: 'org-1',
    employeeId: 'mgr-1',
    departmentId: null,
    centerId: null,
    type: 'admissions',
    period: 'all',
    target: 10,
    achieved: 0,
    status: 'active',
    createdAt: new Date(Date.UTC(2026, 0, 1)),
  },
  {
    id: 't-rep-1',
    organizationId: 'org-1',
    employeeId: 'rep-1',
    departmentId: null,
    centerId: null,
    type: 'admissions',
    period: 'all',
    target: 10,
    achieved: 0,
    status: 'active',
    createdAt: new Date(Date.UTC(2026, 0, 1)),
  },
];

// 2 admissions by mgr-1, 6 admissions by rep-1 (mgr-1's downline)
const syntheticEnrollments = [
  ...Array.from({ length: 2 }, (_, i) => ({
    id: `enr-mgr-${i + 1}`,
    organizationId: 'org-1',
    salesUserId: 'mgr-1',
    studyCenterId: null,
    sessionId: null,
    totalFee: 10000,
    status: 'enrolled',
    studentName: `Student M${i + 1}`,
    studentPhone: '0000000000',
    enrollmentNumber: `M${i + 1}`,
    admissionDate: new Date(Date.UTC(2026, 1, i + 1)),
    enrolledAt: new Date(Date.UTC(2026, 1, i + 1)),
    createdAt: new Date(Date.UTC(2026, 1, i + 1)),
    student: { referredBy: 'mgr-1' },
    program: { id: 'p-1', name: 'MBA', universityId: 'u-1', university: { name: 'Uni' } },
    studyCenter: null,
    session: { name: '2026' },
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `enr-rep-${i + 1}`,
    organizationId: 'org-1',
    salesUserId: 'rep-1',
    studyCenterId: null,
    sessionId: null,
    totalFee: 10000,
    status: 'enrolled',
    studentName: `Student R${i + 1}`,
    studentPhone: '0000000000',
    enrollmentNumber: `R${i + 1}`,
    admissionDate: new Date(Date.UTC(2026, 1, i + 1)),
    enrolledAt: new Date(Date.UTC(2026, 1, i + 1)),
    createdAt: new Date(Date.UTC(2026, 1, i + 1)),
    student: { referredBy: 'rep-1' },
    program: { id: 'p-1', name: 'MBA', universityId: 'u-1', university: { name: 'Uni' } },
    studyCenter: null,
    session: { name: '2026' },
  })),
];

function matchUserWhere(u, where = {}) {
  if (!where) return true;
  if (where.organizationId && u.organizationId !== where.organizationId) return false;
  if (where.id?.in && !where.id.in.includes(u.id)) return false;
  if (typeof where.role === 'string' && u.role !== where.role) return false;
  if (where.role?.notIn && where.role.notIn.includes(u.role)) return false;
  if (where.departmentId && u.departmentId !== where.departmentId) return false;
  if (typeof where.status === 'string' && u.status !== where.status) return false;
  if (where.status === null && u.status !== null) return false;
  if (where.status?.not && u.status === where.status.not) return false;
  if (where.name?.contains && !String(u.name || '').toLowerCase().includes(where.name.contains.toLowerCase())) return false;
  if (where.email?.contains && !String(u.email || '').toLowerCase().includes(where.email.contains.toLowerCase())) return false;
  if (where.userId?.contains && !String(u.userId || '').toLowerCase().includes(where.userId.contains.toLowerCase())) return false;
  if (where.designation?.contains && !String(u.designation || '').toLowerCase().includes(where.designation.contains.toLowerCase())) return false;
  if (where.OR && !where.OR.some((clause) => matchUserWhere(u, clause))) return false;
  if (where.AND && !where.AND.every((clause) => matchUserWhere(u, clause))) return false;
  return true;
}

prisma.user.findUnique = async ({ where }) =>
  syntheticUsers.find((u) => u.id === where?.id) || null;
prisma.user.findMany = async ({ where, skip = 0, take } = {}) => {
  const rows = syntheticUsers.filter((u) => matchUserWhere(u, where));
  return typeof take === 'number' ? rows.slice(skip, skip + take) : rows;
};
prisma.user.count = async ({ where } = {}) =>
  syntheticUsers.filter((u) => matchUserWhere(u, where)).length;
prisma.branch.findFirst = async () => null;
prisma.branch.findMany = async () => [];
prisma.designation.findMany = async () => [];
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;
prisma.lead.findMany = async () => [];
prisma.studyCenter.findMany = async () => [];
prisma.target.findMany = async ({ where } = {}) => {
  if (where?.employeeId?.in) return syntheticTargets.filter((t) => where.employeeId.in.includes(t.employeeId));
  return syntheticTargets;
};
prisma.target.update = async ({ where, data }) => ({ id: where.id, ...data });
prisma.enrollment.findMany = async () => syntheticEnrollments;

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/users', userRoutes);
  app.use('/api/v1/sales', salesRoutes);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('GET /api/v1/users: status=active includes null/empty legacy statuses and combines cleanly with search', async () => {
  const { server, baseUrl } = await startServer();
  try {
    const token = generateToken('hr-admin-1');
    const headers = { Authorization: `Bearer ${token}` };

    const [allRes, activeRes, suspRes, resRes, searchActiveRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/users?limit=1`, { headers }),
      fetch(`${baseUrl}/api/v1/users?status=active`, { headers }),
      fetch(`${baseUrl}/api/v1/users?limit=1&status=suspended`, { headers }),
      fetch(`${baseUrl}/api/v1/users?limit=1&status=resigned`, { headers }),
      fetch(`${baseUrl}/api/v1/users?status=active&search=isha`, { headers }),
    ]);

    assert.equal(allRes.status, 200);
    assert.equal(activeRes.status, 200);
    assert.equal(suspRes.status, 200);
    assert.equal(resRes.status, 200);
    assert.equal(searchActiveRes.status, 200);

    const allBody = await allRes.json();
    const activeBody = await activeRes.json();
    const suspBody = await suspRes.json();
    const resBody = await resRes.json();
    const searchActiveBody = await searchActiveRes.json();

    assert.equal(allBody.pagination.total, 8);
    assert.equal(suspBody.pagination.total, 1);
    assert.equal(resBody.pagination.total, 1);
    // Active = All (8) - Suspended (1) - Resigned (1) = 6 (including null and '' statuses!)
    assert.equal(activeBody.pagination.total, 6);
    assert.ok(activeBody.data.some((u) => u.id === 'emp-null-status'));
    assert.ok(activeBody.data.some((u) => u.id === 'emp-empty-status'));
    assert.ok(!activeBody.data.some((u) => u.id === 'emp-suspended'));
    assert.ok(!activeBody.data.some((u) => u.id === 'emp-resigned'));

    // Combined status=active & search=isha returns only the 2 active Isha rows (not the suspended Isha)
    assert.equal(searchActiveBody.pagination.total, 2);
    assert.deepEqual(
      searchActiveBody.data.map((u) => u.id).sort(),
      ['emp-empty-status', 'emp-null-status']
    );
  } finally {
    server.close();
  }
});

test('GET /api/v1/sales/team-performance: returns both own and rolled-up team Target % and Score', async () => {
  const { server, baseUrl } = await startServer();
  try {
    const token = generateToken('sales-lead-1');
    const headers = { Authorization: `Bearer ${token}` };

    const res = await fetch(`${baseUrl}/api/v1/sales/team-performance`, { headers });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);

    const mgrRow = body.data.find((m) => m.id === 'mgr-1');
    const repRow = body.data.find((m) => m.id === 'rep-1');
    assert.ok(mgrRow, 'Manager row should be present');
    assert.ok(repRow, 'Rep row should be present');

    // Manager: 2 own admissions + 6 rep admissions = 8 team admissions out of target 10
    assert.equal(mgrRow.ownTargetAchieved, 2);
    assert.equal(mgrRow.targetAchieved, 8);
    assert.equal(mgrRow.ownTargetProgress, 20);
    assert.equal(mgrRow.targetProgress, 80);
    assert.equal(mgrRow.ownScore, 12); // round(20 * 0.6)
    assert.equal(mgrRow.score, 48);    // round(80 * 0.6)

    // Individual rep (no downline): own === team
    assert.equal(repRow.ownTargetAchieved, 6);
    assert.equal(repRow.targetAchieved, 6);
    assert.equal(repRow.ownTargetProgress, 60);
    assert.equal(repRow.targetProgress, 60);
    assert.equal(repRow.ownScore, 36);
    assert.equal(repRow.score, 36);
  } finally {
    server.close();
  }
});
