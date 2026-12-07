import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import payrollRoutes from '../dist/routes/payrollRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.JWT_SECRET = 'PayslipEmployeePrivacyTestSecret_2026_9f8a7b6c';

const users = {
  'emp-1': {
    id: 'emp-1',
    userId: 'EMP0001',
    email: 'employee.one@example.test',
    name: 'Synthetic Employee',
    role: 'employee',
    status: 'active',
    organizationId: 'org-1',
    branchId: null,
    isMainOffice: true,
    departmentId: 'dept-sales',
    studyCenterId: null,
    department: { id: 'dept-sales', name: 'Sales', type: 'sales' },
    branch: null,
    designationRef: null,
    studyCenter: null,
    subDepartment: null,
    managedDepartments: [],
    managedSubDepartments: [],
    managedBranch: null,
    subordinates: [],
  },
  'hr-1': {
    id: 'hr-1',
    userId: 'HR0001',
    email: 'hr.admin@example.test',
    name: 'Synthetic HR Admin',
    role: 'hr_admin',
    status: 'active',
    organizationId: 'org-1',
    branchId: null,
    isMainOffice: true,
    departmentId: 'dept-hr',
    studyCenterId: null,
    department: { id: 'dept-hr', name: 'Human Resources', type: 'hr' },
    branch: null,
    designationRef: null,
    studyCenter: null,
    subDepartment: null,
    managedDepartments: [],
    managedSubDepartments: [],
    managedBranch: null,
    subordinates: [],
  },
};

const syntheticPayrolls = [
  'draft',
  'processed',
  'confirmed',
  'transferred_to_finance',
  'paid',
].map((status, idx) => ({
  id: `pay-${status}`,
  organizationId: 'org-1',
  employeeId: 'emp-1',
  month: `2026-0${idx + 1}`,
  status,
  basicSalary: 50000,
  netSalary: 48000,
  arrears: 0,
  allowances: {},
  deductions: {},
  createdAt: new Date(Date.UTC(2026, idx, 1)),
  organization: { id: 'org-1', name: 'Test Org', address: null, email: null, phone: null },
  user: {
    id: 'emp-1',
    userId: 'EMP0001',
    name: 'Synthetic Employee',
    email: 'employee.one@example.test',
    designation: 'Executive',
    departmentId: 'dept-sales',
    department: { id: 'dept-sales', name: 'Sales' },
    status: 'active',
    remarks: null,
    employeeProfileDetail: null,
  },
  confirmer: null,
  financeApprover: null,
  processor: null,
  transferer: null,
}));

function matchesPayrollWhere(row, where = {}) {
  if (!where) return true;
  if (where.organizationId && row.organizationId !== where.organizationId) return false;
  if (typeof where.employeeId === 'string' && row.employeeId !== where.employeeId) return false;
  if (where.employeeId?.in && !where.employeeId.in.includes(row.employeeId)) return false;
  if (where.month && row.month !== where.month) return false;
  if (typeof where.status === 'string' && row.status !== where.status) return false;
  if (where.status?.in && !where.status.in.includes(row.status)) return false;
  return true;
}

prisma.user.findUnique = async ({ where }) => (where?.id ? users[where.id] || null : null);
prisma.branch.findFirst = async () => null;
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;
prisma.payroll.findMany = async ({ where, skip = 0, take } = {}) => {
  const rows = syntheticPayrolls.filter((r) => matchesPayrollWhere(r, where));
  return typeof take === 'number' ? rows.slice(skip, skip + take) : rows;
};
prisma.payroll.count = async ({ where } = {}) =>
  syntheticPayrolls.filter((r) => matchesPayrollWhere(r, where)).length;
prisma.payroll.findUnique = async ({ where } = {}) =>
  syntheticPayrolls.find((r) => r.id === where?.id) || null;

async function startPayrollServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/payroll', payrollRoutes);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('Employee self-view GET /api/v1/payroll returns ONLY confirmed and paid payslips and blocks status=draft widening', async () => {
  const { server, baseUrl } = await startPayrollServer();
  try {
    const token = generateToken('emp-1');
    const headers = { Authorization: `Bearer ${token}` };

    // Default self-view list: only confirmed and paid
    const allRes = await fetch(`${baseUrl}/api/v1/payroll?employeeId=emp-1`, { headers });
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.deepEqual(
      allBody.data.map((p) => p.status).sort(),
      ['confirmed', 'paid']
    );
    assert.equal(allBody.pagination.total, 2);

    // Asking for status=draft / processed / transferred_to_finance must return zero rows
    for (const hiddenStatus of ['draft', 'processed', 'transferred_to_finance']) {
      const res = await fetch(`${baseUrl}/api/v1/payroll?employeeId=emp-1&status=${hiddenStatus}`, { headers });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.data.length, 0, `Self-view with status=${hiddenStatus} must return 0 rows`);
      assert.equal(body.pagination.total, 0);
    }

    // Asking for status=paid returns only paid
    const paidRes = await fetch(`${baseUrl}/api/v1/payroll?employeeId=emp-1&status=paid`, { headers });
    assert.equal(paidRes.status, 200);
    const paidBody = await paidRes.json();
    assert.deepEqual(paidBody.data.map((p) => p.status), ['paid']);
  } finally {
    server.close();
  }
});

test('Employee self-view GET /api/v1/payroll/:id returns 404 for own non-final payslips and 200 for confirmed/paid', async () => {
  const { server, baseUrl } = await startPayrollServer();
  try {
    const token = generateToken('emp-1');
    const headers = { Authorization: `Bearer ${token}` };

    for (const hiddenStatus of ['draft', 'processed', 'transferred_to_finance']) {
      const res = await fetch(`${baseUrl}/api/v1/payroll/pay-${hiddenStatus}`, { headers });
      assert.equal(res.status, 404, `Self-view GET /payroll/:id for ${hiddenStatus} must return 404`);
      const body = await res.json();
      assert.deepEqual(body, { success: false, message: 'Payroll record not found' });
    }

    for (const visibleStatus of ['confirmed', 'paid']) {
      const res = await fetch(`${baseUrl}/api/v1/payroll/pay-${visibleStatus}`, { headers });
      assert.equal(res.status, 200, `Self-view GET /payroll/:id for ${visibleStatus} must return 200`);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.status, visibleStatus);
    }
  } finally {
    server.close();
  }
});

test('Payroll-authorized user still sees all statuses on GET /api/v1/payroll and can fetch draft by id', async () => {
  const { server, baseUrl } = await startPayrollServer();
  try {
    const token = generateToken('hr-1');
    const headers = { Authorization: `Bearer ${token}` };

    const allRes = await fetch(`${baseUrl}/api/v1/payroll?employeeId=emp-1`, { headers });
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.deepEqual(
      allBody.data.map((p) => p.status).sort(),
      ['confirmed', 'draft', 'paid', 'processed', 'transferred_to_finance']
    );
    assert.equal(allBody.pagination.total, 5);

    const draftListRes = await fetch(`${baseUrl}/api/v1/payroll?employeeId=emp-1&status=draft`, { headers });
    assert.equal(draftListRes.status, 200);
    const draftListBody = await draftListRes.json();
    assert.deepEqual(draftListBody.data.map((p) => p.status), ['draft']);

    const draftByIdRes = await fetch(`${baseUrl}/api/v1/payroll/pay-draft`, { headers });
    assert.equal(draftByIdRes.status, 200);
    const draftByIdBody = await draftByIdRes.json();
    assert.equal(draftByIdBody.data.status, 'draft');
  } finally {
    server.close();
  }
});
