import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-office-expenses-32chars';

const { default: prisma } = await import('../dist/lib/prisma.js');
const { default: financeRoutes } = await import('../dist/routes/financeRoutes.js');
const { default: hrRoutes } = await import('../dist/routes/hrRoutes.js');

const ORG_A = 'org-a-office-exp';
const ORG_B = 'org-b-office-exp';

const USERS = {
  frontOfficeA: { id: 'u-fo-a', name: 'Front Desk A', email: 'fo@orga.test', role: 'front_office_admin', status: 'active', organizationId: ORG_A },
  finAdminA: { id: 'u-fin-a', name: 'Finance Admin A', email: 'fin@orga.test', role: 'finance_admin', status: 'active', organizationId: ORG_A },
  hrAdminA: { id: 'u-hr-a', name: 'HR Admin A', email: 'hr@orga.test', role: 'hr_admin', status: 'active', organizationId: ORG_A },
  ceoA: { id: 'u-ceo-a', name: 'CEO A', email: 'ceo@orga.test', role: 'ceo', status: 'active', organizationId: ORG_A },
  finAdminB: { id: 'u-fin-b', name: 'Finance Admin B', email: 'fin@orgb.test', role: 'finance_admin', status: 'active', organizationId: ORG_B },
};

const allUsers = Object.values(USERS);

function isoOffsetDays(days) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function tokenFor(user) {
  return jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

test('Office expenses: validation, approval/reject/pay lifecycle, HR & TA/DA isolation, I&E breakdown, org isolation', async () => {
  const claims = [
    // One existing TA/DA claim in Org A so we can verify TA/DA lists return TA/DA and NOT office
    {
      id: 'exp-tada-1',
      organizationId: ORG_A,
      employeeId: USERS.frontOfficeA.id,
      claimType: 'TA_DA',
      amount: 1200,
      category: 'Travel',
      description: 'Client visit travel',
      receipts: ['https://example.test/tada.pdf'],
      status: 'pending',
      submittedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  let seq = 1;

  const hydrate = (c) => ({
    ...c,
    user: allUsers.find((u) => u.id === c.employeeId) || null,
    approver: c.approvedBy ? allUsers.find((u) => u.id === c.approvedBy) || null : null,
    hrApprover: c.hrApprovedBy ? allUsers.find((u) => u.id === c.hrApprovedBy) || null : null,
  });

  const orig = {
    userFindUnique: prisma.user.findUnique,
    userFindMany: prisma.user.findMany,
    expFindMany: prisma.expenseClaim.findMany,
    expFindFirst: prisma.expenseClaim.findFirst,
    expCreate: prisma.expenseClaim.create,
    expUpdate: prisma.expenseClaim.update,
    notifCreate: prisma.notification.create,
    invFindMany: prisma.invoice.findMany,
    enrollPayFindMany: prisma.enrollmentPayment.findMany,
    payEntryFindMany: prisma.paymentEntry.findMany,
    payrollFindMany: prisma.payroll.findMany,
  };

  prisma.user.findUnique = async ({ where }) => allUsers.find((u) => u.id === where.id) || null;
  prisma.user.findMany = async ({ where }) =>
    allUsers.filter((u) => {
      if (where?.organizationId && u.organizationId !== where.organizationId) return false;
      if (where?.status && u.status !== where.status) return false;
      if (where?.role?.in && !where.role.in.includes(u.role)) return false;
      return true;
    });
  prisma.expenseClaim.findMany = async ({ where }) =>
    claims
      .filter((c) => {
        if (where?.organizationId && c.organizationId !== where.organizationId) return false;
        if (where?.employeeId && c.employeeId !== where.employeeId) return false;
        if (typeof where?.claimType === 'string' && c.claimType !== where.claimType) return false;
        if (where?.claimType?.not && c.claimType === where.claimType.not) return false;
        if (typeof where?.status === 'string' && c.status !== where.status) return false;
        if (where?.status?.in && !where.status.in.includes(c.status)) return false;
        if (where?.category && c.category !== where.category) return false;
        return true;
      })
      .map(hydrate);
  prisma.expenseClaim.findFirst = async ({ where }) => {
    const found = claims.find((c) => {
      if (where?.id && c.id !== where.id) return false;
      if (where?.organizationId && c.organizationId !== where.organizationId) return false;
      if (where?.claimType && c.claimType !== where.claimType) return false;
      return true;
    });
    return found ? hydrate(found) : null;
  };
  prisma.expenseClaim.create = async ({ data }) => {
    const row = { id: `office-${seq++}`, submittedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), ...data };
    claims.push(row);
    return hydrate(row);
  };
  prisma.expenseClaim.update = async ({ where, data }) => {
    const target = claims.find((c) => c.id === where.id);
    assert.ok(target);
    Object.assign(target, data, { updatedAt: new Date() });
    return hydrate(target);
  };
  prisma.notification.create = async ({ data }) => ({ id: 'n-1', ...data });
  prisma.invoice.findMany = async () => [];
  prisma.enrollmentPayment.findMany = async () => [];
  prisma.paymentEntry.findMany = async () => [];
  prisma.payroll.findMany = async () => [];

  const app = express();
  app.use(express.json());
  app.use('/api/v1/finance', financeRoutes);
  app.use('/api/v1/hr', hrRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const req = async (method, urlPath, user, body) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: { Authorization: `Bearer ${tokenFor(user)}`, 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  };

  try {
    const today = isoOffsetDays(0);
    const tomorrow = isoOffsetDays(1);

    // 1. Missing receipt rejected (400)
    const noReceipt = await req('POST', '/finance/office-expenses', USERS.frontOfficeA, {
      vendor: 'Metro Mart',
      category: 'stationery',
      billDate: today,
      amount: 450,
      description: 'A4 paper pack',
      receipts: [],
    });
    assert.equal(noReceipt.status, 400);

    // 2. Future bill date rejected (400)
    const futureBill = await req('POST', '/finance/office-expenses', USERS.frontOfficeA, {
      vendor: 'Metro Mart',
      category: 'stationery',
      billDate: tomorrow,
      amount: 450,
      description: 'A4 paper pack',
      receipts: ['https://example.test/bill1.pdf'],
    });
    assert.equal(futureBill.status, 400);

    // 3. Zero or negative amount rejected (400)
    for (const badAmt of [0, -100]) {
      const badRes = await req('POST', '/finance/office-expenses', USERS.frontOfficeA, {
        vendor: 'Metro Mart',
        category: 'stationery',
        billDate: today,
        amount: badAmt,
        description: 'A4 paper pack',
        receipts: ['https://example.test/bill1.pdf'],
      });
      assert.equal(badRes.status, 400);
    }

    // 4. Valid submit by front_office_admin ignores spoofed employeeId and forces pending
    const created = await req('POST', '/finance/office-expenses', USERS.frontOfficeA, {
      vendor: 'Metro Stationers',
      category: 'stationery',
      billDate: today,
      billNumber: 'INV-101',
      amount: 1500,
      description: 'Printer paper and folders',
      receipts: ['https://example.test/bill1.pdf'],
      employeeId: USERS.ceoA.id,
      status: 'approved',
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.buyerId, USERS.frontOfficeA.id);
    assert.equal(created.json.data.claimType, 'office');
    assert.equal(created.json.data.status, 'pending');
    const claimId = created.json.data.id;

    // 5. Front office cannot decide its own claim (403)
    const foDecide = await req('PUT', `/finance/office-expenses/${claimId}/decide`, USERS.frontOfficeA, {
      action: 'approve',
    });
    assert.equal(foDecide.status, 403);

    // 6. HR cannot verify or approve an office claim (403)
    const hrVerify = await req('PUT', `/hr/tada-claims/${claimId}/verify`, USERS.hrAdminA, {
      action: 'approve',
    });
    assert.equal(hrVerify.status, 403);

    // 7. Office claim does NOT appear in HR TA/DA queue or TA/DA panel
    const hrList = await req('GET', '/hr/tada-claims', USERS.hrAdminA);
    assert.equal(hrList.status, 200);
    assert.ok(hrList.json.data.every((c) => c.claimType !== 'office'));

    const tadaList = await req('GET', '/finance/expenses', USERS.finAdminA);
    assert.equal(tadaList.status, 200);
    assert.ok(tadaList.json.data.every((c) => c.claimType !== 'office'));

    // 8. Reject without reason (< 5 chars) rejected (400); valid reject works
    const shortReject = await req('PUT', `/finance/office-expenses/${claimId}/decide`, USERS.finAdminA, {
      action: 'reject',
      reason: 'Bad',
    });
    assert.equal(shortReject.status, 400);

    const validReject = await req('PUT', `/finance/office-expenses/${claimId}/decide`, USERS.finAdminA, {
      action: 'reject',
      reason: 'Please attach GST page of invoice',
    });
    assert.equal(validReject.status, 200);
    assert.equal(validReject.json.data.status, 'rejected');
    assert.equal(validReject.json.data.remarks, 'Please attach GST page of invoice');

    // 9. Payment from rejected fails (400)
    const payRejected = await req('PUT', `/finance/office-expenses/${claimId}/pay`, USERS.finAdminA, {
      paymentMethod: 'UPI',
      paymentReference: 'UTR000',
    });
    assert.equal(payRejected.status, 400);

    // 10. Buyer can edit rejected claim -> returns to pending and clears decision
    const resent = await req('PUT', `/finance/office-expenses/${claimId}`, USERS.frontOfficeA, {
      vendor: 'Metro Stationers',
      category: 'stationery',
      billDate: today,
      amount: 1550,
      description: 'Printer paper and folders (GST bill attached)',
      receipts: ['https://example.test/bill1.pdf', 'https://example.test/bill1-gst.pdf'],
    });
    assert.equal(resent.status, 200);
    assert.equal(resent.json.data.status, 'pending');
    assert.equal(resent.json.data.decidedById, null);
    assert.equal(resent.json.data.remarks, null);

    // 11. Pending office claim does NOT appear in Income & Expenditure; approved one DOES under "Stationery"
    const ieBefore = await req('GET', '/finance/reports/income-expenditure', USERS.finAdminA);
    assert.equal(ieBefore.status, 200);
    assert.equal(ieBefore.json.data.expenditureBreakdown.expenses, 0);

    // Also cannot pay while pending
    const payPending = await req('PUT', `/finance/office-expenses/${claimId}/pay`, USERS.finAdminA, {
      paymentMethod: 'UPI',
    });
    assert.equal(payPending.status, 400);

    // Approve
    const approved = await req('PUT', `/finance/office-expenses/${claimId}/decide`, USERS.finAdminA, {
      action: 'approve',
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.json.data.status, 'approved');

    const ieAfter = await req('GET', '/finance/reports/income-expenditure', USERS.finAdminA);
    assert.equal(ieAfter.status, 200);
    assert.equal(ieAfter.json.data.expenditureBreakdown.expenses, 1550);
    const stationeryBucket = ieAfter.json.data.expenditureBreakdown.byCategory.find((c) => c.id === 'Stationery');
    assert.ok(stationeryBucket, 'Expected Stationery category label in expenditureBreakdown');
    assert.equal(stationeryBucket.amount, 1550);

    // 12. Pay from approved succeeds -> reimbursed
    const paid = await req('PUT', `/finance/office-expenses/${claimId}/pay`, USERS.finAdminA, {
      paymentMethod: 'UPI',
      paymentReference: 'UTR998877',
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.json.data.status, 'reimbursed');
    assert.equal(paid.json.data.paymentMethod, 'UPI');
    assert.equal(paid.json.data.paymentReference, 'UTR998877');

    // 13. Org isolation: Org B cannot see or act on Org A's office claim
    const orgBList = await req('GET', '/finance/office-expenses', USERS.finAdminB);
    assert.equal(orgBList.status, 200);
    assert.equal(orgBList.json.data.length, 0);

    const orgBDecide = await req('PUT', `/finance/office-expenses/${claimId}/decide`, USERS.finAdminB, {
      action: 'approve',
    });
    assert.equal(orgBDecide.status, 404);
  } finally {
    server.close();
    prisma.user.findUnique = orig.userFindUnique;
    prisma.user.findMany = orig.userFindMany;
    prisma.expenseClaim.findMany = orig.expFindMany;
    prisma.expenseClaim.findFirst = orig.expFindFirst;
    prisma.expenseClaim.create = orig.expCreate;
    prisma.expenseClaim.update = orig.expUpdate;
    prisma.notification.create = orig.notifCreate;
    prisma.invoice.findMany = orig.invFindMany;
    prisma.enrollmentPayment.findMany = orig.enrollPayFindMany;
    prisma.paymentEntry.findMany = orig.payEntryFindMany;
    prisma.payroll.findMany = orig.payrollFindMany;
  }
});

test('Migration 20261215110000_add_office_expense_fields is strictly additive', () => {
  const sql = fs.readFileSync(
    path.resolve('prisma/migrations/20261215110000_add_office_expense_fields/migration.sql'),
    'utf8'
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "vendor"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "billDate"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "billNumber"/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "ExpenseClaim_organizationId_claimType_status_idx"/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|INSERT|UPDATE\s+"|DELETE\s+FROM)\b/i);
});
