import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createServer } from 'node:http';
import XLSX from 'xlsx';

import prisma from '../dist/lib/prisma.js';
import financeRoutes from '../dist/routes/financeRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'BankReconciliationTestSecret_2026_9f8a7b6c';

const authUsers = {
  'fin-admin-1': {
    id: 'fin-admin-1',
    name: 'Finance Admin',
    email: 'fin@example.test',
    role: 'finance_admin',
    status: 'active',
    organizationId: 'org-1',
    isMainOffice: true,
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
  },
};

const state = {
  statements: new Map(),
  transactions: new Map(),
  allocations: new Map(),
  hashSet: new Set(),
  nextId: 1,
};

function resetState() {
  state.statements = new Map();
  state.transactions = new Map();
  state.allocations = new Map();
  state.hashSet = new Set();
  state.nextId = 1;
}

const erpRecords = {
  walletTopUps: [
    {
      id: 'topup-1',
      organizationId: 'org-1',
      amount: 25000,
      paymentMethod: 'NEFT',
      referenceNumber: 'UTR99887766',
      status: 'approved',
      verifiedAt: new Date('2026-12-01T10:00:00Z'),
      createdAt: new Date('2026-12-01T09:00:00Z'),
    },
    {
      id: 'topup-mismatch',
      organizationId: 'org-1',
      amount: 24000,
      paymentMethod: 'NEFT',
      referenceNumber: 'UTR55443322',
      status: 'approved',
      verifiedAt: new Date('2026-12-01T10:00:00Z'),
      createdAt: new Date('2026-12-01T09:00:00Z'),
    },
  ],
  studentFeeReceipts: [],
  paymentEntries: [],
  universityFeePayments: [
    {
      id: 'unifee-1',
      organizationId: 'org-1',
      amount: 15000,
      referenceNo: 'UNIPAY123',
      status: 'paid',
      paidAt: new Date('2026-12-02T10:00:00Z'),
    },
  ],
  expenseClaims: [],
};

// Stub auth & read-only ERP delegates
prisma.user.findUnique = async ({ where }) => authUsers[where?.id] || null;
prisma.branch.findFirst = async () => null;
prisma.branch.findMany = async () => [];
prisma.subAdminPermission = prisma.subAdminPermission || {};
prisma.subAdminPermission.findUnique = async () => null;

// Read-only ERP lookups
prisma.walletTopUp.findMany = async () => erpRecords.walletTopUps;
prisma.walletTopUp.findFirst = async ({ where }) =>
  erpRecords.walletTopUps.find((r) => r.id === where?.id && r.organizationId === where?.organizationId) || null;
prisma.studentFeeReceipt.findMany = async () => erpRecords.studentFeeReceipts;
prisma.studentFeeReceipt.findFirst = async () => null;
prisma.paymentEntry.findMany = async () => erpRecords.paymentEntries;
prisma.paymentEntry.findFirst = async () => null;
prisma.universityFeePayment.findMany = async () => erpRecords.universityFeePayments;
prisma.universityFeePayment.findFirst = async ({ where }) =>
  erpRecords.universityFeePayments.find((r) => r.id === where?.id && r.organizationId === where?.organizationId) || null;
prisma.expenseClaim.findMany = async () => erpRecords.expenseClaims;
prisma.expenseClaim.findFirst = async () => null;

// HARD SPIES: throw immediately if ANY ERP money write is ever attempted
prisma.studyCenterWallet.update = async () => {
  throw new Error('FORBIDDEN: studyCenterWallet.update must NEVER be called by bank reconciliation');
};
prisma.studentFeeReceipt.create = async () => {
  throw new Error('FORBIDDEN: studentFeeReceipt.create must NEVER be called by bank reconciliation');
};
prisma.paymentEntry.create = async () => {
  throw new Error('FORBIDDEN: paymentEntry.create must NEVER be called by bank reconciliation');
};
prisma.expenseClaim.update = async () => {
  throw new Error('FORBIDDEN: expenseClaim.update must NEVER be called by bank reconciliation');
};
prisma.walletTopUp.update = async () => {
  throw new Error('FORBIDDEN: walletTopUp.update must NEVER be called by bank reconciliation');
};

// Stateful in-memory BankStatement & BankTransaction delegates
prisma.bankStatement.create = async ({ data }) => {
  const id = `stmt-${state.nextId++}`;
  const rec = { id, createdAt: new Date(), ...data };
  state.statements.set(id, rec);
  return rec;
};
prisma.bankStatement.update = async ({ where, data }) => {
  const existing = state.statements.get(where.id);
  const updated = { ...existing, ...data };
  state.statements.set(where.id, updated);
  return updated;
};
prisma.bankStatement.findMany = async ({ where } = {}) => {
  return Array.from(state.statements.values()).filter((s) => !where?.organizationId || s.organizationId === where.organizationId);
};

function matchesTxnWhere(t, where = {}) {
  if (!where) return true;
  if (where.organizationId && t.organizationId !== where.organizationId) return false;
  if (where.id && typeof where.id === 'string' && t.id !== where.id) return false;
  if (where.id?.not && t.id === where.id.not) return false;
  if (where.statementId && t.statementId !== where.statementId) return false;
  if (typeof where.matchStatus === 'string' && t.matchStatus !== where.matchStatus) return false;
  if (where.matchStatus?.in && !where.matchStatus.in.includes(t.matchStatus)) return false;
  if (where.erpType && typeof where.erpType === 'string' && t.erpType !== where.erpType) return false;
  if (where.erpType?.not === null && t.erpType === null) return false;
  if (where.erpId && typeof where.erpId === 'string' && t.erpId !== where.erpId) return false;
  if (where.erpId?.not === null && t.erpId === null) return false;
  if (where.rowHash?.in && !where.rowHash.in.includes(t.rowHash)) return false;
  if (where.txnDate?.gte && new Date(t.txnDate).getTime() < new Date(where.txnDate.gte).getTime()) return false;
  if (where.txnDate?.lte && new Date(t.txnDate).getTime() > new Date(where.txnDate.lte).getTime()) return false;
  return true;
}

prisma.bankTransaction.createMany = async ({ data, skipDuplicates }) => {
  let count = 0;
  for (const row of data) {
    const key = `${row.organizationId}:${row.rowHash}`;
    if (skipDuplicates && state.hashSet.has(key)) continue;
    state.hashSet.add(key);
    const id = `btxn-${state.nextId++}`;
    state.transactions.set(id, {
      id,
      erpType: null,
      erpId: null,
      erpAmount: null,
      matchedAt: null,
      matchedBy: null,
      remarks: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...row,
    });
    count++;
  }
  return { count };
};
function allocsForLine(bankTransactionId) {
  return Array.from(state.allocations.values()).filter((a) => a.bankTransactionId === bankTransactionId);
}

prisma.bankTransaction.findMany = async ({ where, skip = 0, take } = {}) => {
  const list = Array.from(state.transactions.values())
    .filter((t) => matchesTxnWhere(t, where))
    .map((t) => ({
      ...t,
      statement: state.statements.get(t.statementId) || { bankAccountLabel: '' },
      allocations: allocsForLine(t.id),
    }));
  return typeof take === 'number' ? list.slice(skip, skip + take) : list;
};
prisma.bankTransaction.findFirst = async ({ where } = {}) => {
  for (const t of state.transactions.values()) {
    if (matchesTxnWhere(t, where)) {
      return {
        ...t,
        statement: state.statements.get(t.statementId) || { bankAccountLabel: '' },
        allocations: allocsForLine(t.id),
      };
    }
  }
  return null;
};
prisma.bankTransaction.count = async ({ where } = {}) =>
  Array.from(state.transactions.values()).filter((t) => matchesTxnWhere(t, where)).length;
prisma.bankTransaction.update = async ({ where, data }) => {
  const existing = state.transactions.get(where.id);
  const updated = { ...existing, ...data, updatedAt: new Date() };
  state.transactions.set(where.id, updated);
  return { ...updated, allocations: allocsForLine(where.id) };
};

function matchesAllocWhere(a, where = {}) {
  if (!where) return true;
  if (where.id && a.id !== where.id) return false;
  if (where.organizationId && a.organizationId !== where.organizationId) return false;
  if (where.bankTransactionId && a.bankTransactionId !== where.bankTransactionId) return false;
  if (where.erpType && a.erpType !== where.erpType) return false;
  if (where.erpId && a.erpId !== where.erpId) return false;
  return true;
}

prisma.bankTransactionAllocation = prisma.bankTransactionAllocation || {};
prisma.bankTransactionAllocation.findMany = async ({ where } = {}) =>
  Array.from(state.allocations.values()).filter((a) => matchesAllocWhere(a, where));
prisma.bankTransactionAllocation.findFirst = async ({ where } = {}) => {
  for (const a of state.allocations.values()) {
    if (matchesAllocWhere(a, where)) return { ...a };
  }
  return null;
};
prisma.bankTransactionAllocation.count = async ({ where } = {}) =>
  Array.from(state.allocations.values()).filter((a) => matchesAllocWhere(a, where)).length;
prisma.bankTransactionAllocation.create = async ({ data }) => {
  for (const existing of state.allocations.values()) {
    if (
      existing.organizationId === data.organizationId &&
      existing.erpType === data.erpType &&
      existing.erpId === data.erpId
    ) {
      const err = new Error('Unique constraint failed');
      err.code = 'P2002';
      throw err;
    }
  }
  const id = `alloc-${state.nextId++}`;
  const rec = { id, createdAt: new Date(), notes: null, createdBy: null, ...data };
  state.allocations.set(id, rec);
  return { ...rec };
};
prisma.bankTransactionAllocation.delete = async ({ where }) => {
  const existing = state.allocations.get(where.id);
  state.allocations.delete(where.id);
  return existing;
};
prisma.bankTransactionAllocation.deleteMany = async ({ where } = {}) => {
  let count = 0;
  for (const [id, a] of state.allocations.entries()) {
    if (matchesAllocWhere(a, where)) {
      state.allocations.delete(id);
      count++;
    }
  }
  return { count };
};

prisma.$queryRaw = async (strings, ...values) => {
  const sql = Array.isArray(strings) ? strings.join(' ') : String(strings || '');
  if (sql.includes('BankTransaction') && sql.includes('FOR UPDATE')) {
    const [bankTxnId, orgId] = values;
    const row = state.transactions.get(bankTxnId);
    if (row && (!orgId || row.organizationId === orgId)) {
      return [{ id: row.id }];
    }
    return [];
  }
  return [];
};

prisma.$transaction = async (arg) => {
  if (typeof arg === 'function') {
    return arg(prisma);
  }
  return Promise.all(arg);
};

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/finance', financeRoutes);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function uploadStatement(baseUrl, token, filePath, filename, fields = {}) {
  const buf = fs.readFileSync(filePath);
  const fd = new FormData();
  fd.append('file', new Blob([buf]), filename);
  fd.append('bankAccountLabel', fields.bankAccountLabel || 'HDFC Main A/C');
  if (fields.dryRun !== undefined) fd.append('dryRun', String(fields.dryRun));
  return fetch(`${baseUrl}/api/v1/finance/bank-reconciliation/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: fd,
  });
}

const finToken = () => generateToken('fin-admin-1');
const centerToken = () => generateToken('center-admin-1');

test('a, c, d. CSV import parses Indian DD/MM/YYYY dates, commas + Cr marker, and deduplicates re-upload', async () => {
  resetState();
  const tmpFile = path.join(os.tmpdir(), `bank_test_${Date.now()}.csv`);
  const csvContent = [
    'Date,Narration,Ref No,Withdrawal,Deposit,Balance',
    '01/12/2026,NEFT CR UTR99887766,UTR99887766,,"25,000.00 Cr","1,25,000.00"',
    '02/12/2026,UNI FEE TRANSFER,UNIPAY123,"15,000.00",,"1,10,000.00"',
  ].join('\n');
  fs.writeFileSync(tmpFile, csvContent, 'utf8');

  const srv = await startServer();
  try {
    // First upload
    const r1 = await uploadStatement(srv.baseUrl, finToken(), tmpFile, 'stmt.csv');
    assert.equal(r1.status, 201);
    const j1 = (await r1.json()).data;
    assert.equal(j1.importedRows, 2);
    assert.equal(j1.duplicateRows, 0);

    const txns = Array.from(state.transactions.values());
    assert.equal(txns.length, 2);
    const creditRow = txns.find((t) => t.credit > 0);
    const debitRow = txns.find((t) => t.debit > 0);
    assert.equal(creditRow.credit, 25000);
    assert.equal(creditRow.debit, 0);
    assert.equal(creditRow.txnDate.toISOString().slice(0, 10), '2026-12-01');
    assert.equal(debitRow.debit, 15000);
    assert.equal(debitRow.credit, 0);
    assert.equal(debitRow.txnDate.toISOString().slice(0, 10), '2026-12-02');

    // Second upload of the same file -> 0 new rows, 2 duplicates, total count stays 2
    const r2 = await uploadStatement(srv.baseUrl, finToken(), tmpFile, 'stmt.csv');
    assert.equal(r2.status, 201);
    const j2 = (await r2.json()).data;
    assert.equal(j2.importedRows, 0);
    assert.equal(j2.duplicateRows, 2);
    assert.equal(state.transactions.size, 2);
  } finally {
    fs.rmSync(tmpFile, { force: true });
    await srv.close();
  }
});

test('b. XLSX with title rows above header (row 4) and footer summary imports only data rows and skips footer', async () => {
  resetState();
  const tmpFile = path.join(os.tmpdir(), `bank_test_${Date.now()}.xlsx`);
  const aoa = [
    ['HDFC BANK STATEMENT'],
    ['Account: 000123456789'],
    ['Period: Dec 2026'],
    ['Txn Date', 'Particulars', 'Ref No', 'Debit', 'Credit', 'Closing Balance'],
    ['03/12/2026', 'WALLET RECHARGE', 'UTR111', '', '10,500.00', '1,20,500.00'],
    ['04/12/2026', 'BANK CHARGES', 'CHG1', '150.00', '', '1,20,350.00'],
    ['', '', 'TOTAL', '150.00', '10,500.00', ''],
    ['', '', 'CLOSING SUMMARY', '', '', '1,20,350.00'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  XLSX.writeFile(wb, tmpFile);

  const srv = await startServer();
  try {
    const res = await uploadStatement(srv.baseUrl, finToken(), tmpFile, 'stmt.xlsx');
    assert.equal(res.status, 201);
    const data = (await res.json()).data;
    assert.equal(data.importedRows, 2);
    assert.equal(data.skippedRows, 2);
    assert.equal(state.transactions.size, 2);
  } finally {
    fs.rmSync(tmpFile, { force: true });
    await srv.close();
  }
});

test('e, f, g, h, i, j. Match link-only spies, direction guard, duplicate ERP link guard, mismatch confirm, unmatch, and report summary', async () => {
  resetState();
  state.statements.set('stmt-1', { id: 'stmt-1', organizationId: 'org-1', bankAccountLabel: 'HDFC Main' });
  state.transactions.set('btxn-credit-1', {
    id: 'btxn-credit-1',
    statementId: 'stmt-1',
    organizationId: 'org-1',
    txnDate: new Date('2026-12-01T00:00:00Z'),
    description: 'NEFT UTR99887766',
    reference: 'UTR99887766',
    debit: 0,
    credit: 25000,
    balanceAfter: 125000,
    rowHash: 'h1',
    matchStatus: 'unmatched',
    erpType: null,
    erpId: null,
    erpAmount: null,
    matchedAt: null,
    matchedBy: null,
    remarks: null,
  });
  state.transactions.set('btxn-credit-2', {
    id: 'btxn-credit-2',
    statementId: 'stmt-1',
    organizationId: 'org-1',
    txnDate: new Date('2026-12-01T00:00:00Z'),
    description: 'NEFT UTR55443322',
    reference: 'UTR55443322',
    debit: 0,
    credit: 25000,
    balanceAfter: 150000,
    rowHash: 'h2',
    matchStatus: 'unmatched',
    erpType: null,
    erpId: null,
    erpAmount: null,
    matchedAt: null,
    matchedBy: null,
    remarks: null,
  });

  const srv = await startServer();
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${finToken()}` };
  try {
    // (f) Credit line matched to money-out record (university_fee) -> 400
    const badDir = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/transactions/btxn-credit-1/match`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ erpType: 'university_fee', erpId: 'unifee-1' }),
    });
    assert.equal(badDir.status, 400);
    assert.match((await badDir.json()).message, /money-out/i);

    // (e) Valid credit match -> writes ONLY link on bank row; ERP write spies never throw
    const okMatch = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/transactions/btxn-credit-1/match`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ erpType: 'wallet_topup', erpId: 'topup-1', remarks: 'Matched UTR' }),
    });
    assert.equal(okMatch.status, 200);
    assert.equal(state.transactions.get('btxn-credit-1').matchStatus, 'matched');
    assert.equal(state.transactions.get('btxn-credit-1').erpId, 'topup-1');

    // (g) Linking already-matched ERP record (topup-1) to btxn-credit-2 -> 409 rejected
    const dupErp = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/transactions/btxn-credit-2/match`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ erpType: 'wallet_topup', erpId: 'topup-1' }),
    });
    assert.equal(dupErp.status, 409);

    // (h) Amount mismatch > 1 (25000 vs 24000) without confirm+remarks -> 400
    const mismatchReject = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/transactions/btxn-credit-2/match`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ erpType: 'wallet_topup', erpId: 'topup-mismatch' }),
    });
    assert.equal(mismatchReject.status, 400);
    assert.match((await mismatchReject.json()).message, /mismatch/i);

    // (h) Amount mismatch WITH confirmAmountMismatch: true and remarks -> 200
    const mismatchOk = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/transactions/btxn-credit-2/match`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        erpType: 'wallet_topup',
        erpId: 'topup-mismatch',
        confirmAmountMismatch: true,
        remarks: 'Bank fee deducted Rs 1000',
      }),
    });
    assert.equal(mismatchOk.status, 200);

    // (j) Report summary before unmatch: 1 fully matched (25k=25k), 1 partial (24k of 25k), 0 unmatched
    const sum1 = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/report/summary?from=2026-12-01&to=2026-12-02`, {
      headers: { Authorization: `Bearer ${finToken()}` },
    });
    assert.equal(sum1.status, 200);
    const s1 = (await sum1.json()).data;
    assert.equal(s1.totals.matchedCount, 1);
    assert.equal(s1.totals.partialCount, 1);
    assert.equal(s1.totals.unmatchedCount, 0);
    assert.equal(s1.totals.creditsIn, 50000);

    // (i) Unmatch btxn-credit-2 clears link and leaves ERP records untouched
    const unmatchRes = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/transactions/btxn-credit-2/unmatch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(unmatchRes.status, 200);
    assert.equal(state.transactions.get('btxn-credit-2').matchStatus, 'unmatched');
    assert.equal(state.transactions.get('btxn-credit-2').erpId, null);

    // Report summary after unmatch: 1 matched, 1 unmatched
    const sum2 = await fetch(`${srv.baseUrl}/api/v1/finance/bank-reconciliation/report/summary?from=2026-12-01&to=2026-12-02`, {
      headers: { Authorization: `Bearer ${finToken()}` },
    });
    assert.equal(sum2.status, 200);
    const s2 = (await sum2.json()).data;
    assert.equal(s2.totals.matchedCount, 1);
    assert.equal(s2.totals.unmatchedCount, 1);
  } finally {
    await srv.close();
  }
});

test('k. center_admin receives 403 on bank reconciliation endpoints', async () => {
  const srv = await startServer();
  const headers = { Authorization: `Bearer ${centerToken()}` };
  try {
    for (const [method, endpoint] of [
      ['GET', '/api/v1/finance/bank-reconciliation/statements'],
      ['GET', '/api/v1/finance/bank-reconciliation/transactions'],
      ['GET', '/api/v1/finance/bank-reconciliation/report/summary'],
      ['GET', '/api/v1/finance/bank-reconciliation/report/export'],
      ['POST', '/api/v1/finance/bank-reconciliation/transactions/btxn-1/match'],
    ]) {
      const res = await fetch(`${srv.baseUrl}${endpoint}`, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({ erpType: 'wallet_topup', erpId: 'topup-1' }) } : {}),
      });
      assert.equal(res.status, 403, `Expected 403 for center_admin on ${method} ${endpoint}, got ${res.status}`);
    }
  } finally {
    await srv.close();
  }
});
