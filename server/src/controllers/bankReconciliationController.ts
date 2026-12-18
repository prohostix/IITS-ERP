import crypto from 'crypto';
import fs from 'fs';
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  parseBankStatementFile,
  parseBankDate,
  computeRowHash,
  applySideOverride,
  SideOverride,
} from '../services/bankStatementParser.js';
import {
  findCandidates,
  lookupErpRecordForMatch,
  MONEY_IN_ERP_TYPES,
  MONEY_OUT_ERP_TYPES,
  ErpReconciliationType,
} from '../services/bankMatchCandidates.js';
import {
  BankAllocationError,
  EPSILON,
  effectiveAllocations,
  totals as computeLineTotals,
  linkPayment,
  linkPaymentInTx,
  unlinkAllocation,
  closeWithDifference,
  reopenLine,
  findLinesForPayment,
  findPaymentsForLine,
  findLinkedLineForPayment,
  getAllLinkedErpKeys,
  round2,
} from '../services/bankAllocations.js';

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

  const { bankAccountLabel, dryRun, sideOverride: rawSideOverride, periodFrom, periodTo } = req.body as {
    bankAccountLabel: string;
    dryRun?: 'true' | 'false';
    sideOverride?: SideOverride;
    periodFrom?: string;
    periodTo?: string;
  };
  const isDryRun = dryRun === 'true';
  const sideOverride: SideOverride =
    rawSideOverride === 'credit' || rawSideOverride === 'debit' ? rawSideOverride : 'detected';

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

  const rowsWithHash = applySideOverride(parsedResult.rows, sideOverride);

  let postCreditRows = 0;
  let postCreditTotal = 0;
  let postDebitRows = 0;
  let postDebitTotal = 0;
  for (const r of rowsWithHash) {
    if (r.credit > 0) {
      postCreditRows++;
      postCreditTotal += r.credit;
    } else if (r.debit > 0) {
      postDebitRows++;
      postDebitTotal += r.debit;
    }
  }
  postCreditTotal = round2(postCreditTotal);
  postDebitTotal = round2(postDebitTotal);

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
        sideSummary: parsedResult.sideSummary,
        sideOverride,
        creditRows: postCreditRows,
        creditTotal: postCreditTotal,
        debitRows: postDebitRows,
        debitTotal: postDebitTotal,
        preview: uniqueInFile.slice(0, 20).map((r) => ({
          txnDate: r.txnDate.toISOString(),
          description: r.description,
          reference: r.reference,
          debit: r.debit,
          credit: r.credit,
          balanceAfter: r.balanceAfter,
          sideSource: r.sideSource,
          overridden: r.overridden,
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
      source: 'statement',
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
      sideSummary: parsedResult.sideSummary,
      sideOverride,
      creditRows: postCreditRows,
      creditTotal: postCreditTotal,
      debitRows: postDebitRows,
      debitTotal: postDebitTotal,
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
      source: true,
      fileName: true,
      originalName: true,
      periodFrom: true,
      periodTo: true,
      totalRows: true,
      importedRows: true,
      duplicateRows: true,
      skippedRows: true,
      createdAt: true,
      transactions: {
        select: {
          id: true,
          erpType: true,
          erpId: true,
          allocations: { select: { id: true } },
        },
      },
    },
  });

  const data = statements.map(({ transactions, ...s }: any) => {
    const txns = Array.isArray(transactions) ? transactions : [];
    const linkedCount = txns.filter(
      (t: any) => Boolean(t.erpType || t.erpId || (Array.isArray(t.allocations) && t.allocations.length > 0))
    ).length;
    return {
      ...s,
      source: s.source || 'statement',
      lineCount: txns.length,
      linkedCount,
    };
  });
  res.json({ success: true, data });
});

export const deleteStatement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id } = req.params;

  const statement = await prisma.bankStatement.findFirst({
    where: { id, organizationId },
    select: {
      id: true,
      source: true,
      filePath: true,
      originalName: true,
      bankAccountLabel: true,
      transactions: {
        select: {
          id: true,
          erpType: true,
          erpId: true,
          allocations: { select: { id: true } },
        },
      },
    },
  });

  if (!statement) {
    res.status(404).json({ success: false, message: 'Bank statement not found' });
    return;
  }

  if (statement.source === 'manual') {
    res.status(400).json({
      success: false,
      message: 'Manual entries cannot be deleted as a statement.',
    });
    return;
  }

  const txns = Array.isArray((statement as any).transactions) ? (statement as any).transactions : [];
  const linkedCount = txns.filter(
    (t: any) => Boolean(t.erpType || t.erpId || (Array.isArray(t.allocations) && t.allocations.length > 0))
  ).length;

  if (linkedCount > 0) {
    res.status(409).json({
      success: false,
      message: `Cannot delete statement: ${linkedCount} bank ${linkedCount === 1 ? 'line is' : 'lines are'} linked to a payment or allocation. Unmatch them first.`,
      linkedCount,
    });
    return;
  }

  const deletedLines = await prisma.$transaction(async (tx: any) => {
    const delTxns = await tx.bankTransaction.deleteMany({
      where: { statementId: statement.id, organizationId },
    });
    await tx.bankStatement.delete({
      where: { id: statement.id },
    });
    return delTxns.count;
  });

  if (statement.filePath) {
    try {
      fs.unlinkSync(statement.filePath);
    } catch {
      // Ignore if file already missing on disk
    }
  }

  res.json({
    success: true,
    data: {
      id: statement.id,
      deletedLines,
    },
  });
});

export const createManualBankLine = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const userId = req.user.id;
  const { bankAccountLabel, txnDate: rawDate, direction, amount, reference, description, remarks } = req.body as {
    bankAccountLabel: string;
    txnDate: string;
    direction: 'credit' | 'debit';
    amount: number;
    reference?: string | null;
    description: string;
    remarks?: string | null;
  };

  const parsedDate = parseBankDate(rawDate);
  if (!parsedDate) {
    res.status(400).json({ success: false, message: 'Invalid transaction date' });
    return;
  }

  const cleanLabel = bankAccountLabel.trim();
  const cleanDesc = description.trim();
  const cleanRef = typeof reference === 'string' && reference.trim() ? reference.trim() : null;
  const cleanRemarks = typeof remarks === 'string' && remarks.trim() ? remarks.trim() : null;
  const roundedAmt = round2(Number(amount));
  const debit = direction === 'debit' ? roundedAmt : 0;
  const credit = direction === 'credit' ? roundedAmt : 0;

  let manualStatement = await prisma.bankStatement.findFirst({
    where: {
      organizationId,
      bankAccountLabel: cleanLabel,
      source: 'manual',
    },
  });

  if (!manualStatement) {
    manualStatement = await prisma.bankStatement.create({
      data: {
        organizationId,
        bankAccountLabel: cleanLabel,
        source: 'manual',
        fileName: null,
        originalName: null,
        filePath: null,
        uploadedBy: userId,
        periodFrom: parsedDate,
        periodTo: parsedDate,
        totalRows: 0,
        importedRows: 0,
        duplicateRows: 0,
        skippedRows: 0,
      },
    });
  }

  const baseHash = computeRowHash({
    txnDate: parsedDate,
    debit,
    credit,
    description: cleanDesc,
    reference: cleanRef,
    balanceAfter: null,
  });
  const nonce = `${Date.now()}-${crypto.randomUUID()}`;
  const rowHash = crypto.createHash('sha256').update(`${baseHash}|manual|${nonce}`).digest('hex');

  const created = await prisma.bankTransaction.create({
    data: {
      statementId: manualStatement.id,
      organizationId,
      txnDate: parsedDate,
      description: cleanDesc,
      reference: cleanRef,
      debit,
      credit,
      balanceAfter: null,
      rowHash,
      matchStatus: 'unmatched',
      remarks: cleanRemarks,
      rawRow: {
        source: 'manual',
        createdBy: userId,
        bankAccountLabel: cleanLabel,
      } as any,
    },
  });

  const nextFrom =
    manualStatement.periodFrom && manualStatement.periodFrom < parsedDate
      ? manualStatement.periodFrom
      : parsedDate;
  const nextTo =
    manualStatement.periodTo && manualStatement.periodTo > parsedDate
      ? manualStatement.periodTo
      : parsedDate;

  await prisma.bankStatement.update({
    where: { id: manualStatement.id },
    data: {
      totalRows: (manualStatement.totalRows || 0) + 1,
      importedRows: (manualStatement.importedRows || 0) + 1,
      periodFrom: nextFrom,
      periodTo: nextTo,
    },
  });

  res.status(201).json({
    success: true,
    data: {
      ...created,
      bankAccountLabel: cleanLabel,
      source: 'manual',
    },
  });
});

export const listBankAccounts = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const rows = await prisma.bankStatement.findMany({
    where: { organizationId },
    select: { bankAccountLabel: true },
    orderBy: { bankAccountLabel: 'asc' },
  });
  const labels = Array.from(
    new Set(rows.map((r: any) => String(r.bankAccountLabel || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  res.json({ success: true, data: labels });
});

export const listTransactions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const fromDate = parseDateBound(req.query.from);
  const toDate = parseDateBound(req.query.to, true);
  const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
  const rawDirection = typeof req.query.direction === 'string' ? req.query.direction.trim().toLowerCase() : 'all';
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
  if (['unmatched', 'partial', 'matched', 'ignored'].includes(rawStatus)) {
    listWhere.matchStatus = rawStatus;
  }
  if (rawDirection === 'credit') {
    listWhere.credit = { gt: 0 };
  } else if (rawDirection === 'debit') {
    listWhere.debit = { gt: 0 };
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
        matchedBy: true,
        remarks: true,
        writeOffAmount: true,
        writeOffReason: true,
        writeOffAt: true,
        writeOffBy: true,
        statement: { select: { bankAccountLabel: true } },
        allocations: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            erpType: true,
            erpId: true,
            amount: true,
            createdBy: true,
            createdAt: true,
            notes: true,
          },
        },
      },
    }),
    prisma.bankTransaction.count({ where: listWhere }),
    prisma.bankTransaction.findMany({
      where: baseWhere,
      select: {
        debit: true,
        credit: true,
        matchStatus: true,
        erpType: true,
        erpId: true,
        erpAmount: true,
        writeOffAmount: true,
        allocations: { select: { amount: true, erpType: true, erpId: true } },
      },
    }),
  ]);

  const allAllocRefs: Array<{ erpType: string | null; erpId: string | null }> = [];
  for (const r of rows) {
    for (const a of effectiveAllocations(r, r.allocations)) {
      allAllocRefs.push({ erpType: a.erpType, erpId: a.erpId });
    }
  }
  const refMap = await resolveMatchedReferences(organizationId, allAllocRefs);

  let credit = 0;
  let debit = 0;
  let matchedCount = 0;
  let partialCount = 0;
  let unmatchedCount = 0;
  let ignoredCount = 0;
  let matchedAmount = 0;
  let partialAmount = 0;
  let unmatchedAmount = 0;
  let writtenOffAmount = 0;

  for (const r of allInRange) {
    const c = Number(r.credit || 0);
    const d = Number(r.debit || 0);
    credit += c;
    debit += d;
    const t = computeLineTotals(r, r.allocations);
    writtenOffAmount += t.writeOff;
    if (t.state === 'matched') {
      matchedCount++;
      matchedAmount += t.allocated;
    } else if (t.state === 'partial') {
      partialCount++;
      partialAmount += t.allocated;
      unmatchedAmount += t.remaining;
    } else if (t.state === 'ignored') {
      ignoredCount++;
    } else {
      unmatchedCount++;
      unmatchedAmount += t.remaining;
    }
  }

  const data = rows.map((r) => {
    const eff = effectiveAllocations(r, r.allocations);
    const t = computeLineTotals(r, r.allocations);
    const refs = eff
      .map((a) => refMap.get(`${a.erpType}:${a.erpId}`) || a.erpType)
      .filter(Boolean);
    return {
      id: r.id,
      statementId: r.statementId,
      bankAccountLabel: r.statement?.bankAccountLabel || '',
      txnDate: r.txnDate,
      description: r.description,
      reference: r.reference,
      debit: r.debit,
      credit: r.credit,
      balanceAfter: r.balanceAfter,
      matchStatus: t.state,
      erpType: r.erpType,
      erpId: r.erpId,
      erpAmount: r.erpAmount,
      matchedReference: refs.length === 1 ? refs[0] : refs.length > 1 ? `${refs.length} payments` : null,
      matchedAt: r.matchedAt,
      remarks: r.remarks,
      allocated: t.allocated,
      remaining: t.remaining,
      writeOffAmount: t.writeOff > EPSILON ? t.writeOff : null,
      writeOffReason: r.writeOffReason,
      writeOffAt: r.writeOffAt,
      linkedPaymentsCount: eff.length,
    };
  });

  res.json({
    success: true,
    data,
    totals: {
      credit: round2(credit),
      debit: round2(debit),
      matchedCount,
      partialCount,
      unmatchedCount,
      ignoredCount,
      matchedAmount: round2(matchedAmount),
      partialAmount: round2(partialAmount),
      unmatchedAmount: round2(unmatchedAmount),
      writtenOffAmount: round2(writtenOffAmount),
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

  const excludeKeys = await getAllLinkedErpKeys(organizationId);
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

  // Rule 3: ERP record must not already be linked to another bank row (legacy or allocation)
  const [existingLegacy, existingAlloc] = await Promise.all([
    prisma.bankTransaction.findFirst({
      where: {
        organizationId,
        matchStatus: { in: ['matched', 'partial'] },
        erpType,
        erpId,
        id: { not: txn.id },
      },
      select: { id: true },
    }),
    prisma.bankTransactionAllocation.findFirst({
      where: { organizationId, erpType, erpId },
      select: { id: true },
    }),
  ]);
  if (existingLegacy || existingAlloc) {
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

  // Rule 5: write ONLY the allocation + BankTransaction link fields inside a locking transaction
  try {
    const result = await prisma.$transaction(async (tx) => {
      if (txn.matchStatus === 'ignored') {
        await tx.bankTransaction.update({
          where: { id: txn.id },
          data: { matchStatus: 'unmatched' },
        });
      }
      const linked = await linkPaymentInTx(tx, {
        organizationId,
        userId,
        bankTransactionId: txn.id,
        erpType,
        erpId,
        notes: remarks !== undefined ? remarks.trim() || null : txn.remarks,
        knownErpRecord: erpRecord,
      });
      if (remarks !== undefined) {
        const updatedWithRemarks = await tx.bankTransaction.update({
          where: { id: txn.id },
          data: { remarks: remarks.trim() || null },
        });
        linked.line = { ...linked.line, remarks: updatedWithRemarks.remarks };
      }
      return linked;
    });

    res.json({
      success: true,
      data: {
        ...result.line,
        matchedReference: erpRecord.reference,
        totals: result.totals,
      },
    });
  } catch (err) {
    if (err instanceof BankAllocationError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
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

  const updated = await prisma.$transaction(async (tx) => {
    await tx.bankTransactionAllocation.deleteMany({
      where: { organizationId, bankTransactionId: txn.id },
    });
    return tx.bankTransaction.update({
      where: { id: txn.id },
      data: {
        matchStatus: 'unmatched',
        erpType: null,
        erpId: null,
        erpAmount: null,
        matchedAt: null,
        matchedBy: null,
        writeOffAmount: null,
        writeOffReason: null,
        writeOffAt: null,
        writeOffBy: null,
        ...(incomingRemarks !== undefined ? { remarks: incomingRemarks } : {}),
      },
    });
  });

  res.json({ success: true, data: updated });
});

export const ignoreTransaction = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const txn = await prisma.bankTransaction.findFirst({
    where: { id: req.params.id, organizationId },
    include: { allocations: { select: { id: true, amount: true, erpType: true, erpId: true } } },
  });
  if (!txn) {
    res.status(404).json({ success: false, message: 'Bank transaction not found' });
    return;
  }

  const eff = effectiveAllocations(txn, txn.allocations);
  const t = computeLineTotals(txn, txn.allocations);
  if (eff.length > 0 || t.writeOff > EPSILON) {
    res.status(409).json({
      success: false,
      message: 'Cannot ignore a bank line that has linked payments or a write-off. Unlink or reopen it first.',
    });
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
    select: {
      txnDate: true,
      debit: true,
      credit: true,
      matchStatus: true,
      erpType: true,
      erpId: true,
      erpAmount: true,
      writeOffAmount: true,
      allocations: { select: { amount: true, erpType: true, erpId: true } },
    },
  });

  const byDay = new Map<
    string,
    {
      date: string;
      creditsIn: number;
      debitsOut: number;
      matchedCount: number;
      matchedAmount: number;
      partialCount: number;
      partialAmount: number;
      unmatchedCount: number;
      unmatchedAmount: number;
      writtenOffAmount: number;
      ignoredCount: number;
    }
  >();

  const totals = {
    creditsIn: 0,
    debitsOut: 0,
    matchedCount: 0,
    matchedAmount: 0,
    partialCount: 0,
    partialAmount: 0,
    unmatchedCount: 0,
    unmatchedAmount: 0,
    writtenOffAmount: 0,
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
        partialCount: 0,
        partialAmount: 0,
        unmatchedCount: 0,
        unmatchedAmount: 0,
        writtenOffAmount: 0,
        ignoredCount: 0,
      });
    }
    const bucket = byDay.get(dayKey)!;
    const c = Number(r.credit || 0);
    const d = Number(r.debit || 0);
    const t = computeLineTotals(r, r.allocations);

    bucket.creditsIn += c;
    bucket.debitsOut += d;
    bucket.writtenOffAmount += t.writeOff;
    totals.creditsIn += c;
    totals.debitsOut += d;
    totals.writtenOffAmount += t.writeOff;

    if (t.state === 'matched') {
      bucket.matchedCount++;
      bucket.matchedAmount += t.allocated;
      totals.matchedCount++;
      totals.matchedAmount += t.allocated;
    } else if (t.state === 'partial') {
      bucket.partialCount++;
      bucket.partialAmount += t.allocated;
      bucket.unmatchedAmount += t.remaining;
      totals.partialCount++;
      totals.partialAmount += t.allocated;
      totals.unmatchedAmount += t.remaining;
    } else if (t.state === 'ignored') {
      bucket.ignoredCount++;
      totals.ignoredCount++;
    } else {
      bucket.unmatchedCount++;
      bucket.unmatchedAmount += t.remaining;
      totals.unmatchedCount++;
      totals.unmatchedAmount += t.remaining;
    }
  }

  res.json({
    success: true,
    data: {
      days: Array.from(byDay.values()),
      totals: {
        ...totals,
        creditsIn: round2(totals.creditsIn),
        debitsOut: round2(totals.debitsOut),
        matchedAmount: round2(totals.matchedAmount),
        partialAmount: round2(totals.partialAmount),
        unmatchedAmount: round2(totals.unmatchedAmount),
        writtenOffAmount: round2(totals.writtenOffAmount),
      },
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
  if (['unmatched', 'partial', 'matched', 'ignored'].includes(rawStatus)) {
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
      erpAmount: true,
      writeOffAmount: true,
      remarks: true,
      allocations: {
        orderBy: { createdAt: 'asc' },
        select: { erpType: true, erpId: true, amount: true },
      },
    },
  });

  const allRefs: Array<{ erpType: string | null; erpId: string | null }> = [];
  for (const r of rows) {
    for (const a of effectiveAllocations(r, r.allocations)) {
      allRefs.push({ erpType: a.erpType, erpId: a.erpId });
    }
  }
  const refMap = await resolveMatchedReferences(organizationId, allRefs);

  const lines = [
    'Date,Description,Reference,Debit,Credit,Balance,Status,Allocated,Remaining,Written off,Linked payments,Matched Type,Matched Reference,Remarks',
  ];

  for (const r of rows) {
    const eff = effectiveAllocations(r, r.allocations);
    const t = computeLineTotals(r, r.allocations);
    const matchedRef = r.erpType && r.erpId ? refMap.get(`${r.erpType}:${r.erpId}`) || '' : '';
    const linkedSummary = eff
      .map((a) => `${a.erpType}:${refMap.get(`${a.erpType}:${a.erpId}`) || a.erpId}(${Number(a.amount).toFixed(2)})`)
      .join(' | ');
    lines.push(
      [
        formatDateDMYUtc(new Date(r.txnDate)),
        r.description,
        r.reference || '',
        r.debit ? Number(r.debit).toFixed(2) : '',
        r.credit ? Number(r.credit).toFixed(2) : '',
        r.balanceAfter !== null && r.balanceAfter !== undefined ? Number(r.balanceAfter).toFixed(2) : '',
        t.state,
        t.allocated.toFixed(2),
        t.remaining.toFixed(2),
        t.writeOff.toFixed(2),
        linkedSummary,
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

// ─── Multi-Payment Allocations & Line Link Endpoints ─────────────────────────

async function enrichAllocations(
  organizationId: string,
  allocs: Array<{
    id?: string;
    erpType: string;
    erpId: string;
    amount: number;
    createdBy?: string | null;
    createdAt?: Date | string | null;
    notes?: string | null;
    isLegacy?: boolean;
  }>
) {
  if (allocs.length === 0) return [];
  const receiptIds = allocs.filter((a) => a.erpType === 'student_receipt').map((a) => a.erpId);
  const topupIds = allocs.filter((a) => a.erpType === 'wallet_topup').map((a) => a.erpId);
  const paymentIds = allocs.filter((a) => a.erpType === 'invoice_payment').map((a) => a.erpId);
  const uniFeeIds = allocs.filter((a) => a.erpType === 'university_fee').map((a) => a.erpId);
  const expenseIds = allocs.filter((a) => a.erpType === 'expense_reimbursement').map((a) => a.erpId);

  const [receipts, topups, payments, uniFees, expenses] = await Promise.all([
    receiptIds.length
      ? prisma.studentFeeReceipt.findMany({
          where: { organizationId, id: { in: receiptIds } },
          select: { id: true, referenceNo: true, receiptDate: true, enrollment: { select: { studentName: true } } },
        })
      : Promise.resolve([]),
    topupIds.length
      ? prisma.walletTopUp.findMany({
          where: { organizationId, id: { in: topupIds } },
          select: { id: true, referenceNumber: true, createdAt: true, studyCenter: { select: { name: true } } },
        })
      : Promise.resolve([]),
    paymentIds.length
      ? prisma.paymentEntry.findMany({
          where: { organizationId, id: { in: paymentIds } },
          select: { id: true, referenceNo: true, createdAt: true },
        })
      : Promise.resolve([]),
    uniFeeIds.length
      ? prisma.universityFeePayment.findMany({
          where: { organizationId, id: { in: uniFeeIds } },
          select: { id: true, referenceNo: true, paidAt: true, createdAt: true },
        })
      : Promise.resolve([]),
    expenseIds.length
      ? prisma.expenseClaim.findMany({
          where: { organizationId, id: { in: expenseIds } },
          select: { id: true, paymentReference: true, reimbursedAt: true, submittedAt: true, description: true },
        })
      : Promise.resolve([]),
  ]);

  const map = new Map<string, { typeLabel: string; reference: string | null; paymentFor: string; date: Date | null }>();
  for (const r of receipts) {
    map.set(`student_receipt:${r.id}`, {
      typeLabel: 'Student Receipt',
      reference: r.referenceNo || null,
      paymentFor: r.enrollment?.studentName || 'Student',
      date: r.receiptDate,
    });
  }
  for (const w of topups) {
    map.set(`wallet_topup:${w.id}`, {
      typeLabel: 'Wallet Top-Up',
      reference: w.referenceNumber || null,
      paymentFor: w.studyCenter?.name || 'Study Center',
      date: w.createdAt,
    });
  }
  for (const p of payments) {
    map.set(`invoice_payment:${p.id}`, {
      typeLabel: 'Invoice Payment',
      reference: p.referenceNo || null,
      paymentFor: 'Invoice Payment',
      date: p.createdAt,
    });
  }
  for (const u of uniFees) {
    map.set(`university_fee:${u.id}`, {
      typeLabel: 'University Fee',
      reference: u.referenceNo || null,
      paymentFor: 'University Fee',
      date: u.paidAt || u.createdAt,
    });
  }
  for (const e of expenses) {
    map.set(`expense_reimbursement:${e.id}`, {
      typeLabel: 'Expense',
      reference: e.paymentReference || null,
      paymentFor: e.description || 'Expense Reimbursement',
      date: e.reimbursedAt || e.submittedAt,
    });
  }

  return allocs.map((a) => {
    const meta = map.get(`${a.erpType}:${a.erpId}`);
    return {
      id: a.id || 'legacy',
      erpType: a.erpType,
      erpId: a.erpId,
      amount: Number(a.amount),
      typeLabel: meta?.typeLabel || a.erpType,
      reference: meta?.reference || null,
      paymentFor: meta?.paymentFor || a.erpId,
      date: meta?.date || a.createdAt || null,
      createdAt: a.createdAt || null,
      notes: a.notes || null,
      isLegacy: Boolean(a.isLegacy),
    };
  });
}

export const getMatchableLines = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const amount = Number(req.query.amount || 0);
  const rawDate = typeof req.query.date === 'string' && req.query.date.trim() ? req.query.date.trim() : new Date().toISOString();
  const date = new Date(rawDate);
  if (Number.isNaN(date.getTime())) {
    res.status(400).json({ success: false, message: 'Invalid date parameter' });
    return;
  }
  const direction = String(req.query.direction || 'in').toLowerCase() === 'out' ? 'out' : 'in';
  const lines = await findLinesForPayment(organizationId, { amount, date, direction });
  res.json({ success: true, data: lines });
});

export const getLineDetails = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const line = await prisma.bankTransaction.findFirst({
    where: { id: req.params.id, organizationId },
    include: {
      statement: { select: { bankAccountLabel: true } },
      allocations: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!line) {
    res.status(404).json({ success: false, message: 'Bank transaction not found' });
    return;
  }
  const eff = effectiveAllocations(line, line.allocations);
  const enriched = await enrichAllocations(organizationId, eff);
  const t = computeLineTotals(line, line.allocations);
  res.json({
    success: true,
    data: {
      line: {
        id: line.id,
        statementId: line.statementId,
        bankAccountLabel: line.statement?.bankAccountLabel || '',
        txnDate: line.txnDate,
        description: line.description,
        reference: line.reference,
        debit: line.debit,
        credit: line.credit,
        balanceAfter: line.balanceAfter,
        matchStatus: t.state,
        remarks: line.remarks,
        writeOffAmount: t.writeOff > EPSILON ? t.writeOff : null,
        writeOffReason: line.writeOffReason,
        writeOffAt: line.writeOffAt,
        writeOffBy: line.writeOffBy,
      },
      allocations: enriched,
      totals: t,
    },
  });
});

export const getLinePaymentCandidates = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  try {
    const result = await findPaymentsForLine(organizationId, req.params.id, q);
    res.json({ success: true, data: result.candidates, totals: result.totals });
  } catch (err) {
    if (err instanceof BankAllocationError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});

export const addLineAllocation = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const userId = req.user.id;
  const { erpType, erpId, notes } = req.body as {
    erpType: ErpReconciliationType;
    erpId: string;
    notes?: string;
  };
  try {
    const result = await linkPayment({
      organizationId,
      userId,
      bankTransactionId: req.params.id,
      erpType,
      erpId,
      notes,
    });
    const enriched = await enrichAllocations(
      organizationId,
      effectiveAllocations(result.line, result.allocations)
    );
    res.status(201).json({
      success: true,
      data: { line: result.line, allocations: enriched, totals: result.totals },
    });
  } catch (err) {
    if (err instanceof BankAllocationError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    if ((err as any)?.code === 'P2002') {
      res.status(409).json({ success: false, message: 'This ERP payment is already linked to a bank statement line' });
      return;
    }
    throw err;
  }
});

export const unlinkLineAllocation = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const userId = req.user.id;
  try {
    const result = await unlinkAllocation({
      organizationId,
      userId,
      bankTransactionId: req.params.id,
      allocationId: req.params.allocationId,
    });
    const enriched = await enrichAllocations(
      organizationId,
      effectiveAllocations(result.line, result.allocations)
    );
    res.json({
      success: true,
      data: { line: result.line, allocations: enriched, totals: result.totals },
    });
  } catch (err) {
    if (err instanceof BankAllocationError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});

export const closeLineWithDifference = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const userId = req.user.id;
  const { reason } = req.body as { reason: string };
  try {
    const result = await closeWithDifference({
      organizationId,
      userId,
      bankTransactionId: req.params.id,
      reason,
    });
    const enriched = await enrichAllocations(
      organizationId,
      effectiveAllocations(result.line, result.allocations)
    );
    res.json({
      success: true,
      data: { line: result.line, allocations: enriched, totals: result.totals },
    });
  } catch (err) {
    if (err instanceof BankAllocationError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});

export const reopenBankLine = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const userId = req.user.id;
  try {
    const result = await reopenLine({
      organizationId,
      userId,
      bankTransactionId: req.params.id,
    });
    const enriched = await enrichAllocations(
      organizationId,
      effectiveAllocations(result.line, result.allocations)
    );
    res.json({
      success: true,
      data: { line: result.line, allocations: enriched, totals: result.totals },
    });
  } catch (err) {
    if (err instanceof BankAllocationError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});

export const getPaymentLinkedLine = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { erpType, erpId } = req.params;
  const result = await findLinkedLineForPayment(organizationId, erpType, erpId);
  res.json({ success: true, data: result });
});
