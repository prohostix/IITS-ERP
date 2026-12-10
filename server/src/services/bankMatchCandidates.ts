import prisma from '../lib/prisma.js';

export type ErpReconciliationType =
  | 'wallet_topup'
  | 'student_receipt'
  | 'invoice_payment'
  | 'university_fee'
  | 'expense_reimbursement';

export const MONEY_IN_ERP_TYPES = new Set<ErpReconciliationType>([
  'wallet_topup',
  'student_receipt',
  'invoice_payment',
]);

export const MONEY_OUT_ERP_TYPES = new Set<ErpReconciliationType>([
  'university_fee',
  'expense_reimbursement',
]);

export interface MatchCandidate {
  erpType: ErpReconciliationType;
  erpId: string;
  amount: number;
  date: Date;
  reference: string | null;
  label: string;
  direction: 'in' | 'out';
  score: number;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function formatShortDate(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function typeDisplayLabel(t: ErpReconciliationType): string {
  switch (t) {
    case 'wallet_topup':
      return 'Wallet Top-Up';
    case 'student_receipt':
      return 'Student Receipt';
    case 'invoice_payment':
      return 'Invoice Payment';
    case 'university_fee':
      return 'University Fee';
    case 'expense_reimbursement':
      return 'Expense Reimbursement';
  }
}

function scoreCandidate(
  bankAmount: number,
  bankDate: Date,
  bankRef: string | null | undefined,
  bankDesc: string | null | undefined,
  candAmount: number,
  candDate: Date,
  candRef: string | null
): number {
  let score = 0;
  const diff = Math.abs(bankAmount - candAmount);
  if (diff <= 0.01) {
    score += 1000;
  } else if (diff <= 1) {
    score += 800;
  } else if (bankAmount > 0 && diff / bankAmount <= 0.05) {
    score += 200;
  }

  const dayDiff = Math.abs(bankDate.getTime() - candDate.getTime()) / (24 * 60 * 60 * 1000);
  score += Math.max(0, Math.round(70 - dayDiff * 10));

  const cleanCandRef = (candRef || '').trim().toLowerCase();
  if (cleanCandRef.length >= 4) {
    const haystack = `${bankRef || ''} ${bankDesc || ''}`.toLowerCase();
    if (haystack.includes(cleanCandRef)) {
      score += 150;
    }
  }

  return score;
}

export async function findCandidates(
  organizationId: string,
  txn: { txnDate: Date; debit: number; credit: number; reference?: string | null; description?: string | null },
  excludeErpKeys?: Set<string>,
  searchRef?: string
): Promise<MatchCandidate[]> {
  const isCredit = Number(txn.credit || 0) > 0;
  const bankAmount = isCredit ? Number(txn.credit) : Number(txn.debit);
  const direction: 'in' | 'out' = isCredit ? 'in' : 'out';
  const windowStart = new Date(txn.txnDate.getTime() - SEVEN_DAYS_MS);
  const windowEnd = new Date(txn.txnDate.getTime() + SEVEN_DAYS_MS);
  const q = (searchRef || '').trim().toLowerCase();

  const raw: Omit<MatchCandidate, 'score'>[] = [];

  if (isCredit) {
    const [topUps, receipts, payments] = await Promise.all([
      prisma.walletTopUp.findMany({
        where: q
          ? { organizationId, status: 'approved' }
          : {
              organizationId,
              status: 'approved',
              OR: [
                { verifiedAt: { gte: windowStart, lte: windowEnd } },
                { createdAt: { gte: windowStart, lte: windowEnd } },
              ],
            },
        select: {
          id: true,
          amount: true,
          paymentMethod: true,
          referenceNumber: true,
          verifiedAt: true,
          createdAt: true,
        },
      }),
      prisma.studentFeeReceipt.findMany({
        where: q
          ? { organizationId }
          : {
              organizationId,
              receiptDate: { gte: windowStart, lte: windowEnd },
            },
        select: {
          id: true,
          amount: true,
          paymentMode: true,
          referenceNo: true,
          receiptDate: true,
        },
      }),
      prisma.paymentEntry.findMany({
        where: q
          ? { organizationId }
          : {
              organizationId,
              receivedAt: { gte: windowStart, lte: windowEnd },
            },
        select: {
          id: true,
          amount: true,
          method: true,
          referenceNo: true,
          receivedAt: true,
        },
      }),
    ]);

    for (const r of topUps) {
      const dt = r.verifiedAt ? new Date(r.verifiedAt) : new Date(r.createdAt);
      const ref = r.referenceNumber || null;
      raw.push({
        erpType: 'wallet_topup',
        erpId: r.id,
        amount: Number(r.amount),
        date: dt,
        reference: ref,
        label: `${typeDisplayLabel('wallet_topup')} · ${ref || 'No Ref'} · ${formatShortDate(dt)}`,
        direction,
      });
    }

    for (const r of receipts) {
      const dt = new Date(r.receiptDate);
      const ref = r.referenceNo || null;
      raw.push({
        erpType: 'student_receipt',
        erpId: r.id,
        amount: Number(r.amount),
        date: dt,
        reference: ref,
        label: `${typeDisplayLabel('student_receipt')} · ${ref || 'No Ref'} · ${formatShortDate(dt)}`,
        direction,
      });
    }

    for (const r of payments) {
      const dt = new Date(r.receivedAt);
      const ref = r.referenceNo || null;
      raw.push({
        erpType: 'invoice_payment',
        erpId: r.id,
        amount: Number(r.amount),
        date: dt,
        reference: ref,
        label: `${typeDisplayLabel('invoice_payment')} · ${ref || 'No Ref'} · ${formatShortDate(dt)}`,
        direction,
      });
    }
  } else {
    const [uniFees, expenses] = await Promise.all([
      prisma.universityFeePayment.findMany({
        where: q
          ? { organizationId, status: 'paid', paidAt: { not: null } }
          : {
              organizationId,
              status: 'paid',
              paidAt: { gte: windowStart, lte: windowEnd },
            },
        select: {
          id: true,
          amount: true,
          referenceNo: true,
          paidAt: true,
        },
      }),
      prisma.expenseClaim.findMany({
        where: q
          ? {
              organizationId,
              status: { in: ['reimbursed', 'approved'] as any },
              reimbursedAt: { not: null },
            }
          : {
              organizationId,
              status: { in: ['reimbursed', 'approved'] as any },
              reimbursedAt: { gte: windowStart, lte: windowEnd },
            },
        select: {
          id: true,
          amount: true,
          category: true,
          paymentReference: true,
          reimbursedAt: true,
        },
      }),
    ]);

    for (const r of uniFees) {
      if (!r.paidAt) continue;
      const dt = new Date(r.paidAt);
      const ref = r.referenceNo || null;
      raw.push({
        erpType: 'university_fee',
        erpId: r.id,
        amount: Number(r.amount),
        date: dt,
        reference: ref,
        label: `${typeDisplayLabel('university_fee')} · ${ref || 'No Ref'} · ${formatShortDate(dt)}`,
        direction,
      });
    }

    for (const r of expenses) {
      if (!r.reimbursedAt) continue;
      const dt = new Date(r.reimbursedAt);
      const ref = r.paymentReference || null;
      raw.push({
        erpType: 'expense_reimbursement',
        erpId: r.id,
        amount: Number(r.amount),
        date: dt,
        reference: ref,
        label: `${typeDisplayLabel('expense_reimbursement')} · ${ref || 'No Ref'} · ${formatShortDate(dt)}`,
        direction,
      });
    }
  }

  const scored: MatchCandidate[] = [];
  for (const item of raw) {
    const key = `${item.erpType}:${item.erpId}`;
    if (excludeErpKeys && excludeErpKeys.has(key)) continue;
    if (q) {
      const hay = `${item.reference || ''} ${item.label} ${item.amount}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    scored.push({
      ...item,
      score: scoreCandidate(
        bankAmount,
        txn.txnDate,
        txn.reference,
        txn.description,
        item.amount,
        item.date,
        item.reference
      ),
    });
  }

  scored.sort((a, b) => b.score - a.score || b.date.getTime() - a.date.getTime());
  return scored.slice(0, 10);
}

export async function lookupErpRecordForMatch(
  organizationId: string,
  erpType: ErpReconciliationType,
  erpId: string
): Promise<{ id: string; amount: number; reference: string | null; direction: 'in' | 'out' } | null> {
  switch (erpType) {
    case 'wallet_topup': {
      const r = await prisma.walletTopUp.findFirst({
        where: { id: erpId, organizationId },
        select: { id: true, amount: true, referenceNumber: true },
      });
      return r ? { id: r.id, amount: Number(r.amount), reference: r.referenceNumber || null, direction: 'in' } : null;
    }
    case 'student_receipt': {
      const r = await prisma.studentFeeReceipt.findFirst({
        where: { id: erpId, organizationId },
        select: { id: true, amount: true, referenceNo: true },
      });
      return r ? { id: r.id, amount: Number(r.amount), reference: r.referenceNo || null, direction: 'in' } : null;
    }
    case 'invoice_payment': {
      const r = await prisma.paymentEntry.findFirst({
        where: { id: erpId, organizationId },
        select: { id: true, amount: true, referenceNo: true },
      });
      return r ? { id: r.id, amount: Number(r.amount), reference: r.referenceNo || null, direction: 'in' } : null;
    }
    case 'university_fee': {
      const r = await prisma.universityFeePayment.findFirst({
        where: { id: erpId, organizationId },
        select: { id: true, amount: true, referenceNo: true },
      });
      return r ? { id: r.id, amount: Number(r.amount), reference: r.referenceNo || null, direction: 'out' } : null;
    }
    case 'expense_reimbursement': {
      const r = await prisma.expenseClaim.findFirst({
        where: { id: erpId, organizationId },
        select: { id: true, amount: true, paymentReference: true },
      });
      return r ? { id: r.id, amount: Number(r.amount), reference: r.paymentReference || null, direction: 'out' } : null;
    }
    default:
      return null;
  }
}
