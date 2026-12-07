import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import authRoutes from '../dist/routes/authRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { hashPassword } from '../dist/utils/authUtils.js';

process.env.JWT_SECRET = 'UserIdLoginValidationTestSecret_2026_9f8a7b6c';

const syntheticPassword = 'TestPassword!2026';
const passwordHash = await hashPassword(syntheticPassword);

const syntheticCenterUser = {
  id: 'u-center-1',
  userId: 'IITSRPS0141',
  name: 'Synthetic Center Admin',
  email: 'center.admin@example.test',
  password: passwordHash,
  role: 'center_admin',
  status: 'active',
  organizationId: 'org-test',
  departmentId: null,
  subDepartmentId: null,
  studyCenterId: 'sc-test-1',
  branchId: null,
  organization: { id: 'org-test', name: 'Test Org' },
  department: null,
  subDepartment: null,
  designationRef: null,
  managedDepartments: [],
  managedBranch: null,
};

let findFirstCalls = [];

prisma.user.findFirst = async ({ where }) => {
  findFirstCalls.push(where);
  const orClauses = where?.OR || [];
  for (const clause of orClauses) {
    if (clause.email && clause.email === syntheticCenterUser.email) return { ...syntheticCenterUser };
    if (clause.userId && clause.userId === syntheticCenterUser.userId) return { ...syntheticCenterUser };
  }
  return null;
};

prisma.user.update = async ({ data }) => ({ ...syntheticCenterUser, ...data });
prisma.studyCenter.findUnique = async () => ({ id: 'sc-test-1', name: 'Synthetic Center', status: 'active' });
prisma.refreshToken.create = async ({ data }) => ({ id: 'rt-1', ...data });
prisma.auditLog.create = async ({ data }) => ({ id: 'al-1', ...data });

async function startAuthServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', authRoutes);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('POST /api/v1/auth/login accepts userId (e.g. IITSRPS0141) and normal email, and controller lookup succeeds for both', async () => {
  const { server, baseUrl } = await startAuthServer();
  try {
    findFirstCalls = [];

    // 1. userId passes validation, reaches controller, and logs in
    const userIdRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'IITSRPS0141', password: syntheticPassword }),
    });
    assert.equal(userIdRes.status, 200);
    const userIdBody = await userIdRes.json();
    assert.equal(userIdBody.success, true);
    assert.ok(userIdBody.data?.token, 'userId login should return a token');
    assert.equal(userIdBody.data.user.id, 'u-center-1');
    assert.equal(userIdBody.data.user.email, 'center.admin@example.test');

    // 2. normal email passes validation, reaches controller, and logs in
    const emailRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'center.admin@example.test', password: syntheticPassword }),
    });
    assert.equal(emailRes.status, 200);
    const emailBody = await emailRes.json();
    assert.equal(emailBody.success, true);
    assert.ok(emailBody.data?.token, 'email login should return a token');
    assert.equal(emailBody.data.user.email, 'center.admin@example.test');

    // Confirm both lookups reached prisma.user.findFirst with OR: [{ email }, { userId }]
    assert.equal(findFirstCalls.length, 2);
  } finally {
    server.close();
  }
});

test('POST /api/v1/auth/login rejects clearly invalid identifiers and extra fields with 400 before controller', async () => {
  const { server, baseUrl } = await startAuthServer();
  try {
    findFirstCalls = [];

    const invalidInputs = [
      '',
      '   ',
      'IITS RPS 0141',
      'a'.repeat(255),
      '<script>alert(1)</script>',
      'IITS<>0141',
      'ab',
    ];

    for (const bad of invalidInputs) {
      const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: bad, password: syntheticPassword }),
      });
      assert.equal(res.status, 400, `Expected 400 for invalid identifier: ${JSON.stringify(bad)}`);
    }

    // .strict() still rejects unknown fields
    const strictRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'IITSRPS0141', password: syntheticPassword, role: 'superadmin' }),
    });
    assert.equal(strictRes.status, 400);

    // None of the invalid inputs should have reached the controller's DB lookup
    assert.equal(findFirstCalls.length, 0);
  } finally {
    server.close();
  }
});
