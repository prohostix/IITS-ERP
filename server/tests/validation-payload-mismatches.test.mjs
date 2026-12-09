import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import enrollmentRoutes from '../dist/routes/enrollmentRoutes.js';
import operationsRoutes from '../dist/routes/operationsRoutes.js';
import payrollRoutes from '../dist/routes/payrollRoutes.js';
import attendanceRoutes from '../dist/routes/attendanceRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'ValidationPayloadMismatchesTestSecret_2026_xyz987';

const usersById = {
  'center-admin-1': {
    id: 'center-admin-1',
    name: 'Center Admin',
    email: 'center@example.test',
    role: 'center_admin',
    status: 'active',
    organizationId: 'org-1',
    studyCenterId: 'center-1',
    isMainOffice: false,
    branchId: null,
  },
  'ops-admin-1': {
    id: 'ops-admin-1',
    name: 'Ops Admin',
    email: 'ops@example.test',
    role: 'ops_admin',
    status: 'active',
    organizationId: 'org-1',
    isMainOffice: true,
    branchId: null,
  },
  'hr-admin-1': {
    id: 'hr-admin-1',
    name: 'HR Admin',
    email: 'hr@example.test',
    role: 'hr_admin',
    status: 'active',
    organizationId: 'org-1',
    isMainOffice: true,
    branchId: null,
  },
  'emp-1': {
    id: 'emp-1',
    name: 'Regular Employee',
    email: 'emp@example.test',
    role: 'employee',
    status: 'active',
    organizationId: 'org-1',
    isMainOffice: true,
    branchId: null,
  },
};

const captured = {
  universityCreate: null,
  universityUpdate: null,
  programCreate: null,
  programUpdate: null,
};

// Stub Prisma delegates (zero DB connections)
prisma.user.findUnique = async ({ where }) => usersById[where?.id] || null;
prisma.branch.findFirst = async () => null;
prisma.branch.findMany = async () => [];
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;

prisma.studyCenter.findUnique = async () => ({
  id: 'center-1',
  name: 'Demo Center',
  status: 'approved',
  organizationId: 'org-1',
});
prisma.studyCenter.findFirst = async () => ({
  id: 'center-1',
  name: 'Demo Center',
  status: 'approved',
  organizationId: 'org-1',
});
prisma.enrollment.findUnique = async () => null;
prisma.enrollment.findFirst = async () => null;
prisma.enrollment.update = async ({ where, data }) => ({ id: where.id, ...data });

prisma.university.create = async ({ data }) => {
  captured.universityCreate = data;
  return { id: 'uni-new-1', ...data };
};
prisma.university.update = async ({ where, data }) => {
  captured.universityUpdate = data;
  return { id: where.id, ...data };
};

prisma.program.create = async ({ data }) => {
  captured.programCreate = data;
  return { id: 'prog-new-1', ...data };
};
prisma.program.update = async ({ where, data }) => {
  captured.programUpdate = data;
  return { id: where.id, ...data };
};

prisma.payroll.findUnique = async () => null;
prisma.payroll.findFirst = async () => null;
prisma.payroll.create = async ({ data }) => ({ id: 'pay-new-1', ...data });
prisma.attendance.findUnique = async () => null;
prisma.attendance.findFirst = async () => null;

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/enrollment', enrollmentRoutes);
  app.use('/api/v1/operations', operationsRoutes);
  app.use('/api/v1/payroll', payrollRoutes);
  app.use('/api/v1/attendance', attendanceRoutes);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('1. POST /enrollment/enroll with fixed client payload (Signature in documents, no studentSignature, currentlyWorking "Yes") passes validation', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('center-admin-1');
    const fixedClientPayload = {
      studentName: 'Aarav Nair',
      studentEmail: 'aarav.nair@example.test',
      studentPhone: '9876543210',
      studentAddress: 'Kochi, Kerala',
      specialisation: 'Finance',
      abcId: '123456789012',
      debId: 'DEB001',
      aadhaarNumber: '123456789012',
      dob: '2000-05-15',
      gender: 'Male',
      religion: 'Hindu',
      caste: 'General',
      fatherName: 'Rajesh Nair',
      motherName: 'Lakshmi Nair',
      parentMobile: '9876543211',
      studentPhoto: '/uploads/photo.jpg',
      admissionDate: '2026-12-09',
      pincode: '682001',
      alternativePhone: '',
      maritalStatus: 'Single',
      currentlyWorking: 'Yes',
      programId: 'prog-1',
      sessionId: 'sess-1',
      documents: [{ name: 'Signature', url: '/uploads/sig.png', reqName: 'Signature' }],
      educationalDetails: [],
      paymentMethod: 'wallet',
      totalFee: 35000,
    };
    assert.equal('studentSignature' in fixedClientPayload, false);

    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(fixedClientPayload),
    });
    const json = await res.json();
    assert.notEqual(
      json.message,
      'Validation failed',
      `Expected fixed enrollment payload to pass Zod validation, got: ${JSON.stringify(json)}`
    );
    assert.equal(json.errors, undefined);
  } finally {
    await srv.close();
  }
});

test('2. PUT /enrollment/enroll/:id with fixed edit payload (no id key, currentlyWorking "No") passes validation', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('center-admin-1');
    const fixedEditPayload = {
      studentName: 'Aarav Nair',
      studentEmail: 'aarav.nair@example.test',
      studentPhone: '9876543210',
      studentAddress: 'Kochi, Kerala',
      programId: 'prog-1',
      sessionId: 'sess-1',
      specialisation: 'Finance',
      currentlyWorking: 'No',
      documents: [{ name: 'Signature', url: '/uploads/sig.png', reqName: 'Signature' }],
      educationalDetails: [],
    };
    assert.equal('id' in fixedEditPayload, false);

    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll/enr-1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(fixedEditPayload),
    });
    const json = await res.json();
    assert.notEqual(
      json.message,
      'Validation failed',
      `Expected fixed edit payload to pass Zod validation, got: ${JSON.stringify(json)}`
    );
    assert.equal(json.errors, undefined);
  } finally {
    await srv.close();
  }
});

test('3. POST and PUT /operations/universities with address, contact, coordinatorName pass validation and persist to Prisma', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('ops-admin-1');
    captured.universityCreate = null;
    captured.universityUpdate = null;

    const createRes = await fetch(`${srv.baseUrl}/api/v1/operations/universities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'Test University',
        code: 'TESTU',
        address: '123 Campus Road, Kochi',
        contact: '0484-1234567',
        coordinatorName: 'Dr. Meera',
      }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(captured.universityCreate?.address, '123 Campus Road, Kochi');
    assert.equal(captured.universityCreate?.contact, '0484-1234567');
    assert.equal(captured.universityCreate?.coordinatorName, 'Dr. Meera');

    const updateRes = await fetch(`${srv.baseUrl}/api/v1/operations/universities/uni-new-1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        address: '456 Updated Ave',
        contact: '0484-7654321',
        coordinatorName: 'Prof. Arun',
      }),
    });
    assert.equal(updateRes.status, 200);
    assert.equal(captured.universityUpdate?.address, '456 Updated Ave');
    assert.equal(captured.universityUpdate?.contact, '0484-7654321');
    assert.equal(captured.universityUpdate?.coordinatorName, 'Prof. Arun');
  } finally {
    await srv.close();
  }
});

test('4. POST and PUT /operations/programs with certificateRequirements pass validation and persist to Prisma', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('ops-admin-1');
    captured.programCreate = null;
    captured.programUpdate = null;

    const certs = [
      { name: '10th Marksheet', required: true },
      { name: 'Degree Certificate', required: false },
    ];

    const createRes = await fetch(`${srv.baseUrl}/api/v1/operations/programs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'MBA Finance',
        code: 'MBA-FIN',
        universityId: 'uni-1',
        certificateRequirements: certs,
      }),
    });
    assert.equal(createRes.status, 201);
    assert.deepEqual(captured.programCreate?.certificateRequirements, certs);

    const updatedCerts = [{ name: '10th Marksheet', required: true }];
    const updateRes = await fetch(`${srv.baseUrl}/api/v1/operations/programs/prog-new-1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        certificateRequirements: updatedCerts,
      }),
    });
    assert.equal(updateRes.status, 200);
    assert.deepEqual(captured.programUpdate?.certificateRequirements, updatedCerts);
  } finally {
    await srv.close();
  }
});

test('5. POST /payroll/arrears rejects amount 0 or "" with 400 and allows positive amount', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('hr-admin-1');

    for (const badAmount of [0, '', -100]) {
      const res = await fetch(`${srv.baseUrl}/api/v1/payroll/arrears`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          employeeId: 'emp-1',
          month: '2026-12',
          amount: badAmount,
          reason: 'Test arrears',
        }),
      });
      assert.equal(res.status, 400, `Expected 400 for arrears amount=${JSON.stringify(badAmount)}, got ${res.status}`);
      const json = await res.json();
      assert.equal(json.message, 'Validation failed');
    }

    const okRes = await fetch(`${srv.baseUrl}/api/v1/payroll/arrears`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        employeeId: 'emp-1',
        month: '2026-12',
        amount: 2500,
        reason: 'Valid arrears',
      }),
    });
    const okJson = await okRes.json();
    assert.notEqual(
      okJson.message,
      'Validation failed',
      `Expected positive arrears amount to pass validation, got: ${JSON.stringify(okJson)}`
    );
    assert.equal(okJson.errors, undefined);
  } finally {
    await srv.close();
  }
});

test('6. Regression: POST /attendance/punch-out still accepts isWFH and isHalfDay booleans', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('emp-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/attendance/punch-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        latitude: 9.9312,
        longitude: 76.2673,
        address: 'Kochi',
        isWFH: false,
        isHalfDay: false,
      }),
    });
    const json = await res.json();
    assert.notEqual(
      json.message,
      'Validation failed',
      `Expected punch-out with isWFH/isHalfDay to pass validation, got: ${JSON.stringify(json)}`
    );
    assert.equal(json.errors, undefined);
  } finally {
    await srv.close();
  }
});
