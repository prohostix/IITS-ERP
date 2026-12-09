import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';

import prisma from '../dist/lib/prisma.js';
import enrollmentRoutes from '../dist/routes/enrollmentRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'EnrollmentWalletIdempotencySecret_2026_abc999';

const authUsers = {
  'center-admin-1': {
    id: 'center-admin-1',
    name: 'Center Admin',
    email: 'center@example.test',
    role: 'center_admin',
    status: 'active',
    organizationId: 'org-1',
    studyCenterId: 'center-1',
    branchId: null,
    isMainOffice: false,
  },
  'ops-admin-1': {
    id: 'ops-admin-1',
    name: 'Ops Admin',
    email: 'ops@example.test',
    role: 'ops_admin',
    status: 'active',
    organizationId: 'org-1',
    studyCenterId: null,
    branchId: null,
    isMainOffice: true,
  },
};

const programs = {
  'prog-direct': {
    id: 'prog-direct',
    name: 'Direct IITS MBA',
    code: 'DI-MBA',
    universityId: 'uni-direct',
    university: { id: 'uni-direct', name: 'Direct Uni', category: 'direct_iits' },
  },
  'prog-teamlease': {
    id: 'prog-teamlease',
    name: 'TeamLease BBA',
    code: 'TL-BBA',
    universityId: 'uni-tl',
    university: { id: 'uni-tl', name: 'TeamLease Uni', category: 'team_lease' },
  },
};

const feeStructures = {
  'prog-direct': {
    id: 'fs-direct',
    organizationId: 'org-1',
    programId: 'prog-direct',
    admissionSessionId: 'sess-1',
    specialisation: null,
    baseFee: 45000,
    commissionRate: 0,
    feeBreakdown: [],
    additionalFees: [],
  },
  'prog-teamlease': {
    id: 'fs-tl',
    organizationId: 'org-1',
    programId: 'prog-teamlease',
    admissionSessionId: 'sess-1',
    specialisation: null,
    baseFee: 45000,
    commissionRate: 0,
    feeBreakdown: [],
    additionalFees: [],
  },
};

// Stateful in-memory ledger reset before each test
const state = {
  wallet: { id: 'wallet-1', studyCenterId: 'center-1', organizationId: 'org-1', balance: 100000 },
  enrollments: new Map(),
  payments: [],
  students: new Map(),
  nextId: 1,
};

function resetState(initialBalance = 100000) {
  state.wallet = { id: 'wallet-1', studyCenterId: 'center-1', organizationId: 'org-1', balance: initialBalance };
  state.enrollments = new Map();
  state.payments = [];
  state.students = new Map();
  state.nextId = 1;
}

// Stub Prisma delegates (zero DB calls)
prisma.user.findUnique = async ({ where }) => {
  if (where?.id) return authUsers[where.id] || null;
  if (where?.email) return { id: 'student-user-1', email: where.email, organizationId: 'org-1' };
  return null;
};
prisma.user.findMany = async () => [];
prisma.user.create = async ({ data }) => ({ id: `user-${state.nextId++}`, ...data });
prisma.branch.findFirst = async () => null;
prisma.branch.findMany = async () => [];
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;
prisma.notification.createMany = async () => ({ count: 0 });
prisma.studyCenter.findUnique = async () => ({
  id: 'center-1',
  name: 'Alpha Centre',
  code: 'ALP1',
  status: 'active',
  organizationId: 'org-1',
});
prisma.admissionSession.findFirst = async () => ({ id: 'sess-1', organizationId: 'org-1', status: 'active' });
prisma.program.findUnique = async ({ where }) => programs[where?.id] || null;
prisma.programFeeStructure.findMany = async ({ where }) => {
  const fs = feeStructures[where?.programId];
  return fs ? [fs] : [];
};
prisma.programFeeStructure.findFirst = async ({ where }) => feeStructures[where?.programId] || null;

prisma.student.findUnique = async () => null;
prisma.student.findFirst = async () => null;
prisma.student.count = async () => 0;
prisma.student.create = async ({ data }) => {
  const id = `stu-${state.nextId++}`;
  const rec = { id, ...data };
  state.students.set(id, rec);
  return rec;
};
prisma.student.update = async ({ where, data }) => {
  const existing = state.students.get(where.id) || { id: where.id };
  const updated = { ...existing, ...data };
  state.students.set(where.id, updated);
  return updated;
};

prisma.studyCenterWallet.findUnique = async ({ where }) => {
  if (where?.studyCenterId === 'center-1' || where?.id === 'wallet-1') {
    return { ...state.wallet };
  }
  return null;
};
prisma.studyCenterWallet.update = async ({ where, data }) => {
  if (where?.id === state.wallet.id || where?.studyCenterId === state.wallet.studyCenterId) {
    if (data?.balance?.decrement) state.wallet.balance -= Number(data.balance.decrement);
    if (data?.balance?.increment) state.wallet.balance += Number(data.balance.increment);
    if (typeof data?.balance === 'number') state.wallet.balance = data.balance;
    return { ...state.wallet };
  }
  throw new Error('Wallet not found');
};

prisma.enrollmentPayment.findFirst = async ({ where }) => {
  return state.payments.find((p) => p.enrollmentId === where?.enrollmentId) || null;
};
prisma.enrollmentPayment.findMany = async ({ where }) => {
  return state.payments.filter((p) => p.enrollmentId === where?.enrollmentId);
};
prisma.enrollmentPayment.create = async ({ data }) => {
  const row = { id: `pay-${state.nextId++}`, ...data };
  state.payments.push(row);
  return row;
};
prisma.enrollmentPayment.delete = async ({ where }) => {
  const idx = state.payments.findIndex((p) => p.id === where.id);
  if (idx >= 0) return state.payments.splice(idx, 1)[0];
  return null;
};
prisma.enrollmentPayment.deleteMany = async ({ where }) => {
  const before = state.payments.length;
  state.payments = state.payments.filter((p) => p.enrollmentId !== where?.enrollmentId);
  return { count: before - state.payments.length };
};

prisma.enrollment.findFirst = async ({ where }) => {
  for (const e of state.enrollments.values()) {
    if (where?.id?.not && e.id === where.id.not) continue;
    if (where?.studentEmail && e.studentEmail !== where.studentEmail) continue;
    if (where?.programId && e.programId !== where.programId) continue;
    if (where?.sessionId && e.sessionId !== where.sessionId) continue;
    return e;
  }
  return null;
};
prisma.enrollment.findUnique = async ({ where }) => {
  const e = state.enrollments.get(where?.id);
  if (!e) return null;
  return { ...e, program: programs[e.programId] };
};
prisma.enrollment.create = async ({ data }) => {
  const id = `enr-${state.nextId++}`;
  const rec = {
    id,
    organizationId: data.organization?.connect?.id || 'org-1',
    programId: data.program?.connect?.id || data.programId,
    studyCenterId: data.studyCenter?.connect?.id || data.studyCenterId || 'center-1',
    sessionId: data.session?.connect?.id || data.sessionId || 'sess-1',
    studentId: data.student?.connect?.id || data.studentId || null,
    studentName: data.studentName,
    studentEmail: data.studentEmail,
    studentPhone: data.studentPhone,
    studentAddress: data.studentAddress,
    specialisation: data.specialisation || null,
    paymentMethod: data.paymentMethod || 'installment',
    paymentType: data.paymentType || null,
    totalFee: data.totalFee ?? null,
    status: data.status || 'pending_doc_review',
    documents: data.documents || [],
    educationalDetails: data.educationalDetails || [],
  };
  state.enrollments.set(id, rec);
  return rec;
};
prisma.enrollment.update = async ({ where, data }) => {
  const existing = state.enrollments.get(where.id);
  if (!existing) throw new Error('Enrollment not found');
  const updated = { ...existing, ...data };
  state.enrollments.set(where.id, updated);
  return { ...updated, program: programs[updated.programId] };
};

prisma.$transaction = async (fn) => {
  // Snapshot wallet/payments/enrollments for rollback on error inside tx
  const prevBalance = state.wallet.balance;
  const prevPayments = state.payments.map((p) => ({ ...p }));
  const prevEnrollments = new Map(Array.from(state.enrollments.entries()).map(([k, v]) => [k, { ...v }]));
  try {
    return await fn(prisma);
  } catch (err) {
    state.wallet.balance = prevBalance;
    state.payments = prevPayments;
    state.enrollments = prevEnrollments;
    throw err;
  }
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

const centerToken = () => generateToken('center-admin-1');
const opsToken = () => generateToken('ops-admin-1');

test('1-3. Direct IITS create charges once, reject restores full balance, resubmit charges once again', async () => {
  resetState(100000);
  const srv = await startServer();
  try {
    // 1. Create direct_iits enrollment (fee = 45000)
    const createRes = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({
        studentName: 'Aarav Test',
        studentEmail: 'aarav1@example.test',
        studentPhone: '9876543210',
        studentAddress: 'Kochi',
        dob: '2000-05-15',
        programId: 'prog-direct',
        sessionId: 'sess-1',
        paymentMethod: 'installment',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data;
    assert.equal(state.wallet.balance, 55000, 'Wallet should drop by 45000 exactly once');
    assert.equal(state.payments.length, 1);
    assert.equal(state.payments[0].amount, 45000);

    // 2. Reject enrollment -> restores wallet balance and deletes payment row
    const rejRes = await fetch(`${srv.baseUrl}/api/v1/enrollment/review/${created.id}/reject`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opsToken()}` },
      body: JSON.stringify({ remarks: 'Unclear photo' }),
    });
    assert.equal(rejRes.status, 200);
    assert.equal(state.wallet.balance, 100000, 'Wallet should be restored to 100000');
    assert.equal(state.payments.length, 0, 'No EnrollmentPayment rows should remain');

    // 3. Resubmit after rejection -> charges once (100000 - 45000 = 55000)
    const resubRes = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({ studentName: 'Aarav Updated' }),
    });
    assert.equal(resubRes.status, 200);
    assert.equal(state.wallet.balance, 55000, 'Resubmit after rejection should charge once');
    assert.equal(state.payments.length, 1);
  } finally {
    await srv.close();
  }
});

test('4. Resubmit twice without rejection in between charges wallet at most once', async () => {
  resetState(100000);
  const srv = await startServer();
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({
        studentName: 'Meera Test',
        studentEmail: 'meera@example.test',
        studentPhone: '9876543210',
        studentAddress: 'Kochi',
        dob: '2001-03-20',
        programId: 'prog-direct',
        sessionId: 'sess-1',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data;
    assert.equal(state.wallet.balance, 55000);
    assert.equal(state.payments.length, 1);

    // First resubmit while existing EnrollmentPayment is still present (no refund in between)
    state.enrollments.get(created.id).status = 'rejected';
    const edit1 = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({ studentName: 'Meera Edit 1' }),
    });
    assert.equal(edit1.status, 200);
    assert.equal(state.wallet.balance, 55000, 'First edit must not double-charge');
    assert.equal(state.payments.length, 1);

    // Second resubmit while existing EnrollmentPayment is still present (no refund in between)
    state.enrollments.get(created.id).status = 'rejected';
    const edit2 = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({ studentName: 'Meera Edit 2' }),
    });
    assert.equal(edit2.status, 200);
    assert.equal(state.wallet.balance, 55000, 'Second edit must not double-charge');
    assert.equal(state.payments.length, 1);
  } finally {
    await srv.close();
  }
});

test('5. Legacy double-charge: reject refunds SUM of all EnrollmentPayment rows and deletes all of them', async () => {
  resetState(10000);
  const enrId = 'enr-legacy-double';
  state.enrollments.set(enrId, {
    id: enrId,
    organizationId: 'org-1',
    programId: 'prog-direct',
    studyCenterId: 'center-1',
    sessionId: 'sess-1',
    studentName: 'Legacy Double',
    studentEmail: 'legacy@example.test',
    paymentType: 'wallet',
    status: 'pending_doc_review',
    totalFee: 45000,
  });
  state.payments.push(
    { id: 'pay-legacy-1', enrollmentId: enrId, studyCenterId: 'center-1', walletId: 'wallet-1', amount: 45000 },
    { id: 'pay-legacy-2', enrollmentId: enrId, studyCenterId: 'center-1', walletId: 'wallet-1', amount: 45000 }
  );

  const srv = await startServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/review/${enrId}/reject`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opsToken()}` },
      body: JSON.stringify({ remarks: 'Duplicate debit refund test' }),
    });
    assert.equal(res.status, 200);
    assert.equal(state.wallet.balance, 100000, 'Wallet must be credited with sum of both rows (10000 + 90000)');
    assert.equal(state.payments.length, 0, 'All EnrollmentPayment rows for enrollment must be deleted');
  } finally {
    await srv.close();
  }
});

test('6. Tampered totalFee=1 on POST /enrollment/enroll is ignored; server stores 45000 and payment stage debits 45000', async () => {
  resetState(100000);
  const srv = await startServer();
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({
        studentName: 'Tamper Test',
        studentEmail: 'tamper@example.test',
        studentPhone: '9876543210',
        studentAddress: 'Kochi',
        dob: '2000-08-10',
        programId: 'prog-teamlease',
        sessionId: 'sess-1',
        totalFee: 1, // tampered client value
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data;
    assert.equal(created.totalFee, 45000, 'Stored totalFee must be server-computed 45000, not tampered 1');

    // Move to payment_pending and run payment stage
    const stored = state.enrollments.get(created.id);
    stored.status = 'payment_pending';
    state.enrollments.set(created.id, stored);

    const payRes = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll/${created.id}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({ paymentType: 'wallet' }),
    });
    assert.equal(payRes.status, 200);
    assert.equal(state.wallet.balance, 55000, 'Payment stage must debit server totalFee (45000), not 1');
  } finally {
    await srv.close();
  }
});

test('7. Insufficient wallet balance on resubmit returns 400 with real message and required amount', async () => {
  resetState(10000); // below 45000 fee
  const enrId = 'enr-low-wallet';
  state.enrollments.set(enrId, {
    id: enrId,
    organizationId: 'org-1',
    programId: 'prog-direct',
    studyCenterId: 'center-1',
    sessionId: 'sess-1',
    studentName: 'Low Wallet Student',
    studentEmail: 'lowwallet@example.test',
    paymentMethod: 'installment',
    paymentType: null,
    status: 'rejected',
    totalFee: 45000,
    documents: [],
    educationalDetails: [],
  });

  const srv = await startServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/v1/enrollment/enroll/${enrId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centerToken()}` },
      body: JSON.stringify({ studentName: 'Low Wallet Retry' }),
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.ok(
      json.message.includes('Insufficient wallet balance'),
      `Expected insufficient wallet message, got: ${json.message}`
    );
    assert.ok(
      json.message.includes('45,000') || json.message.includes('45000'),
      `Expected required amount in message, got: ${json.message}`
    );
    assert.notEqual(json.message, 'Failed to update enrollment');
    assert.equal(state.wallet.balance, 10000, 'Wallet balance must remain unchanged on failed resubmit');
    assert.equal(state.payments.length, 0);
  } finally {
    await srv.close();
  }
});
