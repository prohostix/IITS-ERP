import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import studentRoutes from '../dist/routes/studentRoutes.js';
import enrollmentRoutes from '../dist/routes/enrollmentRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'StudentEditSessionScopeTestSecret_2026_abcd1234';

const usersById = {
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
};

const studentRecord = {
  id: 'stu-1',
  organizationId: 'org-1',
  programId: 'prog-uni-a',
  centerId: 'center-1',
  sessionId: 'sess-uni-a',
  name: 'TEST STUDENT',
  enrollments: [{ id: 'enr-1' }],
};

const programsById = {
  'prog-uni-a': { id: 'prog-uni-a', universityId: 'uni-a', name: 'MBA', duration: 2 },
  'prog-uni-b': { id: 'prog-uni-b', universityId: 'uni-b', name: 'BBA', duration: 3 },
};

const sessionsById = {
  'sess-uni-a': { id: 'sess-uni-a', universityId: 'uni-a', program: null },
  'sess-uni-b': { id: 'sess-uni-b', universityId: 'uni-b', program: null },
  'sess-no-uni': { id: 'sess-no-uni', universityId: null, program: null },
};

// Stub Prisma delegates (strictly in-memory, zero DB connections)
prisma.user.findUnique = async ({ where }) => usersById[where?.id] || null;
prisma.branch.findFirst = async () => null;
prisma.branch.findMany = async () => [];
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;

prisma.student.findUnique = async ({ where }) => (where?.id === 'stu-1' ? studentRecord : null);
prisma.student.update = async ({ where, data }) => ({
  ...studentRecord,
  ...data,
  id: where.id,
  center: { id: 'center-1', name: 'Demo Center' },
  program: { id: data.programId || studentRecord.programId, name: 'MBA', university: { id: 'uni-a', name: 'Uni A' } },
  session: { id: data.sessionId || studentRecord.sessionId, name: '2026 Jan' },
});
prisma.enrollment.updateMany = async () => ({ count: 1 });
prisma.admissionSession.findUnique = async ({ where }) => sessionsById[where?.id] || null;
prisma.program.findUnique = async ({ where }) => programsById[where?.id] || null;
prisma.$transaction = async (fn) => (typeof fn === 'function' ? fn(prisma) : Promise.all(fn));

// Stub delegates used after validateBody on /enrollment/enroll and /enrollment/drafts
prisma.studyCenter.findUnique = async ({ where }) => ({
  id: where?.id || 'center-1',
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
prisma.enrollment.findFirst = async () => null;
prisma.enrollment.create = async ({ data }) => ({ id: 'enr-new-1', ...data });
prisma.enrollmentDraft = prisma.enrollmentDraft || {};
prisma.enrollmentDraft.findFirst = async () => null;
prisma.enrollmentDraft.create = async ({ data }) => ({ id: 'draft-1', ...data });
prisma.enrollmentDraft.update = async ({ where, data }) => ({ id: where.id, ...data });

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/students', studentRoutes);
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

test('PUT /api/v1/students/:id rejects session from a different university with 400', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('ops-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/students/stu-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ sessionId: 'sess-uni-b' }),
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.equal(json.message, "Selected session does not belong to the student's university");
  } finally {
    await srv.close();
  }
});

test('PUT /api/v1/students/:id allows session matching the student university', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('ops-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/students/stu-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ sessionId: 'sess-uni-a' }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
  } finally {
    await srv.close();
  }
});

test('PUT /api/v1/students/:id allows legacy session with no university', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('ops-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/students/stu-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ sessionId: 'sess-no-uni' }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
  } finally {
    await srv.close();
  }
});

test('PUT /api/v1/students/:id accepts currentlyWorking "Yes" without validation error', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('ops-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/students/stu-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ currentlyWorking: 'Yes' }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
  } finally {
    await srv.close();
  }
});

test('POST /api/v1/enrollment/enroll accepts currentlyWorking "Yes" (passes schema validation)', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('center-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        studentName: 'Aarav Test',
        studentEmail: 'aarav.enroll@example.test',
        programId: 'prog-uni-a',
        sessionId: 'sess-uni-a',
        currentlyWorking: 'Yes',
      }),
    });
    const json = await res.json();
    assert.notEqual(
      json.message,
      'Validation failed',
      `Expected currentlyWorking "Yes" to pass validation, got: ${JSON.stringify(json)}`
    );
    // Reached controller past Zod validateBody (no schema rejection on currentlyWorking)
    assert.equal(json.errors, undefined);
  } finally {
    await srv.close();
  }
});

test('POST /api/v1/enrollment/drafts accepts currentlyWorking "Yes" (passes schema validation)', async () => {
  const srv = await startServer();
  try {
    const token = generateToken('center-admin-1');
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/drafts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        studentName: 'Aarav Draft',
        programId: 'prog-uni-a',
        currentlyWorking: 'Yes',
      }),
    });
    const json = await res.json();
    assert.notEqual(
      json.message,
      'Validation failed',
      `Expected currentlyWorking "Yes" to pass draft validation, got: ${JSON.stringify(json)}`
    );
    assert.ok(
      res.status === 200 || res.status === 201,
      `Expected 200 or 201 for draft save, got ${res.status}: ${JSON.stringify(json)}`
    );
    assert.equal(json.success, true);
  } finally {
    await srv.close();
  }
});
