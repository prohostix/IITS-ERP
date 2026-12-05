import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from '../../client/node_modules/socket.io-client/build/esm/index.js';

import prisma from '../dist/lib/prisma.js';
import uploadRoutes from '../dist/routes/uploadRoutes.js';
import backupRoutes from '../dist/routes/backupRoutes.js';
import { initializeSocket, emitToUser, emitToOrganization, emitToRole, emitToDepartment } from '../dist/config/socket.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.JWT_SECRET = 'Stage1AutomatedTestSecret_2026_9f8a7b6c';
process.env.CORS_ORIGIN = 'http://localhost:5173';

// In-memory mock data (never touches any real or production database)
const users = {
  'super-1': {
    id: 'super-1', email: 'super@erp.com', name: 'Super Admin', role: 'superadmin',
    status: 'active', organizationId: 'org-a', departmentId: 'dept-a', studyCenterId: null,
    department: null, branch: null, designationRef: null, studyCenter: null, subDepartment: null,
    managedDepartments: [], managedSubDepartments: [], managedBranch: null, subordinates: [],
  },
  'admin-a': {
    id: 'admin-a', email: 'admin@orga.com', name: 'Org A Admin', role: 'org_admin',
    status: 'active', organizationId: 'org-a', departmentId: 'dept-a', studyCenterId: null,
    department: null, branch: null, designationRef: null, studyCenter: null, subDepartment: null,
    managedDepartments: [], managedSubDepartments: [], managedBranch: null, subordinates: [],
  },
  'ops-a': {
    id: 'ops-a', email: 'ops@orga.com', name: 'Ops A', role: 'ops_admin',
    status: 'active', organizationId: 'org-a', departmentId: 'dept-a', studyCenterId: null,
    department: null, branch: null, designationRef: null, studyCenter: null, subDepartment: null,
    managedDepartments: [], managedSubDepartments: [], managedBranch: null, subordinates: [],
  },
  'ops-b': {
    id: 'ops-b', email: 'ops@orgb.com', name: 'Ops B', role: 'ops_admin',
    status: 'active', organizationId: 'org-b', departmentId: 'dept-b', studyCenterId: null,
    department: null, branch: null, designationRef: null, studyCenter: null, subDepartment: null,
    managedDepartments: [], managedSubDepartments: [], managedBranch: null, subordinates: [],
  },
};

const tmpUploads = fs.mkdtempSync(path.join(os.tmpdir(), 'stage1-uploads-'));
process.env.UPLOAD_PATH = tmpUploads;
fs.writeFileSync(path.join(tmpUploads, 'org-a-doc.pdf'), '%PDF-1.4 org-a-secret');
fs.writeFileSync(path.join(tmpUploads, 'org-b-aadhaar.pdf'), '%PDF-1.4 org-b-aadhaar');

// Stub Prisma methods in-memory
prisma.user.findUnique = async ({ where }) => {
  if (where.id) return users[where.id] || null;
  return null;
};
prisma.user.findFirst = async ({ where }) => {
  const str = JSON.stringify(where);
  if (str.includes('org-a-doc.pdf')) return { id: 'ops-a', organizationId: 'org-a', studyCenterId: null };
  if (str.includes('org-b-aadhaar.pdf')) return { id: 'ops-b', organizationId: 'org-b', studyCenterId: null };
  return null;
};
prisma.user.findMany = async ({ where } = {}) => {
  const all = Object.values(users);
  if (where?.organizationId) return all.filter((u) => u.organizationId === where.organizationId);
  return all;
};
prisma.student.findFirst = async () => null;
prisma.student.findMany = async ({ where } = {}) => {
  const rows = [
    { id: 'stu-a', name: 'Student A', organizationId: 'org-a' },
    { id: 'stu-b', name: 'Student B', organizationId: 'org-b' },
  ];
  return where?.organizationId ? rows.filter((r) => r.organizationId === where.organizationId) : rows;
};
prisma.enrollment.findFirst = async () => null;
prisma.enrollment.findMany = async () => [];
prisma.leaveRequest.findFirst = async () => null;
prisma.programMaterial.findFirst = async () => null;
prisma.walletTopUp.findFirst = async () => null;
prisma.studyCenter.findMany = async () => [];
prisma.employeeProfile.findMany = async () => [];
prisma.branch.findFirst = async () => null;
prisma.organization.findUnique = async ({ where }) => {
  if (where.id === 'org-a') return { id: 'org-a', name: 'Org A' };
  if (where.id === 'org-b') return { id: 'org-b', name: 'Org B' };
  return null;
};
for (const model of [
  'department', 'subDepartment', 'university', 'program',
  'admissionSession', 'programFeeStructure', 'invoice',
  'expense', 'target', 'task', 'notification', 'auditLog',
]) {
  if (prisma[model]) {
    prisma[model].findMany = async () => [];
    prisma[model].upsert = async ({ create }) => create;
  }
}
const upsertedStudents = [];
prisma.student.upsert = async ({ create }) => {
  upsertedStudents.push(create);
  return create;
};
prisma.organization.upsert = async ({ create }) => create;

// Spin up Express + Socket.io on ephemeral local port
const app = express();
app.use(express.json());
app.use('/uploads', uploadRoutes);
app.use('/api/v1/uploads', uploadRoutes);
app.use('/api/v1/backup', backupRoutes);

const httpServer = createServer(app);
const ioServer = initializeSocket(httpServer);
await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
const { port } = httpServer.address();
const baseUrl = `http://127.0.0.1:${port}`;

const tokenSuper = generateToken('super-1');
const tokenAdminA = generateToken('admin-a');
const tokenOpsA = generateToken('ops-a');

test.after(async () => {
  ioServer.close();
  await new Promise((resolve) => httpServer.close(resolve));
  fs.rmSync(tmpUploads, { recursive: true, force: true });
});

// ─── 1. UPLOADS AUTHORIZATION TESTS ──────────────────────────────────────────

test('Uploads: unauthenticated request gets 401', async () => {
  const res = await fetch(`${baseUrl}/uploads/org-a-doc.pdf`);
  assert.equal(res.status, 401);
});

test('Uploads: path traversal (../ and encoded %2F) is rejected', async () => {
  const r1 = await fetch(`${baseUrl}/uploads/..%2Fpackage.json`, {
    headers: { Authorization: `Bearer ${tokenOpsA}` },
  });
  assert.equal(r1.status, 400);

  const r2 = await fetch(`${baseUrl}/uploads/../../etc/passwd`, {
    headers: { Authorization: `Bearer ${tokenOpsA}` },
  });
  assert.ok([400, 404].includes(r2.status), `Expected 400 or 404, got ${r2.status}`);
});

test('Uploads: Org A user gets 403 for file owned by Org B', async () => {
  const res = await fetch(`${baseUrl}/uploads/org-b-aadhaar.pdf`, {
    headers: { Authorization: `Bearer ${tokenOpsA}` },
  });
  assert.equal(res.status, 403);

  const signRes = await fetch(`${baseUrl}/api/v1/uploads/sign`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenOpsA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: 'org-b-aadhaar.pdf' }),
  });
  assert.equal(signRes.status, 403);
});

test('Uploads: Org A user can access Org A file via Bearer token and short-lived signed URL', async () => {
  const res = await fetch(`${baseUrl}/uploads/org-a-doc.pdf`, {
    headers: { Authorization: `Bearer ${tokenOpsA}` },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') || '', /no-store/);
  assert.equal(await res.text(), '%PDF-1.4 org-a-secret');

  // Signed URL flow
  const signRes = await fetch(`${baseUrl}/api/v1/uploads/sign`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenOpsA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: 'org-a-doc.pdf' }),
  });
  assert.equal(signRes.status, 200);
  const { data } = await signRes.json();
  assert.ok(data?.url?.includes('sig='));

  const dlRes = await fetch(`${baseUrl}${data.url}`);
  assert.equal(dlRes.status, 200);
  assert.equal(await dlRes.text(), '%PDF-1.4 org-a-secret');

  // Tampered signature gets 401
  const badSigRes = await fetch(`${baseUrl}${data.url}tampered`);
  assert.equal(badSigRes.status, 401);
});

// ─── 2. SOCKET.IO AUTH & ROOM ISOLATION TESTS ────────────────────────────────

function connectSocket(auth) {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, {
      auth,
      transports: ['websocket'],
      reconnection: false,
      timeout: 3000,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => {
      s.close();
      reject(err);
    });
  });
}

test('Sockets: rejects connection with no token or bad token', async () => {
  await assert.rejects(() => connectSocket({}), /Authentication required/);
  await assert.rejects(() => connectSocket({ token: 'invalid.jwt.token' }), /Invalid or expired/);
});

test('Sockets: isolates rooms (blocks other user/org/role/dept) and delivers own events + fresh reconnect', async () => {
  const socket = await connectSocket({ token: tokenOpsA });
  const received = [];
  socket.on('notification', (payload) => received.push(payload));

  // Attempt to join unauthorized rooms
  socket.emit('join-user', 'ops-b');
  socket.emit('join-org', 'org-b');
  socket.emit('join-role', { organizationId: 'org-a', role: 'superadmin' });
  socket.emit('join-dept', { organizationId: 'org-a', departmentId: 'dept-b' });

  // Join authorized rooms
  socket.emit('join-user', 'ops-a');
  socket.emit('join-org', 'org-a');

  await new Promise((r) => setTimeout(r, 100));

  // Emit to unauthorized rooms (must NOT be received)
  emitToUser('ops-b', 'notification', { id: 'leak-user' });
  emitToOrganization('org-b', 'notification', { id: 'leak-org' });
  emitToRole('org-a', 'superadmin', 'notification', { id: 'leak-role' });
  emitToDepartment('org-a', 'dept-b', 'notification', { id: 'leak-dept' });

  // Emit to authorized room (MUST be received)
  emitToUser('ops-a', 'notification', { id: 'legit-notif' });

  await new Promise((r) => setTimeout(r, 150));

  assert.deepEqual(received.map((n) => n.id), ['legit-notif']);
  socket.disconnect();

  // Reconnect with a fresh token (simulating logout + re-login)
  const freshToken = generateToken('ops-a');
  const socket2 = await connectSocket({ token: freshToken });
  const received2 = [];
  socket2.on('notification', (p) => received2.push(p));
  await new Promise((r) => setTimeout(r, 80));
  emitToUser('ops-a', 'notification', { id: 'after-relogin' });
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(received2.map((n) => n.id), ['after-relogin']);
  socket2.disconnect();
});

// ─── 3. BACKUP EXPORT & IMPORT TESTS ─────────────────────────────────────────

test('Backups: non-superadmin gets 403 on export and import', async () => {
  const expRes = await fetch(`${baseUrl}/api/v1/backup/export?organizationId=org-a`, {
    headers: { Authorization: `Bearer ${tokenAdminA}` },
  });
  assert.equal(expRes.status, 403);

  const impRes = await fetch(`${baseUrl}/api/v1/backup/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ organizationId: 'org-a', data: {} }),
  });
  assert.equal(impRes.status, 403);
});

test('Backups: superadmin export requires organizationId and scopes strictly to one org', async () => {
  const missingOrg = await fetch(`${baseUrl}/api/v1/backup/export`, {
    headers: { Authorization: `Bearer ${tokenSuper}` },
  });
  assert.equal(missingOrg.status, 400);

  const okRes = await fetch(`${baseUrl}/api/v1/backup/export?organizationId=org-a`, {
    headers: { Authorization: `Bearer ${tokenSuper}` },
  });
  assert.equal(okRes.status, 200);
  const body = await okRes.json();
  assert.equal(body.organizationId, 'org-a');
  assert.equal(body.recordCounts.student, 1); // Only org-a's student, not org-b's

  // Clean up generated backup file
  if (body.filename) {
    fs.rmSync(path.join(process.cwd(), 'backups', body.filename), { force: true });
  }
});

test('Backups: import rejects disallowed models and cross-organization records, accepts valid org records', async () => {
  // Disallowed model -> 400
  const badModel = await fetch(`${baseUrl}/api/v1/backup/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenSuper}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ organizationId: 'org-a', data: { rawSqlExec: [{ id: '1' }] } }),
  });
  assert.equal(badModel.status, 400);

  // Record from another organization -> 403
  const crossOrg = await fetch(`${baseUrl}/api/v1/backup/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenSuper}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      organizationId: 'org-a',
      data: { student: [{ id: 'stu-b', name: 'Cross Org', organizationId: 'org-b' }] },
    }),
  });
  assert.equal(crossOrg.status, 403);

  // Valid single-org import -> 200
  const validImp = await fetch(`${baseUrl}/api/v1/backup/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenSuper}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      organizationId: 'org-a',
      data: { student: [{ id: 'stu-a-new', name: 'Student A New', organizationId: 'org-a' }] },
    }),
  });
  assert.equal(validImp.status, 200);
  const impJson = await validImp.json();
  assert.equal(impJson.results.student, 1);
});
