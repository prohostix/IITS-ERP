import fs from 'fs';
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parseBankStatementFile, computeRowHash } from '../services/bankStatementParser.js';
import {
  findCandidates,
  lookupErpRecordForMatch,
  MONEY_IN_ERP_TYPES,
  MONEY_OUT_ERP_TYPES,
  ErpReconciliationType,
} from '../services/bankMatchCandidates.js';

function parseDateBound(raw: unknown, endOfDay = false): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const s = raw.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    return endOfDay
      ? new Date(Date.UTC(y, mo, d, 23, 59, 59, 999))
      : new Date(Date.UTC(y, mo, d, 0, 0, 0, 0));
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function formatDateDMYUtc(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatDateYMDUtc(d: Date): string {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function csvEscape(value: unknown): string {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function resolveMatchedReferences(
  organizationId: string,
  txns: Array<{ erpType: string | null; erpId: string | null }>
): Promise<Map<string, string | null>> {
  const byType: Record<string, Set<string>> = {
    wallet_topup: new Set(),
    student_receipt: new Set(),
    invoice_payment: new Set(),
    university_fee: new Set(),
    expense_reimbursement: new Set(),
  };

  for (const t of txns) {
    if (t.erpType && t.erpId && byType[t.erpType]) {
      byType[t.erpType].add(t.erpId);
    }
  }

  const refMap = new Map<string, string | null>();
  const [topUps, receipts, payments, uniFees, expenses] = await Promise.all([
    byType.wallet_topup.size > 0
      ? prisma.walletTopUp.findMany({
          where: { organizationId, id: { in: Array.from(byType.wallet_topup) } },
          select: { id: true, referenceNumber: true },
        })
      : Promise.resolve([]),
    byType.student_receipt.size > 0
      ? prisma.studentFeeReceipt.findMany({
          where: { organizationId, id: { in: Array.from(byType.student_receipt) } },
          select: { id: true, referenceNo: true },
        })
      : Promise.resolve([]),
    byType.invoice_payment.size > 0
      ? prisma.paymentEntry.findMany({
          where: { organizationId, id: { in: Array.from(byType.invoice_payment) } },
          select: { id: true, referenceNo: true },
        })
      : Promise.resolve([]),
    byType.university_fee.size > 0
      ? prisma.universityFeePayment.findMany({
          where: { organizationId, id: { in: Array.from(byType.university_fee) } },
          select: { id: true, referenceNo: true },
        })
      : Promise.resolve([]),
    byType.expense_reimbursement.size > 0
      ? prisma.expenseClaim.findMany({
          where: { organizationId, id: { in: Array.from(byType.expense_reimbursement) } },
          select: { id: true, paymentReference: true },
        })
      : Promise.resolve([]),
  ]);

  for (const r of topUps) refMap.set(`wallet_topup:${r.id}`, r.referenceNumber || null);
  for (const r of receipts) refMap.set(`student_receipt:${r.id}`, r.referenceNo || null);
  for (const r of payments) refMap.set(`invoice_payment:${r.id}`, r.referenceNo || null);
  for (const r of uniFees) refMap.set(`university_fee:${r.id}`, r.referenceNo || null);
  for (const r of expenses) refMap.set(`expense_reimbursement:${r.id}`, r.paymentReference || null);

  return refMap;
}

export const importStatement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const userId = req.user.id;
  const file = req.file;

  if (!file) {
    res.status(400).json({ success: false, message: 'Statement file (.xlsx, .xls, or .csv) is required' });
    return;
  }

  const { bankAccountLabel, dryRun, periodFrom, periodTo } = req.body as {
    bankAccountLabel: string;
    dryRun?: 'true' | 'false';
    periodFrom?: string;
    periodTo?: string;
  };
  const isDryRun = dryRun === 'true';

  let parsedResult;
  try {
    parsedResult = parseBankStatementFile(file.path);
  } catch (err: any) {
    if (isDryRun) {
      try { fs.unlinkSync(file.path); } catch {}
    }
    res.status(400).json({
      success: false,
      message: err?.message || 'Failed to parse bank statement file',
    });
    return;
  }

  const rowsWithHash = parsedResult.rows.map((r) => ({
    ...r,
    rowHash: computeRowHash(r),
  }));

  // Deduplicate within the uploaded file itself
  const seenInFile = new Set<string>();
  const uniqueInFile: typeof rowsWithHash = [];
  let inFileDuplicates = 0;
  for (const r of rowsWithHash) {
    if (seenInFile.has(r.rowHash)) {
      inFileDuplicates++;
      continue;
    }
    seenInFile.add(r.rowHash);
    uniqueInFile.push(r);
  }

  const candidateHashes = uniqueInFile.map((r) => r.rowHash);
  const existingRows =
    candidateHashes.length > 0
      ? await prisma.bankTransaction.findMany({
          where: { organizationId, rowHash: { in: candidateHashes } },
          select: { rowHash: true },
        })
      : [];
  const existingHashSet = new Set(existingRows.map((r) => r.rowHash));
  const dbDuplicates = uniqueInFile.filter((r) => existingHashSet.has(r.rowHash)).length;
  const totalDuplicates = inFileDuplicates + dbDuplicates;

  if (isDryRun) {
    try { fs.unlinkSync(file.path); } catch {}
    res.json({
      success: true,
      data: {
        parsed: parsedResult.rows.length,
        skipped: parsedResult.skipped,
        duplicates: totalDuplicates,
        headers: parsedResult.headers,
        preview: uniqueInFile.slice(0, 20).map((r) => ({
          txnDate: r.txnDate.toISOString(),
          description: r.description,
          reference: r.reference,
          debit: r.debit,
          credit: r.credit,
          balanceAfter: r.balanceAfter,
          isDuplicate: existingHashSet.has(r.rowHash),
        })),
      },
    });
    return;
  }

  const dates = uniqueInFile.map((r) => r.txnDate.getTime());
  const computedFrom = parseDateBound(periodFrom) || (dates.length > 0 ? new Date(Math.min(...dates)) : null);
  const computedTo = parseDateBound(periodTo, true) || (dates.length > 0 ? new Date(Math.max(...dates)) : null);

  const statement = await prisma.bankStatement.create({
    data: {
      organizationId,
      bankAccountLabel: bankAccountLabel.trim(),
      fileName: file.filename,
      originalName: file.originalname,
      filePath: file.path,
      uploadedBy: userId,
      periodFrom: computedFrom,
      periodTo: computedTo,
      totalRows: parsedResult.rows.length,
      importedRows: 0,
      duplicateRows: 0,
      skippedRows: parsedResult.skipped,
    },
  });

  let importedRows = 0;
  if (uniqueInFile.length > 0) {
    const created = await prisma.bankTransaction.createMany({
      data: uniqueInFile.map((r) => ({
        statementId: statement.id,
        organizationId,
        txnDate: r.txnDate,
        description: r.description,
        reference: r.reference,
        debit: r.debit,
        credit: r.credit,
        balanceAfter: r.balanceAfter,
        rowHash: r.rowHash,
        matchStatus: 'unmatched',
        rawRow: r.rawRow as any,
      })),
      skipDuplicates: true,
    });
    importedRows = created.count;
  }

  const duplicateRows = Math.max(0, parsedResult.rows.length - importedRows);
  const updatedStatement = await prisma.bankStatement.update({
    where: { id: statement.id },
    data: { importedRows, duplicateRows },
  });

  res.status(201).json({
    success: true,
    data: {
      statement: updatedStatement,
      totalRows: parsedResult.rows.length,
      importedRows,
      duplicateRows,
      skippedRows: parsedResult.skipped,
    },
  });
});

export const listStatements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const statements = await prisma.bankStatement.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true,
      bankAccountLabel: true,
      fileName: true,
      originalName: true,
      periodFrom: true,
      periodTo: true,
      totalRows: true,
      importedRows: true,
      duplicateRows: true,
      skippedRows: true,
      createdAt: true,
    },
  });
  res.json({ success: true, data: statements });
});

export const listTransactions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const fromDate = parseDateBound(req.query.from);
  const toDate = parseDateBound(req.query.to, true);
  const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
  const statementId = typeof req.query.statementId === 'string' && req.query.statementId.trim() ? req.query.statementId.trim() : null;

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const skip = (page - 1) * limit;

  const baseWhere: any = { organizationId };
  if (fromDate || toDate) {
    baseWhere.txnDate = {};
    if (fromDate) baseWhere.txnDate.gte = fromDate;
    if (toDate) baseWhere.txnDate.lte = toDate;
  }
  if (statementId) {
    baseWhere.statementId = statementId;
  }

  const listWhere: any = { ...baseWhere };
  if (['unmatched', 'matched', 'ignored'].includes(rawStatus)) {
    listWhere.matchStatus = rawStatus;
  }

  const [rows, total, allInRange] = await Promise.all([
    prisma.bankTransaction.findMany({
      where: listWhere,
      orderBy: [{ txnDate: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: limit,
      select: {
        id: true,
        statementId: true,
        txnDate: true,
        description: true,
        reference: true,
        debit: true,
        credit: true,
        balanceAfter: true,
        matchStatus: true,
        erpType: true,
        erpId: true,
        erpAmount: true,
        matchedAt: true,
        remarks: true,
        statement: { select: { bankAccountLabel: true } },
      },
    }),
    prisma.bankTransaction.count({ where: listWhere }),
    prisma.bankTransaction.findMany({
      where: baseWhere,
      select: { debit: true, credit: true, matchStatus: true },
    }),
  ]);

  const refMap = await resolveMatchedReferences(organizationId, rows);

  let credit = 0;
  let debit = 0;
  let matchedCount = 0;
  let unmatchedCount = 0;
  let ignoredCount = 0;
  let matchedAmount = 0;
  let unmatchedAmount = 0;

  for (const r of allInRange) {
    const c = Number(r.credit || 0);
    const d = Number(r.debit || 0);
    const lineAmt = c > 0 ? c : d;
    credit += c;
    debit += d;
    if (r.matchStatus === 'matched') {
      matchedCount++;
      matchedAmount += lineAmt;
    } else if (r.matchStatus === 'ignored') {
      ignoredCount++;
    } else {
      unmatchedCount++;
      unmatchedAmount += lineAmt;
    }
  }

  const data = rows.map((r) => ({
    id: r.id,
    statementId: r.statementId,
    bankAccountLabel: r.statement?.bankAccountLabel || '',
    txnDate: r.txnDate,
    description: r.description,
    reference: r.reference,
    debit: r.debit,
    credit: r.credit,
    balanceAfter: r.balanceAfter,
    matchStatus: r.matchStatus,
    erpType: r.erpType,
    erpId: r.erpId,
    erpAmount: r.erpAmount,
    matchedReference: r.erpType && r.erpId ? refMap.get(`${r.erpType}:${r.erpId}`) ?? null : null,
    matchedAt: r.matchedAt,
    remarks: r.remarks,
  }));

  res.json({
    success: true,
    data,
    totals: {
      credit: Math.round(credit * 100) / 100,
      debit: Math.round(debit * 100) / 100,
      matchedCount,
      unmatchedCount,
      ignoredCount,
      matchedAmount: Math.round(matchedAmount * 100) / 100,
      unmatchedAmount: Math.round(unmatchedAmount * 100) / 100,
    },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

export const candidates = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const txn = await prisma.bankTransaction.findFirst({
    where: { id: req.params.id, organizationId },
    select: { id: true, txnDate: true, debit: true, credit: true, reference: true, description: true },
  });

  if (!txn) {
    res.status(404).json({ success: false, message: 'Bank transaction not found' });
    return;
  }

  const alreadyMatched = await prisma.bankTransaction.findMany({
    where: {
      organizationId,
      matchStatus: 'matched',
      erpType: { not: null },
      erpId: { not: null },
      id: { not: txn.id },
    },
    select: { erpType: true, erpId: true },
  });

  const excludeKeys = new Set<string>();
  for (const m of alreadyMatched) {
    if (m.erpType && m.erpId) excludeKeys.add(`${m.erpType}:${m.erpId}`);
  }

  const searchRef = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const list = await findCandidates(organizationId, txn, excludeKeys, searchRef);
  res.json({ success: true, data: list });
});

export const matchTransaction = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const userId = req.user.id;
  const { erpType, erpId, remarks, confirmAmountMismatch } = req.body as {
    erpType: ErpReconciliationType;
    erpId: string;
    remarks?: string;
    confirmAmountMismatch?: boolean;
  };

  // Rule 1: bank row must exist in this organization and be unmatched or ignored
  const txn = await prisma.bankTransaction.findFirst({
    where: { id: req.params.id, organizationId },
  });
  if (!txn) {
    res.status(404).json({ success: false, message: 'Bank transaction not found' });
    return;
  }
  if (txn.matchStatus !== 'unmatched' && txn.matchStatus !== 'ignored') {
    res.status(400).json({ success: false, message: 'Bank transaction is already matched. Unmatch it first.' });
    return;
  }

  // Rule 2: direction must match and ERP record must exist in this organization
  const isBankCredit = Number(txn.credit || 0) > 0;
  if (isBankCredit && !MONEY_IN_ERP_TYPES.has(erpType)) {
    res.status(400).json({
      success: false,
      message: `Cannot match a bank credit (money in) to a money-out record (${erpType})`,
    });
    return;
  }
  if (!isBankCredit && !MONEY_OUT_ERP_TYPES.has(erpType)) {
    res.status(400).json({
      success: false,
      message: `Cannot match a bank debit (money out) to a money-in record (${erpType})`,
    });
    return;
  }

  const erpRecord = await lookupErpRecordForMatch(organizationId, erpType, erpId);
  if (!erpRecord) {
    res.status(404).json({ success: false, message: 'ERP record not found in this organization' });
    return;
  }

  // Rule 3: ERP record must not already be linked to another bank row
  const existingLink = await prisma.bankTransaction.findFirst({
    where: {
      organizationId,
      matchStatus: 'matched',
      erpType,
      erpId,
      id: { not: txn.id },
    },
    select: { id: true },
  });
  if (existingLink) {
    res.status(409).json({
      success: false,
      message: 'This ERP record is already linked to another bank transaction',
    });
    return;
  }

  // Rule 4: if |bankAmount - erpAmount| > 1, require confirmAmountMismatch=true AND non-empty remarks
  const bankAmount = isBankCredit ? Number(txn.credit) : Number(txn.debit);
  const erpAmount = Number(erpRecord.amount);
  if (Math.abs(bankAmount - erpAmount) > 1) {
    const cleanRemarks = (remarks || '').trim();
    if (!confirmAmountMismatch || !cleanRemarks) {
      res.status(400).json({
        success: false,
        message: `Amount mismatch: bank amount is Rs ${bankAmount.toLocaleString('en-IN')} while ERP record amount is Rs ${erpAmount.toLocaleString('en-IN')}. Confirm mismatch and provide remarks to proceed.`,
      });
      return;
    }
  }

  // Rule 5: write ONLY the link fields on BankTransaction (NEVER write to any ERP table)
  const updated = await prisma.bankTransaction.update({
    where: { id: txn.id },
    data: {
      matchStatus: 'matched',
      erpType,
      erpId,
      erpAmount,
      matchedAt: new Date(),
      matchedBy: userId,
      remarks: remarks !== undefined ? remarks.trim() || null : txn.remarks,
    },
  });

  res.json({
    success: true,
    data: {
      ...updated,
      matchedReference: erpRecord.reference,
    },
  });
});

export const unmatchTransaction = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const txn = await prisma.bankTransaction.findFirst({
    where: { id: req.params.id, organizationId },
  });
  if (!txn) {
    res.status(404).json({ success: false, message: 'Bank transaction not found' });
    return;
  }

  const incomingRemarks = typeof req.body?.remarks === 'string' && req.body.remarks.trim() ? req.body.remarks.trim() : undefined;

  const updated = await prisma.bankTransaction.update({
    where: { id: txn.id },
    data: {
      matchStatus: 'unmatched',
      erpType: null,
      erpId: null,
      erpAmount: null,
      matchedAt: null,
      matchedBy: null,
      ...(incomingRemarks !== undefined ? { remarks: incomingRemarks } : {}),
    },
  });

  res.json({ success: true, data: updated });
});

export const ignoreTransaction = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const txn = await prisma.bankTransaction.findFirst({
    where: { id: req.params.id, organizationId },
  });
  if (!txn) {
    res.status(404).json({ success: false, message: 'Bank transaction not found' });
    return;
  }

  const cleanRemarks = typeof req.body?.remarks === 'string' ? req.body.remarks.trim() || null : txn.remarks;

  const updated = await prisma.bankTransaction.update({
    where: { id: txn.id },
    data: {
      matchStatus: 'ignored',
      erpType: null,
      erpId: null,
      erpAmount: null,
      matchedAt: null,
      matchedBy: null,
      remarks: cleanRemarks,
    },
  });

  res.json({ success: true, data: updated });
});

export const reportSummary = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const fromDate = parseDateBound(req.query.from);
  const toDate = parseDateBound(req.query.to, true);

  const where: any = { organizationId };
  if (fromDate || toDate) {
    where.txnDate = {};
    if (fromDate) where.txnDate.gte = fromDate;
    if (toDate) where.txnDate.lte = toDate;
  }

  const rows = await prisma.bankTransaction.findMany({
    where,
    orderBy: { txnDate: 'asc' },
    select: { txnDate: true, debit: true, credit: true, matchStatus: true },
  });

  const byDay = new Map<
    string,
    {
      date: string;
      creditsIn: number;
      debitsOut: number;
      matchedCount: number;
      matchedAmount: number;
      unmatchedCount: number;
      unmatchedAmount: number;
      ignoredCount: number;
    }
  >();

  const totals = {
    creditsIn: 0,
    debitsOut: 0,
    matchedCount: 0,
    matchedAmount: 0,
    unmatchedCount: 0,
    unmatchedAmount: 0,
    ignoredCount: 0,
  };

  for (const r of rows) {
    const dayKey = formatDateYMDUtc(new Date(r.txnDate));
    if (!byDay.has(dayKey)) {
      byDay.set(dayKey, {
        date: dayKey,
        creditsIn: 0,
        debitsOut: 0,
        matchedCount: 0,
        matchedAmount: 0,
        unmatchedCount: 0,
        unmatchedAmount: 0,
        ignoredCount: 0,
      });
    }
    const bucket = byDay.get(dayKey)!;
    const c = Number(r.credit || 0);
    const d = Number(r.debit || 0);
    const amt = c > 0 ? c : d;

    bucket.creditsIn += c;
    bucket.debitsOut += d;
    totals.creditsIn += c;
    totals.debitsOut += d;

    if (r.matchStatus === 'matched') {
      bucket.matchedCount++;
      bucket.matchedAmount += amt;
      totals.matchedCount++;
      totals.matchedAmount += amt;
    } else if (r.matchStatus === 'ignored') {
      bucket.ignoredCount++;
      totals.ignoredCount++;
    } else {
      bucket.unmatchedCount++;
      bucket.unmatchedAmount += amt;
      totals.unmatchedCount++;
      totals.unmatchedAmount += amt;
    }
  }

  res.json({
    success: true,
    data: {
      days: Array.from(byDay.values()),
      totals,
    },
  });
});

export const exportReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const fromDate = parseDateBound(req.query.from);
  const toDate = parseDateBound(req.query.to, true);
  const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';

  const where: any = { organizationId };
  if (fromDate || toDate) {
    where.txnDate = {};
    if (fromDate) where.txnDate.gte = fromDate;
    if (toDate) where.txnDate.lte = toDate;
  }
  if (['unmatched', 'matched', 'ignored'].includes(rawStatus)) {
    where.matchStatus = rawStatus;
  }

  const rows = await prisma.bankTransaction.findMany({
    where,
    orderBy: [{ txnDate: 'asc' }, { createdAt: 'asc' }],
    select: {
      txnDate: true,
      description: true,
      reference: true,
      debit: true,
      credit: true,
      balanceAfter: true,
      matchStatus: true,
      erpType: true,
      erpId: true,
      remarks: true,
    },
  });

  const refMap = await resolveMatchedReferences(organizationId, rows);

  const lines = [
    'Date,Description,Reference,Debit,Credit,Balance,Status,Matched Type,Matched Reference,Remarks',
  ];

  for (const r of rows) {
    const matchedRef = r.erpType && r.erpId ? refMap.get(`${r.erpType}:${r.erpId}`) || '' : '';
    lines.push(
      [
        formatDateDMYUtc(new Date(r.txnDate)),
        r.description,
        r.reference || '',
        r.debit ? Number(r.debit).toFixed(2) : '',
        r.credit ? Number(r.credit).toFixed(2) : '',
        r.balanceAfter !== null && r.balanceAfter !== undefined ? Number(r.balanceAfter).toFixed(2) : '',
        r.matchStatus,
        r.erpType || '',
        matchedRef,
        r.remarks || '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  const fileTag = formatDateYMDUtc(new Date());
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bank-reconciliation-${fileTag}.csv"`);
  res.send(lines.join('\n'));
});
