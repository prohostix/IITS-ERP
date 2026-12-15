import prisma from '../lib/prisma.js';
import {
  MONEY_IN_ERP_TYPES,
  MONEY_OUT_ERP_TYPES,
  ErpReconciliationType,
  lookupErpRecordForMatch,
} from './bankMatchCandidates.js';

export const EPSILON = 0.01;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export class BankAllocationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'BankAllocationError';
    this.statusCode = statusCode;
  }
}

export interface BankLineLike {
  id?: string;
  debit: number;
  credit: number;
  matchStatus?: string | null;
  erpType?: string | null;
  erpId?: string | null;
  erpAmount?: number | null;
  matchedAt?: Date | string | null;
  matchedBy?: string | null;
  remarks?: string | null;
  writeOffAmount?: number | null;
  writeOffReason?: string | null;
  writeOffAt?: Date | string | null;
  writeOffBy?: string | null;
}

export interface AllocationLike {
  id?: string;
  bankTransactionId?: string;
  erpType: string;
  erpId: string;
  amount: number;
  createdBy?: string | null;
  createdAt?: Date | string | null;
  notes?: string | null;
  isLegacy?: boolean;
}

export type BankLineState = 'unmatched' | 'partial' | 'matched' | 'ignored';

export interface BankLineTotals {
  lineAmount: number;
  allocated: number;
  writeOff: number;
  remaining: number;
  state: BankLineState;
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function lineAmount(line: Pick<BankLineLike, 'debit' | 'credit'>): number {
  const credit = Number(line.credit || 0);
  if (credit > EPSILON) return round2(credit);
  return round2(Number(line.debit || 0));
}

export function effectiveAllocations(
  line: BankLineLike,
  allocs: AllocationLike[] = []
): AllocationLike[] {
  if (allocs.length > 0) return allocs;
  if (line.erpType && line.erpId) {
    const amt =
      line.erpAmount !== null && line.erpAmount !== undefined
        ? round2(Number(line.erpAmount))
        : lineAmount(line);
    return [
      {
        id: 'legacy',
        bankTransactionId: line.id,
        erpType: line.erpType,
        erpId: line.erpId,
        amount: amt,
        createdBy: line.matchedBy ?? null,
        createdAt: line.matchedAt ?? null,
        notes: line.remarks ?? null,
        isLegacy: true,
      },
    ];
  }
  return [];
}

export function totals(
  line: BankLineLike,
  allocs: AllocationLike[] = []
): BankLineTotals {
  const total = lineAmount(line);
  const eff = effectiveAllocations(line, allocs);
  const allocated = round2(eff.reduce((sum, a) => sum + (Number(a.amount) || 0), 0));
  const rawWriteOff = Number(line.writeOffAmount || 0);
  const writeOff = rawWriteOff > EPSILON ? round2(rawWriteOff) : 0;
  const remaining = Math.max(0, round2(total - allocated - writeOff));

  let state: BankLineState;
  if (line.matchStatus === 'ignored') {
    state = 'ignored';
  } else if (allocated <= EPSILON && writeOff <= EPSILON) {
    state = 'unmatched';
  } else if (allocated + writeOff >= total - EPSILON) {
    state = 'matched';
  } else {
    state = 'partial';
  }

  return { lineAmount: total, allocated, writeOff, remaining, state };
}

export function canAllocate(
  line: BankLineLike,
  allocs: AllocationLike[],
  amount: number
): boolean {
  const amt = Number(amount || 0);
  if (!Number.isFinite(amt) || amt <= EPSILON) return false;
  if (line.matchStatus === 'ignored') return false;
  const t = totals(line, allocs);
  if (t.writeOff > EPSILON) return false;
  if (amt > t.remaining + EPSILON) return false;
  return true;
}

async function lockBankLineInTx(
  tx: any,
  organizationId: string,
  bankTransactionId: string
) {
  const locked: Array<{ id: string }> = await tx.$queryRaw`
    SELECT id FROM "BankTransaction"
    WHERE id = ${bankTransactionId} AND "organizationId" = ${organizationId}
    FOR UPDATE
  `;
  if (!locked || locked.length === 0) {
    throw new BankAllocationError('Bank transaction not found', 404);
  }
  const line = await tx.bankTransaction.findFirst({
    where: { id: bankTransactionId, organizationId },
    include: { allocations: { orderBy: { createdAt: 'asc' } } },
  });
  if (!line) {
    throw new BankAllocationError('Bank transaction not found', 404);
  }
  return line;
}

export async function linkPaymentInTx(
  tx: any,
  params: {
    organizationId: string;
    userId: string;
    bankTransactionId: string;
    erpType: ErpReconciliationType;
    erpId: string;
    notes?: string | null;
    knownErpRecord?: { id: string; amount: number; reference: string | null; direction: 'in' | 'out' };
  }
) {
  const { organizationId, userId, bankTransactionId, erpType, erpId, notes, knownErpRecord } = params;

  const line = await lockBankLineInTx(tx, organizationId, bankTransactionId);

  if (line.matchStatus === 'ignored') {
    throw new BankAllocationError('Cannot link a payment to an ignored bank line', 409);
  }

  const erpRecord =
    knownErpRecord || (await lookupErpRecordForMatch(organizationId, erpType, erpId));
  if (!erpRecord) {
    throw new BankAllocationError(`ERP record (${erpType}) not found in this organization`, 404);
  }

  const isBankCredit = Number(line.credit || 0) > EPSILON;
  if (isBankCredit && !MONEY_IN_ERP_TYPES.has(erpType)) {
    throw new BankAllocationError(
      `Cannot link a money-out record (${erpType}) to a bank credit (money in) line`,
      400
    );
  }
  if (!isBankCredit && !MONEY_OUT_ERP_TYPES.has(erpType)) {
    throw new BankAllocationError(
      `Cannot link a money-in record (${erpType}) to a bank debit (money out) line`,
      400
    );
  }

  // Ensure payment is not already linked in BankTransactionAllocation
  const existingAlloc = await tx.bankTransactionAllocation.findFirst({
    where: { organizationId, erpType, erpId },
    select: { id: true, bankTransactionId: true },
  });
  if (existingAlloc) {
    throw new BankAllocationError(
      'This ERP payment is already linked to a bank statement line',
      409
    );
  }

  // Also ensure payment is not already linked via legacy single-match columns on another line
  const existingLegacy = await tx.bankTransaction.findFirst({
    where: {
      organizationId,
      erpType,
      erpId,
      matchStatus: { in: ['matched', 'partial'] },
    },
    select: { id: true },
  });
  if (existingLegacy) {
    throw new BankAllocationError(
      'This ERP payment is already linked to a bank statement line',
      409
    );
  }

  // Materialize legacy single-match row into BankTransactionAllocation if present so it is preserved
  let currentAllocs = [...line.allocations];
  if (currentAllocs.length === 0 && line.erpType && line.erpId) {
    const legacyRow = await tx.bankTransactionAllocation.create({
      data: {
        organizationId,
        bankTransactionId: line.id,
        erpType: line.erpType,
        erpId: line.erpId,
        amount: line.erpAmount != null ? round2(Number(line.erpAmount)) : lineAmount(line),
        createdBy: line.matchedBy ?? null,
        createdAt: line.matchedAt ?? new Date(),
        notes: line.remarks ?? null,
      },
    });
    currentAllocs.push(legacyRow);
  }

  const beforeTotals = totals(line, currentAllocs);
  if (beforeTotals.writeOff > EPSILON) {
    throw new BankAllocationError(
      'This bank line is closed with a write-off. Reopen it before adding allocations.',
      409
    );
  }

  const amount = round2(erpRecord.amount);
  if (amount <= EPSILON) {
    throw new BankAllocationError('ERP payment amount must be greater than zero', 400);
  }
  if (amount > beforeTotals.remaining + EPSILON) {
    throw new BankAllocationError(
      `Remaining on this line is Rs ${beforeTotals.remaining.toFixed(2)}`,
      400
    );
  }

  const created = await tx.bankTransactionAllocation.create({
    data: {
      organizationId,
      bankTransactionId: line.id,
      erpType,
      erpId,
      amount,
      createdBy: userId,
      notes: notes ? String(notes).trim() : null,
    },
  });

  const nextAllocs = [...currentAllocs, created];
  const nextTotals = totals(line, nextAllocs);
  const now = new Date();
  const single = nextAllocs.length === 1 ? nextAllocs[0] : null;

  const updatedLine = await tx.bankTransaction.update({
    where: { id: line.id },
    data: {
      matchStatus: nextTotals.state,
      erpType: single ? single.erpType : null,
      erpId: single ? single.erpId : null,
      erpAmount: single ? single.amount : null,
      matchedAt: now,
      matchedBy: userId,
      updatedAt: now,
    },
    include: { allocations: { orderBy: { createdAt: 'asc' } } },
  });

  return {
    line: updatedLine,
    allocation: created,
    allocations: updatedLine.allocations,
    totals: nextTotals,
  };
}

export async function linkPayment(params: {
  organizationId: string;
  userId: string;
  bankTransactionId: string;
  erpType: ErpReconciliationType;
  erpId: string;
  notes?: string | null;
}) {
  return prisma.$transaction((tx) => linkPaymentInTx(tx, params));
}

export async function unlinkAllocation(params: {
  organizationId: string;
  userId: string;
  bankTransactionId: string;
  allocationId: string;
}) {
  const { organizationId, bankTransactionId, allocationId } = params;

  return prisma.$transaction(async (tx) => {
    const line = await lockBankLineInTx(tx, organizationId, bankTransactionId);

    if (allocationId === 'legacy') {
      if (!line.erpType || !line.erpId) {
        throw new BankAllocationError('Allocation not found on this bank line', 404);
      }
      const nextTotals = totals(
        { ...line, erpType: null, erpId: null, erpAmount: null },
        []
      );
      const updatedLine = await tx.bankTransaction.update({
        where: { id: line.id },
        data: {
          matchStatus: nextTotals.state,
          erpType: null,
          erpId: null,
          erpAmount: null,
          matchedAt: null,
          matchedBy: null,
          updatedAt: new Date(),
        },
        include: { allocations: { orderBy: { createdAt: 'asc' } } },
      });
      return { line: updatedLine, allocations: updatedLine.allocations, totals: nextTotals };
    }

    const target = line.allocations.find((a: any) => a.id === allocationId);
    if (!target) {
      throw new BankAllocationError('Allocation not found on this bank line', 404);
    }

    await tx.bankTransactionAllocation.delete({ where: { id: target.id } });

    const remainingAllocs = line.allocations.filter((a: any) => a.id !== target.id);
    const nextTotals = totals(
      { ...line, erpType: null, erpId: null, erpAmount: null },
      remainingAllocs
    );
    const single = remainingAllocs.length === 1 ? remainingAllocs[0] : null;
    const isEmpty = remainingAllocs.length === 0;

    const updatedLine = await tx.bankTransaction.update({
      where: { id: line.id },
      data: {
        matchStatus: nextTotals.state,
        erpType: single ? single.erpType : null,
        erpId: single ? single.erpId : null,
        erpAmount: single ? single.amount : null,
        matchedAt: isEmpty ? null : line.matchedAt,
        matchedBy: isEmpty ? null : line.matchedBy,
        updatedAt: new Date(),
      },
      include: { allocations: { orderBy: { createdAt: 'asc' } } },
    });

    return { line: updatedLine, allocations: updatedLine.allocations, totals: nextTotals };
  });
}

export async function closeWithDifference(params: {
  organizationId: string;
  userId: string;
  bankTransactionId: string;
  reason: string;
}) {
  const { organizationId, userId, bankTransactionId, reason } = params;
  const trimmedReason = String(reason || '').trim();
  if (trimmedReason.length < 5) {
    throw new BankAllocationError('Write-off reason must be at least 5 characters', 400);
  }

  return prisma.$transaction(async (tx) => {
    const line = await lockBankLineInTx(tx, organizationId, bankTransactionId);
    if (line.matchStatus === 'ignored') {
      throw new BankAllocationError('Cannot close an ignored bank line with a write-off', 409);
    }

    const current = totals(line, line.allocations);
    if (current.writeOff > EPSILON) {
      throw new BankAllocationError('This bank line already has a write-off', 409);
    }
    if (current.remaining <= EPSILON) {
      throw new BankAllocationError('No remaining difference to write off on this line', 400);
    }

    const now = new Date();
    const updatedLine = await tx.bankTransaction.update({
      where: { id: line.id },
      data: {
        writeOffAmount: current.remaining,
        writeOffReason: trimmedReason,
        writeOffAt: now,
        writeOffBy: userId,
        matchStatus: 'matched',
        updatedAt: now,
      },
      include: { allocations: { orderBy: { createdAt: 'asc' } } },
    });

    const nextTotals = totals(updatedLine, updatedLine.allocations);
    return { line: updatedLine, allocations: updatedLine.allocations, totals: nextTotals };
  });
}

export async function reopenLine(params: {
  organizationId: string;
  userId: string;
  bankTransactionId: string;
}) {
  const { organizationId, bankTransactionId } = params;

  return prisma.$transaction(async (tx) => {
    const line = await lockBankLineInTx(tx, organizationId, bankTransactionId);
    const nextTotals = totals(
      {
        ...line,
        writeOffAmount: null,
        writeOffReason: null,
        writeOffAt: null,
        writeOffBy: null,
      },
      line.allocations
    );

    const updatedLine = await tx.bankTransaction.update({
      where: { id: line.id },
      data: {
        writeOffAmount: null,
        writeOffReason: null,
        writeOffAt: null,
        writeOffBy: null,
        matchStatus: nextTotals.state,
        updatedAt: new Date(),
      },
      include: { allocations: { orderBy: { createdAt: 'asc' } } },
    });

    return { line: updatedLine, allocations: updatedLine.allocations, totals: nextTotals };
  });
}

export async function findLinesForPayment(
  organizationId: string,
  params: { amount: number; date: Date; direction: 'in' | 'out' }
) {
  const amount = round2(Number(params.amount || 0));
  const targetDate = params.date instanceof Date ? params.date : new Date(params.date);
  const minDate = new Date(targetDate.getTime() - SEVEN_DAYS_MS);
  const maxDate = new Date(targetDate.getTime() + SEVEN_DAYS_MS);

  const lines = await prisma.bankTransaction.findMany({
    where: {
      organizationId,
      txnDate: { gte: minDate, lte: maxDate },
      matchStatus: { in: ['unmatched', 'partial'] },
      ...(params.direction === 'in' ? { credit: { gt: 0 } } : { debit: { gt: 0 } }),
    },
    include: { allocations: true },
    orderBy: { txnDate: 'desc' },
    take: 100,
  });

  const scored = lines
    .map((line) => {
      const t = totals(line, line.allocations);
      if (t.state !== 'unmatched' && t.state !== 'partial') return null;
      if (t.writeOff > EPSILON) return null;

      const eligible = amount > EPSILON ? t.remaining + EPSILON >= amount : true;
      const exactRemaining = Math.abs(t.remaining - amount) <= EPSILON;
      const exactLine = Math.abs(t.lineAmount - amount) <= EPSILON;
      const dayDiff = Math.abs(line.txnDate.getTime() - targetDate.getTime()) / (24 * 60 * 60 * 1000);

      let score = 0;
      if (eligible) score += 2000;
      if (exactRemaining) score += 1000;
      else if (exactLine) score += 800;
      score += Math.max(0, Math.round(70 - dayDiff * 10));

      return {
        id: line.id,
        txnDate: line.txnDate,
        description: line.description,
        reference: line.reference,
        debit: line.debit,
        credit: line.credit,
        lineAmount: t.lineAmount,
        allocated: t.allocated,
        remaining: t.remaining,
        state: t.state,
        eligible,
        ineligibleReason: eligible
          ? null
          : `Remaining Rs ${t.remaining.toFixed(2)} is below Rs ${amount.toFixed(2)}`,
        score,
        dayDiff,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  scored.sort((a, b) => b.score - a.score || a.dayDiff - b.dayDiff);
  return scored;
}

export async function getAllLinkedErpKeys(organizationId: string): Promise<Set<string>> {
  const [allocRows, legacyRows] = await Promise.all([
    prisma.bankTransactionAllocation.findMany({
      where: { organizationId },
      select: { erpType: true, erpId: true },
    }),
    prisma.bankTransaction.findMany({
      where: {
        organizationId,
        matchStatus: { in: ['matched', 'partial'] },
        erpType: { not: null },
        erpId: { not: null },
      },
      select: { erpType: true, erpId: true },
    }),
  ]);
  const keys = new Set<string>();
  for (const r of allocRows) keys.add(`${r.erpType}:${r.erpId}`);
  for (const r of legacyRows) {
    if (r.erpType && r.erpId) keys.add(`${r.erpType}:${r.erpId}`);
  }
  return keys;
}

export async function findPaymentsForLine(
  organizationId: string,
  bankTransactionId: string,
  q?: string
) {
  const line = await prisma.bankTransaction.findFirst({
    where: { id: bankTransactionId, organizationId },
    include: { allocations: true },
  });
  if (!line) {
    throw new BankAllocationError('Bank transaction not found', 404);
  }
  const t = totals(line, line.allocations);
  const isCredit = Number(line.credit || 0) > EPSILON;
  if (!isCredit) {
    return { totals: t, candidates: [] };
  }

  const linkedKeys = await getAllLinkedErpKeys(organizationId);
  const minDate = new Date(line.txnDate.getTime() - SEVEN_DAYS_MS);
  const maxDate = new Date(line.txnDate.getTime() + SEVEN_DAYS_MS);
  const cleanQ = (q || '').trim().toLowerCase();

  const [receipts, topups] = await Promise.all([
    prisma.studentFeeReceipt.findMany({
      where: {
        organizationId,
        ...(cleanQ ? {} : { receiptDate: { gte: minDate, lte: maxDate } }),
      },
      select: {
        id: true,
        amount: true,
        receiptDate: true,
        referenceNo: true,
        paymentMode: true,
        enrollment: { select: { studentName: true } },
      },
      orderBy: { receiptDate: 'desc' },
      take: 120,
    }),
    prisma.walletTopUp.findMany({
      where: {
        organizationId,
        status: 'approved',
        ...(cleanQ ? {} : { createdAt: { gte: minDate, lte: maxDate } }),
      },
      select: {
        id: true,
        amount: true,
        createdAt: true,
        referenceNumber: true,
        paymentMethod: true,
        studyCenter: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 120,
    }),
  ]);

  const items: Array<{
    erpType: 'student_receipt' | 'wallet_topup';
    erpId: string;
    typeLabel: string;
    reference: string | null;
    paymentFor: string;
    date: Date;
    amount: number;
    exceedsRemaining: boolean;
    disabledReason: string | null;
    score: number;
  }> = [];

  const pushCandidate = (
    erpType: 'student_receipt' | 'wallet_topup',
    erpId: string,
    typeLabel: string,
    reference: string | null,
    paymentFor: string,
    date: Date,
    rawAmount: number
  ) => {
    if (linkedKeys.has(`${erpType}:${erpId}`)) return;
    const amount = round2(rawAmount);
    if (amount <= EPSILON) return;

    if (cleanQ) {
      const hay = `${typeLabel} ${reference || ''} ${paymentFor} ${amount}`.toLowerCase();
      if (!hay.includes(cleanQ)) return;
    }

    const exceedsRemaining = amount > t.remaining + EPSILON;
    const dayDiff = Math.abs(line.txnDate.getTime() - date.getTime()) / (24 * 60 * 60 * 1000);
    let score = exceedsRemaining ? 0 : 1000;
    if (Math.abs(amount - t.remaining) <= EPSILON) score += 500;
    score += Math.max(0, Math.round(70 - dayDiff * 10));
    const refLow = (reference || '').trim().toLowerCase();
    if (refLow.length >= 4 && `${line.reference || ''} ${line.description || ''}`.toLowerCase().includes(refLow)) {
      score += 150;
    }

    items.push({
      erpType,
      erpId,
      typeLabel,
      reference,
      paymentFor,
      date,
      amount,
      exceedsRemaining,
      disabledReason: exceedsRemaining
        ? `Exceeds remaining Rs ${t.remaining.toFixed(2)}`
        : null,
      score,
    });
  };

  for (const r of receipts) {
    pushCandidate(
      'student_receipt',
      r.id,
      'Student Receipt',
      r.referenceNo || null,
      r.enrollment?.studentName || 'Student',
      r.receiptDate,
      Number(r.amount)
    );
  }
  for (const w of topups) {
    pushCandidate(
      'wallet_topup',
      w.id,
      'Wallet Top-Up',
      w.referenceNumber || null,
      w.studyCenter?.name || 'Study Center',
      w.createdAt,
      Number(w.amount)
    );
  }

  items.sort((a, b) => b.score - a.score || b.date.getTime() - a.date.getTime());
  return { totals: t, candidates: items.slice(0, 50) };
}

export async function findLinkedLineForPayment(
  organizationId: string,
  erpType: string,
  erpId: string
) {
  const alloc = await prisma.bankTransactionAllocation.findFirst({
    where: { organizationId, erpType, erpId },
    include: {
      bankTransaction: {
        include: { allocations: { orderBy: { createdAt: 'asc' } } },
      },
    },
  });

  if (alloc?.bankTransaction) {
    const line = alloc.bankTransaction;
    const t = totals(line, line.allocations);
    return {
      linked: true,
      allocationId: alloc.id,
      bankTransactionId: line.id,
      txnDate: line.txnDate,
      description: line.description,
      reference: line.reference,
      debit: line.debit,
      credit: line.credit,
      allocatedAmount: alloc.amount,
      totals: t,
    };
  }

  const legacyLine = await prisma.bankTransaction.findFirst({
    where: {
      organizationId,
      erpType,
      erpId,
      matchStatus: { in: ['matched', 'partial'] },
    },
    include: { allocations: { orderBy: { createdAt: 'asc' } } },
  });

  if (legacyLine) {
    const t = totals(legacyLine, legacyLine.allocations);
    return {
      linked: true,
      allocationId: 'legacy',
      bankTransactionId: legacyLine.id,
      txnDate: legacyLine.txnDate,
      description: legacyLine.description,
      reference: legacyLine.reference,
      debit: legacyLine.debit,
      credit: legacyLine.credit,
      allocatedAmount: legacyLine.erpAmount ?? t.lineAmount,
      totals: t,
    };
  }

  return { linked: false };
}
