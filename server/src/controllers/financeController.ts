// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { filterBreakdownsForMethod } from '../utils/feeStructureHelper.js';
import { hashPassword, generateUserId } from '../utils/authUtils.js';
import { calculateAndSyncTargets, filterTargets } from '../utils/targetHelper.js';
import { getBranchScope, getBranchScopeByBranchId, getAllBranchesScope, isBranchScopedUser } from '../utils/branchScope.js';
import { checkSubAdminSection, getSubAdminTeamPermission } from '../utils/teamPermissions.js';
import { isIdInBranch } from '../utils/branchScope.js';
import { emitToUser } from '../config/socket.js';

export const OFFICE_EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  refreshments: 'Refreshments',
  stationery: 'Stationery',
  housekeeping: 'Housekeeping',
  courier: 'Courier',
  equipment: 'Equipment',
  maintenance: 'Maintenance',
  other: 'Other',
};

export const OFFICE_EXPENSE_CATEGORIES = Object.keys(OFFICE_EXPENSE_CATEGORY_LABELS);

const OFFICE_EXPENSE_VIEW_ROLES = new Set([
  'front_office_admin',
  'finance_admin',
  'finance_sub_admin',
  'finance',
  'org_admin',
  'superadmin',
  'ceo',
]);
const OFFICE_EXPENSE_SUBMIT_ROLES = new Set([
  'front_office_admin',
  'finance_admin',
  'org_admin',
  'superadmin',
]);
const OFFICE_EXPENSE_DECIDE_ROLES = new Set([
  'finance_admin',
  'finance_sub_admin',
  'finance',
  'org_admin',
  'superadmin',
]);

async function sendExpenseNotification(
  organizationId: string,
  userIds: string[],
  title: string,
  message: string,
  link: string
) {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;
  await Promise.allSettled(
    uniqueIds.map(async (uid) => {
      const notif = await prisma.notification.create({
        data: {
          organizationId,
          userId: uid,
          title,
          message,
          type: 'expense' as any,
          link,
        },
      });
      try {
        emitToUser(uid, 'notification', notif);
      } catch (_err) {
        // socket non-fatal
      }
    })
  );
}

// Invoices
export const getInvoices = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'invoices'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const subAdminPerm = await getSubAdminTeamPermission(req.user);
  const invoices = await prisma.invoice.findMany({
    where: {
      organizationId: req.user.organizationId,
      ...(subAdminPerm?.scope ? { centerId: { in: subAdminPerm.scope.centerIds } } : {}),
    },
    include: { center: { select: { name: true } }, student: { select: { name: true } } },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, count: invoices.length, data: invoices });
});
export const getInvoice = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'invoices'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id } });
  if (!invoice) {
    res.status(404).json({ success: false, message: 'Invoice not found' });
    return;
  }
  const subAdminPerm = await getSubAdminTeamPermission(req.user);
  if (subAdminPerm?.scope && !isIdInBranch(invoice.centerId, subAdminPerm.scope.centerIds)) {
    res.status(403).json({ success: false, message: 'Access denied: invoice is outside your permitted branches' });
    return;
  }
  res.json({ success: true, data: invoice });
});
export const createInvoice = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { centerId, studentId, invoiceNo, amount, tax, total, status, items, dueDate } = req.body;
  
  let finalCenterId = centerId;
  if (!finalCenterId && studentId) {
    const student = await prisma.student.findUnique({ where: { id: studentId } });
    if (student) {
      finalCenterId = student.centerId;
    }
  }

  if (!finalCenterId) {
    res.status(400).json({ success: false, message: 'centerId is required' });
    return;
  }

  const data: any = {
    centerId: finalCenterId,
    studentId,
    invoiceNo,
    amount: amount !== undefined ? parseFloat(amount) : 0,
    tax: tax !== undefined ? parseFloat(tax) : 0,
    total: total !== undefined ? parseFloat(total) : 0,
    status: status || 'draft',
    items: items || [],
    organizationId: req.user.organizationId
  };
  if (dueDate) data.dueDate = new Date(dueDate);

  const invoice = await prisma.invoice.create({ data });
  res.status(201).json({ success: true, data: { ...invoice, _id: invoice.id } });
});
export const updateInvoice = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.invoice.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Invoice not found' });
    return;
  }
  const { centerId, studentId, invoiceNo, amount, tax, total, status, items, dueDate, paidAt } = req.body;
  const data: any = {};
  if (centerId !== undefined) data.centerId = centerId;
  if (studentId !== undefined) data.studentId = studentId;
  if (invoiceNo !== undefined) data.invoiceNo = invoiceNo;
  if (amount !== undefined) data.amount = parseFloat(amount);
  if (tax !== undefined) data.tax = parseFloat(tax);
  if (total !== undefined) data.total = parseFloat(total);
  if (status !== undefined) data.status = status;
  if (items !== undefined) data.items = items;
  if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null;
  if (paidAt !== undefined) data.paidAt = paidAt ? new Date(paidAt) : null;

  const invoice = await prisma.invoice.update({ 
    where: { id: req.params.id }, 
    data,
    include: { student: true }
  });

  // University fee payments are now generated at enrollment time for all cycles.

  res.json({ success: true, data: { ...invoice, _id: invoice.id } });
});
export const deleteInvoice = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.invoice.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Invoice not found' });
    return;
  }
  await prisma.invoice.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});
export const approveInvoice = asyncHandler(async (req: AuthRequest, res: Response) => {
  const invoice = await prisma.invoice.update({ where: { id: req.params.id }, data: { status: 'approved' as any } });
  res.json({ success: true, data: invoice });
});

// Payments
export const getPayments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const payments = await prisma.paymentEntry.findMany({ where: { organizationId: req.user.organizationId } });
  res.json({ success: true, count: payments.length, data: payments });
});
export const getPayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const payment = await prisma.paymentEntry.findUnique({ where: { id: req.params.id } });
  if (!payment) {
    res.status(404).json({ success: false, message: 'Payment not found' });
    return;
  }
  res.json({ success: true, data: payment });
});
export const createPayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { invoiceId, amount, notes } = req.body;
  const method = req.body.method || req.body.paymentMethod;
  const referenceNo = req.body.referenceNo || req.body.transactionId;
  const rawReceivedAt = req.body.receivedAt || req.body.paymentDate;

  if (!method) {
    res.status(400).json({ success: false, message: 'Payment method is required' });
    return;
  }

  const payment = await prisma.paymentEntry.create({
    data: {
      invoiceId,
      amount: amount !== undefined ? parseFloat(amount) : 0,
      method,
      referenceNo,
      receivedAt: rawReceivedAt ? new Date(rawReceivedAt) : undefined,
      notes,
      organizationId: req.user.organizationId,
      receivedBy: req.user.id
    }
  });
  res.status(201).json({ success: true, data: payment });
});
export const updatePayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.paymentEntry.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Payment not found' });
    return;
  }
  const { invoiceId, amount, method, referenceNo, receivedAt, notes } = req.body;
  const data: any = {};
  if (invoiceId !== undefined) data.invoiceId = invoiceId;
  if (amount !== undefined) data.amount = parseFloat(amount);
  if (method !== undefined) data.method = method;
  if (referenceNo !== undefined) data.referenceNo = referenceNo;
  if (receivedAt !== undefined) data.receivedAt = new Date(receivedAt);
  if (notes !== undefined) data.notes = notes;

  const payment = await prisma.paymentEntry.update({ where: { id: req.params.id }, data });
  res.json({ success: true, data: payment });
});
export const deletePayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.paymentEntry.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Payment not found' });
    return;
  }
  await prisma.paymentEntry.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Expenses & TA/DA Claims (Employee -> HR Verification -> Finance Approval & Disbursement)
const EXPENSE_INCLUDE = {
  user: {
    select: {
      id: true,
      userId: true,
      name: true,
      email: true,
      role: true,
      designation: true,
      department: { select: { id: true, name: true, type: true } },
    },
  },
  hrApprover: { select: { id: true, name: true, email: true } },
  approver: { select: { id: true, name: true, email: true } },
};

function mapExpenseRecord(exp: any) {
  return {
    ...exp,
    employee: exp.user || null,
    employeeId: exp.user || exp.employeeId,
  };
}

export const getExpenses = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { mine, status, claimType } = req.query as Record<string, string>;
  const privilegedRoles = [
    'finance_admin', 'finance_sub_admin', 'finance',
    'hr_admin', 'hr_sub_admin',
    'ceo', 'org_admin', 'superadmin',
  ];
  const userDeptType = (req.user as any)?.department?.type?.toLowerCase?.() || '';
  const isPrivileged = privilegedRoles.includes(req.user.role) || ['finance', 'hr'].includes(userDeptType);

  const where: any = { organizationId: req.user.organizationId };
  if (mine === 'true' || !isPrivileged) {
    where.employeeId = req.user.id;
  } else {
    const subAdminPerm = await getSubAdminTeamPermission(req.user);
    if (subAdminPerm) {
      const sec = req.user.role === 'hr_sub_admin' ? 'tada' : 'expenses';
      if (!(await checkSubAdminSection(req.user, sec))) {
        res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
        return;
      }
      if (subAdminPerm.scope) {
        where.employeeId = { in: subAdminPerm.scope.staffIds };
      }
    }
  }
  if (status && status !== 'all') {
    where.status = status;
  }
  // Keep office expense claims out of TA/DA claim lists
  if (claimType && claimType !== 'all' && claimType !== 'office') {
    where.claimType = claimType;
  } else {
    where.claimType = { not: 'office' };
  }

  const expenses = await prisma.expenseClaim.findMany({
    where,
    include: EXPENSE_INCLUDE,
    orderBy: { submittedAt: 'desc' },
  });
  const mapped = expenses.map(mapExpenseRecord);
  res.json({ success: true, count: mapped.length, data: mapped });
});

export const getHRTadaClaims = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'hr_sub_admin' && !(await checkSubAdminSection(req.user, 'tada'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const { status, claimType } = req.query as Record<string, string>;
  const where: any = { organizationId: req.user.organizationId };
  const subAdminPerm = await getSubAdminTeamPermission(req.user);
  if (subAdminPerm?.scope) {
    where.employeeId = { in: subAdminPerm.scope.staffIds };
  }
  if (status && status !== 'all') {
    where.status = status;
  }
  // Office claims never enter the HR TA/DA queue
  if (claimType && claimType !== 'all' && claimType !== 'office') {
    where.claimType = claimType;
  } else {
    where.claimType = { not: 'office' };
  }

  const claims = await prisma.expenseClaim.findMany({
    where,
    include: EXPENSE_INCLUDE,
    orderBy: { submittedAt: 'desc' },
  });
  const mapped = claims.map(mapExpenseRecord);
  res.json({ success: true, count: mapped.length, data: mapped });
});

export const getExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const expense = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    include: EXPENSE_INCLUDE,
  });
  if (!expense) {
    res.status(404).json({ success: false, message: 'Expense claim not found' });
    return;
  }
  res.json({ success: true, data: mapExpenseRecord(expense) });
});

export const createExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const {
    amount,
    category,
    claimType,
    taAmount,
    daAmount,
    otherAmount,
    travelDate,
    endDate,
    fromLocation,
    toLocation,
    travelMode,
    distanceKm,
    description,
    receipts,
  } = req.body;

  const parsedTa = taAmount !== undefined && taAmount !== '' ? Math.max(0, parseFloat(taAmount) || 0) : 0;
  const parsedDa = daAmount !== undefined && daAmount !== '' ? Math.max(0, parseFloat(daAmount) || 0) : 0;
  const parsedOther = otherAmount !== undefined && otherAmount !== '' ? Math.max(0, parseFloat(otherAmount) || 0) : 0;
  const breakdownSum = parsedTa + parsedDa + parsedOther;
  const parsedAmount = breakdownSum > 0
    ? breakdownSum
    : (amount !== undefined && amount !== '' ? Math.max(0, parseFloat(amount) || 0) : 0);

  if (!parsedAmount || parsedAmount <= 0) {
    res.status(400).json({ success: false, message: 'Claim amount must be greater than 0' });
    return;
  }

  const normalizedReceipts = Array.isArray(receipts)
    ? receipts.filter(Boolean).map(String)
    : typeof receipts === 'string' && receipts.trim()
    ? [receipts.trim()]
    : [];

  const expense = await prisma.expenseClaim.create({
    data: {
      organizationId: req.user.organizationId,
      employeeId: req.user.id,
      claimType: claimType || 'tada',
      category: category || 'travel',
      amount: parsedAmount,
      taAmount: parsedTa,
      daAmount: parsedDa,
      otherAmount: parsedOther,
      travelDate: travelDate ? new Date(travelDate) : null,
      endDate: endDate ? new Date(endDate) : null,
      fromLocation: fromLocation ? String(fromLocation).trim() : null,
      toLocation: toLocation ? String(toLocation).trim() : null,
      travelMode: travelMode ? String(travelMode).trim() : null,
      distanceKm: distanceKm !== undefined && distanceKm !== '' && !isNaN(parseFloat(distanceKm)) ? parseFloat(distanceKm) : null,
      description: description ? String(description).trim() : 'TA/DA Claim',
      receipts: normalizedReceipts,
      status: 'pending' as any,
    },
    include: EXPENSE_INCLUDE,
  });

  // Notify HR team for verification
  const hrUsers = await prisma.user.findMany({
    where: {
      organizationId: req.user.organizationId,
      status: 'active',
      OR: [
        { role: { in: ['hr_admin', 'hr_sub_admin'] } },
        { department: { type: 'hr' } },
      ],
    },
    select: { id: true },
  });
  await sendExpenseNotification(
    req.user.organizationId,
    hrUsers.map(u => u.id).filter(id => id !== req.user.id),
    'New TA/DA Claim Awaiting HR Verification',
    `${req.user.name} submitted a ${(claimType || 'TA/DA').toUpperCase()} claim of ₹${parsedAmount.toLocaleString('en-IN')} for HR verification.`,
    '/tada-approvals'
  );

  res.status(201).json({ success: true, data: mapExpenseRecord(expense) });
});

export const updateExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
  });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Expense claim not found' });
    return;
  }

  const isOwner = exists.employeeId === req.user.id;
  const isAdmin = ['finance_admin', 'finance_sub_admin', 'finance', 'hr_admin', 'hr_sub_admin', 'org_admin', 'superadmin'].includes(req.user.role);
  if (!isOwner && !isAdmin) {
    res.status(403).json({ success: false, message: 'Not authorized to edit this claim' });
    return;
  }
  if (isOwner && !['pending', 'hr_rejected'].includes(exists.status)) {
    res.status(400).json({ success: false, message: 'Cannot edit a claim after HR verification' });
    return;
  }

  const {
    amount,
    category,
    claimType,
    taAmount,
    daAmount,
    otherAmount,
    travelDate,
    endDate,
    fromLocation,
    toLocation,
    travelMode,
    distanceKm,
    description,
    receipts,
    remarks,
  } = req.body;

  const data: any = {};
  if (claimType !== undefined) data.claimType = claimType;
  if (category !== undefined) data.category = category;
  if (description !== undefined) data.description = String(description).trim();
  if (receipts !== undefined) data.receipts = Array.isArray(receipts) ? receipts.filter(Boolean).map(String) : [];
  if (travelDate !== undefined) data.travelDate = travelDate ? new Date(travelDate) : null;
  if (endDate !== undefined) data.endDate = endDate ? new Date(endDate) : null;
  if (fromLocation !== undefined) data.fromLocation = fromLocation ? String(fromLocation).trim() : null;
  if (toLocation !== undefined) data.toLocation = toLocation ? String(toLocation).trim() : null;
  if (travelMode !== undefined) data.travelMode = travelMode ? String(travelMode).trim() : null;
  if (distanceKm !== undefined) {
    data.distanceKm = distanceKm !== '' && distanceKm !== null && !isNaN(parseFloat(distanceKm)) ? parseFloat(distanceKm) : null;
  }

  const nextTa = taAmount !== undefined ? (parseFloat(taAmount) || 0) : (exists.taAmount || 0);
  const nextDa = daAmount !== undefined ? (parseFloat(daAmount) || 0) : (exists.daAmount || 0);
  const nextOther = otherAmount !== undefined ? (parseFloat(otherAmount) || 0) : (exists.otherAmount || 0);
  if (taAmount !== undefined) data.taAmount = nextTa;
  if (daAmount !== undefined) data.daAmount = nextDa;
  if (otherAmount !== undefined) data.otherAmount = nextOther;

  if (taAmount !== undefined || daAmount !== undefined || otherAmount !== undefined) {
    const sum = nextTa + nextDa + nextOther;
    if (sum > 0) data.amount = sum;
    else if (amount !== undefined) data.amount = parseFloat(amount) || 0;
  } else if (amount !== undefined) {
    data.amount = parseFloat(amount) || 0;
  }

  if (isAdmin && remarks !== undefined) {
    data.remarks = remarks;
  }

  // If employee edits an hr_rejected claim, resubmit to HR
  if (isOwner && exists.status === 'hr_rejected') {
    data.status = 'pending';
    data.hrRemarks = null;
  }

  const expense = await prisma.expenseClaim.update({
    where: { id: req.params.id },
    data,
    include: EXPENSE_INCLUDE,
  });
  res.json({ success: true, data: mapExpenseRecord(expense) });
});

export const deleteExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
  });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Expense claim not found' });
    return;
  }
  const isOwner = exists.employeeId === req.user.id;
  const isFinanceOrAdmin = ['finance_admin', 'finance_sub_admin', 'finance', 'hr_admin', 'org_admin', 'superadmin'].includes(req.user.role);
  if (!isOwner && !isFinanceOrAdmin) {
    res.status(403).json({ success: false, message: 'Not authorized to delete this claim' });
    return;
  }
  if (isOwner && !isFinanceOrAdmin && !['pending', 'hr_rejected'].includes(exists.status)) {
    res.status(400).json({ success: false, message: 'Cannot withdraw a claim after HR verification' });
    return;
  }

  await prisma.expenseClaim.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Step 1: HR Verification & Approval (Mandatory before Finance processing)
export const hrVerifyExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    include: { user: { select: { id: true, name: true } } },
  });
  if (!exists) {
    res.status(404).json({ success: false, message: 'TA/DA claim not found' });
    return;
  }
  if (exists.claimType === 'office') {
    res.status(403).json({
      success: false,
      message: 'HR cannot verify or approve office expense claims; office purchases go directly to Finance',
    });
    return;
  }
  if (['approved', 'reimbursed'].includes(exists.status)) {
    res.status(400).json({ success: false, message: 'This claim has already been processed by Finance' });
    return;
  }

  const { action, remarks } = req.body;
  const isReject = action === 'reject' || action === 'rejected';
  const nextStatus = isReject ? 'hr_rejected' : 'hr_approved';

  const updated = await prisma.expenseClaim.update({
    where: { id: req.params.id },
    data: {
      status: nextStatus as any,
      hrApprovedBy: req.user.id,
      hrApprovedAt: new Date(),
      hrRemarks: remarks ? String(remarks).trim() : (isReject ? 'Rejected during HR verification' : 'Verified by HR'),
    },
    include: EXPENSE_INCLUDE,
  });

  // Notify employee
  await sendExpenseNotification(
    req.user.organizationId,
    [exists.employeeId],
    isReject ? 'TA/DA Claim Rejected by HR' : 'TA/DA Claim Verified by HR',
    isReject
      ? `Your TA/DA claim of ₹${Number(exists.amount).toLocaleString('en-IN')} was rejected by HR (${req.user.name}).${remarks ? ` Remarks: ${remarks}` : ''}`
      : `Your TA/DA claim of ₹${Number(exists.amount).toLocaleString('en-IN')} has been verified by HR (${req.user.name}) and forwarded to Finance.`,
    '/my_tada'
  );

  // If approved by HR, notify Finance team for processing
  if (!isReject) {
    const financeUsers = await prisma.user.findMany({
      where: {
        organizationId: req.user.organizationId,
        status: 'active',
        OR: [
          { role: { in: ['finance_admin', 'finance_sub_admin', 'finance'] } },
          { department: { type: 'finance' } },
        ],
      },
      select: { id: true },
    });
    await sendExpenseNotification(
      req.user.organizationId,
      financeUsers.map(u => u.id),
      'HR-Verified TA/DA Claim Ready for Finance',
      `HR (${req.user.name}) verified ${exists.user?.name || 'an employee'}'s TA/DA claim of ₹${Number(exists.amount).toLocaleString('en-IN')}. Ready for Finance approval/disbursement.`,
      '/tada_management'
    );
  }

  res.json({ success: true, data: mapExpenseRecord(updated) });
});

// Step 2: Finance Approval / Rejection (Strictly requires HR Verification first!)
export const approveExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    include: { user: { select: { id: true, name: true } } },
  });
  if (!exists) {
    res.status(404).json({ success: false, message: 'TA/DA claim not found' });
    return;
  }

  if (exists.status === 'pending' || exists.status === 'hr_rejected') {
    res.status(400).json({
      success: false,
      message: 'TA/DA claims must be verified and approved by HR before Finance can process them.',
    });
    return;
  }
  if (exists.status === 'reimbursed') {
    res.status(400).json({ success: false, message: 'This claim has already been reimbursed' });
    return;
  }

  const { action, remarks } = req.body;
  const isReject = action === 'reject' || action === 'rejected';
  const nextStatus = isReject ? 'rejected' : 'approved';

  const expense = await prisma.expenseClaim.update({
    where: { id: req.params.id },
    data: {
      status: nextStatus as any,
      approvedBy: req.user.id,
      approvedAt: new Date(),
      remarks: remarks !== undefined ? String(remarks).trim() : exists.remarks,
    },
    include: EXPENSE_INCLUDE,
  });

  await sendExpenseNotification(
    req.user.organizationId,
    [exists.employeeId],
    isReject ? 'TA/DA Claim Rejected by Finance' : 'TA/DA Claim Approved by Finance',
    isReject
      ? `Your TA/DA claim of ₹${Number(exists.amount).toLocaleString('en-IN')} was rejected by Finance (${req.user.name}).${remarks ? ` Remarks: ${remarks}` : ''}`
      : `Your TA/DA claim of ₹${Number(exists.amount).toLocaleString('en-IN')} has been approved by Finance (${req.user.name}) for disbursement.`,
    '/my_tada'
  );

  res.json({ success: true, data: mapExpenseRecord(expense) });
});

// Step 3: Finance Reimbursement / Payout Recording (Requires HR Verification or Finance Approval)
export const reimburseExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
  });
  if (!exists) {
    res.status(404).json({ success: false, message: 'TA/DA claim not found' });
    return;
  }

  if (!['hr_approved', 'approved'].includes(exists.status)) {
    res.status(400).json({
      success: false,
      message: 'Only HR-verified or Finance-approved TA/DA claims can be disbursed.',
    });
    return;
  }

  const { paymentMethod, paymentReference, remarks } = req.body;
  const now = new Date();

  const updated = await prisma.expenseClaim.update({
    where: { id: req.params.id },
    data: {
      status: 'reimbursed' as any,
      approvedBy: exists.approvedBy || req.user.id,
      approvedAt: exists.approvedAt || now,
      reimbursedAt: now,
      paymentMethod: paymentMethod ? String(paymentMethod).trim() : 'Bank Transfer',
      paymentReference: paymentReference ? String(paymentReference).trim() : null,
      remarks: remarks !== undefined ? String(remarks).trim() : exists.remarks,
    },
    include: EXPENSE_INCLUDE,
  });

  await sendExpenseNotification(
    req.user.organizationId,
    [exists.employeeId],
    'TA/DA Claim Reimbursed',
    `Your TA/DA claim of ₹${Number(exists.amount).toLocaleString('en-IN')} has been reimbursed via ${updated.paymentMethod || 'Bank Transfer'}${updated.paymentReference ? ` (Ref: ${updated.paymentReference})` : ''}.`,
    '/my_tada'
  );

  res.json({ success: true, data: mapExpenseRecord(updated) });
});

// Targets
const FINANCE_TARGET_INCLUDE = {
  employee: { select: { id: true, name: true, email: true, role: true } },
  department: { select: { id: true, name: true } },
  center: { select: { id: true, name: true, code: true } },
  university: { select: { id: true, name: true, code: true } },
  session: { select: { id: true, name: true } },
};

export const getTargets = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { status, sessionId, year, month, userId, universityId } = req.query as any;

  const targets = await prisma.target.findMany({
    where: { organizationId: req.user.organizationId },
    include: FINANCE_TARGET_INCLUDE,
    orderBy: { createdAt: 'desc' }
  });
  const syncedTargets = await calculateAndSyncTargets(targets, req.user.organizationId);
  const filtered = filterTargets(syncedTargets, { status, sessionId, year, month, userId, universityId });
  const mapped = filtered.map(t => ({
    ...t,
    employeeId: t.employee || t.employeeId,
    departmentId: t.department || t.departmentId,
  }));
  res.json({ success: true, count: mapped.length, data: mapped });
});
export const getTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const target = await prisma.target.findUnique({
    where: { id: req.params.id },
    include: FINANCE_TARGET_INCLUDE
  });
  if (!target) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }
  const [synced] = await calculateAndSyncTargets([target], req.user.organizationId);
  const mapped = {
    ...synced,
    employeeId: synced.employee || synced.employeeId,
    departmentId: synced.department || synced.departmentId,
  };
  res.json({ success: true, data: mapped });
});
export const createTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { employeeId, departmentId, centerId, type, period, target, achieved, incentive, deadline, universityId, sessionId } = req.body;
  const cleanEmpId = (employeeId && employeeId !== 'none' && employeeId !== 'null') ? employeeId : null;
  const cleanDeptId = (departmentId && departmentId !== 'none' && departmentId !== 'null') ? departmentId : null;
  const cleanCenterId = (centerId && centerId !== 'none' && centerId !== 'null') ? centerId : null;
  const cleanUniId = (universityId && universityId !== 'none' && universityId !== 'null' && universityId !== 'all') ? universityId : null;
  const cleanSessionId = (sessionId && sessionId !== 'none' && sessionId !== 'null' && sessionId !== 'all') ? sessionId : null;
  const cleanTarget = parseFloat(target) || 0;
  const cleanAchieved = (achieved !== undefined && achieved !== '' && !isNaN(parseFloat(achieved))) ? parseFloat(achieved) : 0;
  const cleanIncentive = (incentive !== undefined && incentive !== '' && !isNaN(parseFloat(incentive))) ? parseFloat(incentive) : null;

  const newTarget = await prisma.target.create({
    data: {
      organizationId: req.user.organizationId,
      employeeId: cleanEmpId,
      departmentId: cleanDeptId,
      centerId: cleanCenterId,
      universityId: cleanUniId,
      sessionId: cleanSessionId,
      type,
      period: period || 'monthly',
      target: cleanTarget,
      achieved: cleanAchieved,
      incentive: cleanIncentive,
      deadline: deadline ? new Date(deadline) : null,
      status: cleanAchieved >= cleanTarget && cleanTarget > 0 ? 'completed' : 'active'
    },
    include: FINANCE_TARGET_INCLUDE
  });
  const [synced] = await calculateAndSyncTargets([newTarget], req.user.organizationId);
  const mapped = {
    ...synced,
    employeeId: synced.employee || synced.employeeId,
    departmentId: synced.department || synced.departmentId,
  };
  res.status(201).json({ success: true, data: mapped });
});
export const updateTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.target.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId }
  });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }
  const { employeeId, departmentId, centerId, type, period, target, achieved, incentive, deadline, status, universityId, sessionId } = req.body;
  const data: any = {};
  if (employeeId !== undefined) {
    data.employeeId = (employeeId && employeeId !== 'none' && employeeId !== 'null') ? employeeId : null;
  }
  if (departmentId !== undefined) {
    data.departmentId = (departmentId && departmentId !== 'none' && departmentId !== 'null') ? departmentId : null;
  }
  if (centerId !== undefined) {
    data.centerId = (centerId && centerId !== 'none' && centerId !== 'null') ? centerId : null;
  }
  if (universityId !== undefined) {
    data.universityId = (universityId && universityId !== 'none' && universityId !== 'null' && universityId !== 'all') ? universityId : null;
  }
  if (sessionId !== undefined) {
    data.sessionId = (sessionId && sessionId !== 'none' && sessionId !== 'null' && sessionId !== 'all') ? sessionId : null;
  }
  if (type !== undefined) data.type = type;
  if (period !== undefined) data.period = period;
  if (target !== undefined) {
    const t = parseFloat(target);
    if (!isNaN(t)) data.target = t;
  }
  if (achieved !== undefined) {
    const a = parseFloat(achieved);
    if (!isNaN(a)) data.achieved = a;
  }
  if (incentive !== undefined) data.incentive = incentive !== '' && incentive !== null ? parseFloat(incentive) : null;
  if (deadline !== undefined) data.deadline = deadline ? new Date(deadline) : null;
  if (status !== undefined) {
    data.status = status;
  } else if (data.target !== undefined || data.achieved !== undefined) {
    const finalTarget = data.target !== undefined ? data.target : exists.target;
    const finalAchieved = data.achieved !== undefined ? data.achieved : exists.achieved;
    data.status = finalAchieved >= finalTarget && finalTarget > 0 ? 'completed' : 'active';
  }

  const updated = await prisma.target.update({
    where: { id: req.params.id },
    data,
    include: FINANCE_TARGET_INCLUDE
  });
  const [synced] = await calculateAndSyncTargets([updated], req.user.organizationId);
  const mapped = {
    ...synced,
    employeeId: synced.employee || synced.employeeId,
    departmentId: synced.department || synced.departmentId,
  };
  res.json({ success: true, data: mapped });
});
export const deleteTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.target.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }
  await prisma.target.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Fee Structures
export const getFeeStructures = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where = { organizationId: req.user.organizationId };
  const { page, limit, skip, take } = parsePagination(req.query as Record<string, unknown>);
  const [fees, total] = await Promise.all([
    prisma.feeStructure.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: 'desc' },
      include: { program: true }
    }),
    prisma.feeStructure.count({ where }),
  ]);
  const mapped = fees.map(f => ({
    ...f,
    programId: f.program || f.programId
  }));
  const pagination = buildPaginationMeta(total, page, limit);
  res.json({ success: true, count: mapped.length, ...pagination, pagination, data: mapped });
});
export const getFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const fee = await prisma.feeStructure.findUnique({
    where: { id: req.params.id },
    include: { program: true }
  });
  if (!fee) {
    res.status(404).json({ success: false, message: 'Fee structure not found' });
    return;
  }
  const mapped = {
    ...fee,
    programId: fee.program || fee.programId
  };
  res.json({ success: true, data: mapped });
});
export const createFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { programId, registrationFee, tuitionFee, examFee, otherCharges, gstPercentage } = req.body;
  
  const existing = await prisma.feeStructure.findUnique({ where: { programId } });
  if (existing) {
    res.status(400).json({ success: false, message: 'Fee structure already exists for this program. Please edit the existing one.' });
    return;
  }

  const fee = await prisma.feeStructure.create({
    data: {
      programId,
      registrationFee: registrationFee !== undefined ? parseFloat(registrationFee) : 0,
      tuitionFee: tuitionFee !== undefined ? parseFloat(tuitionFee) : 0,
      examFee: examFee !== undefined ? parseFloat(examFee) : 0,
      otherCharges: otherCharges || {},
      gstPercentage: gstPercentage !== undefined ? parseFloat(gstPercentage) : 18,
      organizationId: req.user.organizationId
    }
  });
  res.status(201).json({ success: true, data: fee });
});
export const updateFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.feeStructure.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Fee structure not found' });
    return;
  }
  const { registrationFee, tuitionFee, examFee, otherCharges, gstPercentage } = req.body;
  const data: any = {};
  if (registrationFee !== undefined) data.registrationFee = parseFloat(registrationFee);
  if (tuitionFee !== undefined) data.tuitionFee = parseFloat(tuitionFee);
  if (examFee !== undefined) data.examFee = parseFloat(examFee);
  if (otherCharges !== undefined) data.otherCharges = otherCharges;
  if (gstPercentage !== undefined) data.gstPercentage = parseFloat(gstPercentage);

  const fee = await prisma.feeStructure.update({ where: { id: req.params.id }, data });
  res.json({ success: true, data: fee });
});
export const deleteFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.feeStructure.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Fee structure not found' });
    return;
  }
  await prisma.feeStructure.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Auth Fees
export const getAuthFees = asyncHandler(async (req: AuthRequest, res: Response) => {
  const authFees = await prisma.universityAuthFee.findMany({
    where: { organizationId: req.user.organizationId },
    include: { university: true }
  });
  const formattedFees = authFees.map(fee => {
    const details = (fee.feeDetails as any) || {};
    return {
      id: fee.id,
      universityId: fee.university,
      amount: details.amount || 0,
      currency: details.currency || 'INR',
      updatedAt: fee.updatedAt
    };
  });
  res.json({ success: true, data: formattedFees });
});
export const createAuthFee = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityId, amount, currency } = req.body;
  if (!universityId) {
    res.status(400).json({ success: false, message: 'University ID is required' });
    return;
  }
  const existing = await prisma.universityAuthFee.findUnique({
    where: {
      organizationId_universityId: {
        organizationId: req.user.organizationId,
        universityId
      }
    }
  });
  if (existing) {
    res.status(400).json({ success: false, message: 'Auth fee already configured for this university' });
    return;
  }
  const authFee = await prisma.universityAuthFee.create({
    data: {
      organizationId: req.user.organizationId,
      universityId,
      feeDetails: { amount: parseFloat(amount), currency: currency || 'INR' },
      configuredBy: req.user.id
    },
    include: { university: true }
  });
  const details = authFee.feeDetails as any;
  res.status(201).json({
    success: true,
    data: {
      id: authFee.id,
      universityId: authFee.university,
      amount: details.amount || 0,
      currency: details.currency || 'INR',
      updatedAt: authFee.updatedAt
    }
  });
});
export const updateAuthFee = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { amount, currency } = req.body;
  const exists = await prisma.universityAuthFee.findUnique({ where: { id: req.params.id } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Auth fee configuration not found' });
    return;
  }
  const authFee = await prisma.universityAuthFee.update({
    where: { id: req.params.id },
    data: {
      feeDetails: { amount: parseFloat(amount), currency: currency || 'INR' }
    },
    include: { university: true }
  });
  const details = authFee.feeDetails as any;
  res.json({
    success: true,
    data: {
      id: authFee.id,
      universityId: authFee.university,
      amount: details.amount || 0,
      currency: details.currency || 'INR',
      updatedAt: authFee.updatedAt
    }
  });
});

// Centers
export const getPendingPaymentCenters = asyncHandler(async (req: AuthRequest, res: Response) => {
  const centers = await prisma.studyCenter.findMany({
    where: {
      organizationId: req.user.organizationId,
      status: { in: ['pending_payment', 'ops_verified'] } as any
    },
    include: {
      referrer: { select: { id: true, name: true, email: true } },
      verifier: { select: { id: true, name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const authFees = await prisma.universityAuthFee.findMany({
    where: { organizationId: req.user.organizationId }
  });

  const universities = await prisma.university.findMany({
    where: { organizationId: req.user.organizationId },
    select: { id: true, name: true, code: true }
  });

  const enriched = centers.map(c => {
    const uniIds = Array.isArray(c.universityIds) ? c.universityIds : [];
    const centerAuthFees = uniIds.map(uid => {
      const uni = universities.find(u => u.id === uid);
      const fee = authFees.find(f => (f as any).universityId === uid || (f as any).university === uid);
      const feeDetails = fee?.feeDetails as any;
      const amount = typeof feeDetails?.amount === 'number'
        ? feeDetails.amount
        : (fee ? Number((fee as any).amount || 0) : null);
      return {
        universityId: uid,
        universityName: uni?.name || uid,
        amount
      };
    });
    return {
      ...c,
      authFees: centerAuthFees
    };
  });

  res.json({ success: true, data: enriched });
});

export const financeVerifyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { action, remarks } = req.body || {};
  const isApproved = action !== 'reject';
  const newStatus = isApproved ? 'active' : 'rejected';

  const center = await prisma.$transaction(async (tx) => {
    const sc = await tx.studyCenter.update({
      where: { id: req.params.id },
      data: {
        status: newStatus as any,
        financeApprovedBy: req.user.id,
        financeApprovedAt: new Date(),
        paymentRemarks: remarks || null
      }
    });

    if (isApproved) {
      const existingWallet = await tx.studyCenterWallet.findUnique({
        where: { studyCenterId: sc.id }
      });
      if (!existingWallet) {
        await tx.studyCenterWallet.create({
          data: {
            studyCenterId: sc.id,
            organizationId: sc.organizationId || req.user.organizationId,
            balance: 0
          }
        });
      }
    }

    return sc;
  });

  res.json({ success: true, data: center });
});

export const createStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { name, code, email, contact, referredById, ...rest } = req.body;
  
  if (!email) {
    res.status(400).json({ success: false, message: 'Email is required' });
    return;
  }

  // Validate / generate code
  let centerCode = (code || '').trim().toUpperCase();
  if (!centerCode) {
    let attempts = 0;
    while (attempts < 10) {
      const candidate = `SC${Math.floor(1000 + Math.random() * 9000)}`;
      const exists = await prisma.studyCenter.findFirst({
        where: { organizationId: req.user.organizationId, code: candidate }
      });
      if (!exists) {
        centerCode = candidate;
        break;
      }
      attempts++;
    }
  } else {
    const existing = await prisma.studyCenter.findFirst({
      where: { organizationId: req.user.organizationId, code: centerCode }
    });
    if (existing) {
      res.status(400).json({ success: false, message: `Center code "${centerCode}" already exists. Please choose a unique code.` });
      return;
    }
  }

  const existingEmail = await prisma.user.findUnique({ where: { email } });
  if (existingEmail) {
    res.status(400).json({ success: false, message: 'A user account with this email already exists' });
    return;
  }

  const rawPassword = `Center@${Math.floor(1000 + Math.random() * 9000)}`;
  const hashedPassword = await hashPassword(rawPassword);
  const userId = await generateUserId();

  const result = await prisma.$transaction(async (tx) => {
    const center = await tx.studyCenter.create({
      data: {
        ...rest,
        name: name || 'Study Center',
        code: centerCode,
        email,
        contact: contact || 'Not Provided',
        organizationId: req.user.organizationId,
        status: 'active' as any,
        financeApprovedBy: req.user.id,
        financeApprovedAt: new Date(),
        referredBy: referredById === '__none__' || !referredById ? null : referredById,
        credentials: { userId, password: rawPassword }
      }
    });

    await tx.studyCenterWallet.upsert({
      where: { studyCenterId: center.id },
      create: {
        studyCenterId: center.id,
        organizationId: req.user.organizationId,
        balance: 0
      },
      update: {}
    });

    const user = await tx.user.create({
      data: {
        userId,
        organizationId: req.user.organizationId,
        studyCenterId: center.id,
        email: email || `admin.${centerCode}@example.com`,
        password: hashedPassword,
        name: `${name || 'Center'} Admin`,
        role: 'center_admin' as any,
        phone: contact || 'Not Provided',
        status: 'active' as any
      }
    });

    return { center, user, credentials: { userId, password: rawPassword } };
  });

  res.status(201).json({ success: true, data: result });
});

// Reports
export const getIncomeExpenditureReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const fromDate = req.query.from ? new Date(req.query.from as string) : new Date(new Date().getFullYear() + '-04-01');
  const toDate = req.query.to ? new Date(req.query.to as string) : new Date();

  // Set time limits to include whole days
  fromDate.setHours(0, 0, 0, 0);
  toDate.setHours(23, 59, 59, 999);

  // Generate list of months in date range
  const months: string[] = [];
  let current = new Date(fromDate);
  while (current <= toDate) {
    const yyyy = current.getFullYear();
    const mm = String(current.getMonth() + 1).padStart(2, '0');
    const key = `${yyyy}-${mm}`;
    if (!months.includes(key)) {
      months.push(key);
    }
    current.setMonth(current.getMonth() + 1);
  }

  // Initialize monthly structure
  const monthlyData = new Map<string, {
    month: string;
    income: { invoices: number; enrollments: number; payments: number; total: number };
    expenditure: { expenses: number; salaries: number; total: number };
    net: number;
  }>();

  for (const m of months) {
    monthlyData.set(m, {
      month: m,
      income: { invoices: 0, enrollments: 0, payments: 0, total: 0 },
      expenditure: { expenses: 0, salaries: 0, total: 0 },
      net: 0
    });
  }

  // 1. Fetch Invoices
  const invoices = await prisma.invoice.findMany({
    where: {
      organizationId: req.user.organizationId,
      createdAt: { gte: fromDate, lte: toDate },
      status: { not: 'draft' }
    }
  });
  for (const inv of invoices) {
    const date = new Date(inv.createdAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const bucket = monthlyData.get(key);
    if (bucket) {
      bucket.income.invoices += inv.total;
      bucket.income.total += inv.total;
    }
  }

  // 2. Fetch Enrollment Payments
  const enrollmentPayments = await prisma.enrollmentPayment.findMany({
    where: {
      studyCenter: { organizationId: req.user.organizationId },
      createdAt: { gte: fromDate, lte: toDate }
    }
  });
  for (const ep of enrollmentPayments) {
    const date = new Date(ep.createdAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const bucket = monthlyData.get(key);
    if (bucket) {
      bucket.income.enrollments += ep.amount;
      bucket.income.total += ep.amount;
    }
  }

  // 3. Fetch Payment Entries
  const paymentEntries = await prisma.paymentEntry.findMany({
    where: {
      organizationId: req.user.organizationId,
      receivedAt: { gte: fromDate, lte: toDate }
    }
  });
  for (const pe of paymentEntries) {
    const date = new Date(pe.receivedAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const bucket = monthlyData.get(key);
    if (bucket) {
      bucket.income.payments += pe.amount;
      bucket.income.total += pe.amount;
    }
  }

  // 4. Fetch Expense Claims
  const expenses = await prisma.expenseClaim.findMany({
    where: {
      organizationId: req.user.organizationId,
      status: { in: ['approved', 'reimbursed'] },
      createdAt: { gte: fromDate, lte: toDate }
    }
  });
  for (const exp of expenses) {
    const date = new Date(exp.createdAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const bucket = monthlyData.get(key);
    if (bucket) {
      bucket.expenditure.expenses += exp.amount;
      bucket.expenditure.total += exp.amount;
    }
  }

  // 5. Fetch Salaries
  const payrolls = await prisma.payroll.findMany({
    where: {
      organizationId: req.user.organizationId,
      status: { in: ['paid', 'confirmed', 'transferred_to_finance'] },
      OR: [
        { paymentDate: { gte: fromDate, lte: toDate } },
        { createdAt: { gte: fromDate, lte: toDate } }
      ]
    }
  });
  for (const pay of payrolls) {
    const date = pay.paymentDate ? new Date(pay.paymentDate) : new Date(pay.createdAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const bucket = monthlyData.get(key);
    if (bucket) {
      bucket.expenditure.salaries += pay.netSalary;
      bucket.expenditure.total += pay.netSalary;
    }
  }

  // Calculate net for each month
  for (const bucket of monthlyData.values()) {
    bucket.net = bucket.income.total - bucket.expenditure.total;
  }

  // Calculate totals and breakdowns
  const monthly = Array.from(monthlyData.values());
  let totalIncome = 0;
  let totalExpenditure = 0;
  let invoiceTotal = 0;
  let enrollmentTotal = 0;
  let paymentTotal = 0;
  let salaryTotal = 0;
  let expenseTotal = 0;

  for (const m of monthly) {
    invoiceTotal += m.income.invoices;
    enrollmentTotal += m.income.enrollments;
    paymentTotal += m.income.payments;
    salaryTotal += m.expenditure.salaries;
    expenseTotal += m.expenditure.expenses;
    totalIncome += m.income.total;
    totalExpenditure += m.expenditure.total;
  }

  const categoryMap = new Map<string, number>();
  const categoryCountMap = new Map<string, number>();
  for (const exp of expenses) {
    const rawCat = String(exp.category || 'Other');
    const label = OFFICE_EXPENSE_CATEGORY_LABELS[rawCat] || rawCat;
    categoryMap.set(label, (categoryMap.get(label) || 0) + exp.amount);
    categoryCountMap.set(label, (categoryCountMap.get(label) || 0) + 1);
  }
  const byCategory = Array.from(categoryMap.entries()).map(([id, amount]) => ({
    id,
    amount,
    count: categoryCountMap.get(id) || 0
  }));

  const netProfit = totalIncome - totalExpenditure;
  const profitMargin = totalIncome > 0 ? Math.round((netProfit / totalIncome) * 100) : 0;

  res.json({
    success: true,
    data: {
      period: { from: fromDate.toISOString().slice(0, 10), to: toDate.toISOString().slice(0, 10) },
      monthly,
      totals: {
        income: totalIncome,
        expenditure: totalExpenditure,
        netProfit,
        profitMargin
      },
      incomeBreakdown: {
        invoices: invoiceTotal,
        enrollments: enrollmentTotal,
        payments: paymentTotal
      },
      expenditureBreakdown: {
        salaries: salaryTotal,
        expenses: expenseTotal,
        byCategory
      }
    }
  });
});

// ============================================================================
// OFFICE EXPENSE CLAIMS (Receipts + Direct Finance Approval, No HR Queue)
// ============================================================================

function mapOfficeExpenseRecord(exp: any) {
  const receipts = Array.isArray(exp.receipts) ? exp.receipts : [];
  const rawCategory = String(exp.category || 'other');
  return {
    id: exp.id,
    organizationId: exp.organizationId,
    claimType: exp.claimType,
    vendor: exp.vendor || '',
    billDate: exp.billDate,
    billNumber: exp.billNumber || null,
    amount: exp.amount,
    category: rawCategory,
    categoryLabel: OFFICE_EXPENSE_CATEGORY_LABELS[rawCategory] || rawCategory,
    description: exp.description,
    receipts,
    status: exp.status,
    submittedAt: exp.submittedAt,
    createdAt: exp.createdAt,
    updatedAt: exp.updatedAt,
    buyerId: exp.employeeId,
    buyerName: exp.user?.name || 'Staff',
    buyerEmail: exp.user?.email || '',
    buyerRole: exp.user?.role || '',
    decidedById: exp.approvedBy || null,
    decidedByName: exp.approver?.name || null,
    decidedAt: exp.approvedAt || null,
    remarks: exp.remarks || null,
    paymentMethod: exp.paymentMethod || null,
    paymentReference: exp.paymentReference || null,
    reimbursedAt: exp.reimbursedAt || null,
  };
}

function validateOfficeExpensePayload(body: any): { error?: string; parsed?: any } {
  const vendor = String(body?.vendor || '').trim();
  if (!vendor) return { error: 'Vendor name is required' };

  const category = String(body?.category || '').trim().toLowerCase();
  if (!OFFICE_EXPENSE_CATEGORIES.includes(category)) {
    return { error: `Category must be one of: ${OFFICE_EXPENSE_CATEGORIES.join(', ')}` };
  }

  const rawBillDate = body?.billDate;
  if (!rawBillDate) return { error: 'Bill date is required' };
  const billDate =
    typeof rawBillDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawBillDate.trim())
      ? new Date(`${rawBillDate.trim()}T00:00:00`)
      : new Date(rawBillDate);
  if (Number.isNaN(billDate.getTime())) return { error: 'Invalid bill date' };

  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  if (billDate > endOfToday) {
    return { error: 'Bill date cannot be in the future' };
  }

  const amount = Number(body?.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Amount must be greater than 0' };
  }

  const description = String(body?.description || '').trim();
  if (!description) return { error: 'Description of what was bought is required' };

  const receipts = Array.isArray(body?.receipts)
    ? body.receipts.map((r: any) => String(r || '').trim()).filter(Boolean)
    : [];
  if (receipts.length < 1 || receipts.length > 5) {
    return { error: 'At least 1 receipt and no more than 5 receipts are required' };
  }

  const billNumber = body?.billNumber ? String(body.billNumber).trim() : null;
  return {
    parsed: {
      vendor,
      category,
      billDate,
      billNumber,
      amount,
      description,
      receipts,
    },
  };
}

async function notifyFinanceTeamForOfficeExpense(
  organizationId: string,
  excludeUserId: string,
  title: string,
  message: string
) {
  try {
    const financeUsers = await prisma.user.findMany({
      where: {
        organizationId,
        status: 'active',
        role: { in: ['finance_admin', 'finance_sub_admin', 'finance'] },
      },
      select: { id: true },
    });
    const recipientIds = financeUsers.map((u) => u.id).filter((id) => id !== excludeUserId);
    await sendExpenseNotification(organizationId, recipientIds, title, message, '/office-expenses');
  } catch (e) {
    console.warn('Failed to notify finance roles for office expense:', e);
  }
}

export const getOfficeExpenses = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const role = String(req.user?.role || '');
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }
  if (!OFFICE_EXPENSE_VIEW_ROLES.has(role)) {
    res.status(403).json({ success: false, message: 'Access denied' });
    return;
  }
  if (role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'expenses'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }

  const { status, category, from, to } = req.query as Record<string, string>;
  const where: any = {
    organizationId: orgId,
    claimType: 'office',
  };
  if (role === 'front_office_admin') {
    where.employeeId = req.user.id;
  }
  if (status && status !== 'all') {
    where.status = status;
  }
  if (category && category !== 'all') {
    where.category = category;
  }
  if (from || to) {
    const dateRange: any = {};
    if (from) {
      const f = new Date(from);
      f.setHours(0, 0, 0, 0);
      dateRange.gte = f;
    }
    if (to) {
      const t = new Date(to);
      t.setHours(23, 59, 59, 999);
      dateRange.lte = t;
    }
    where.OR = [{ billDate: dateRange }, { billDate: null, submittedAt: dateRange }];
  }

  const rows = await prisma.expenseClaim.findMany({
    where,
    include: EXPENSE_INCLUDE,
    orderBy: [{ submittedAt: 'desc' }],
  });

  const data = rows.map(mapOfficeExpenseRecord);
  res.json({ success: true, count: data.length, data });
});

export const getOfficeExpensesSummary = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const role = String(req.user?.role || '');
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }
  if (!OFFICE_EXPENSE_VIEW_ROLES.has(role)) {
    res.status(403).json({ success: false, message: 'Access denied' });
    return;
  }
  if (role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'expenses'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }

  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthStr = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month.trim())
    ? req.query.month.trim()
    : defaultMonth;

  const [yr, mo] = monthStr.split('-').map(Number);
  const monthStart = new Date(yr, mo - 1, 1, 0, 0, 0, 0);
  const monthEnd = new Date(yr, mo, 0, 23, 59, 59, 999);

  const where: any = {
    organizationId: orgId,
    claimType: 'office',
  };
  if (role === 'front_office_admin') {
    where.employeeId = req.user.id;
  }

  const claims = await prisma.expenseClaim.findMany({
    where,
    select: {
      id: true,
      amount: true,
      category: true,
      status: true,
      billDate: true,
      submittedAt: true,
      approvedAt: true,
      reimbursedAt: true,
    },
  });

  const inMonth = (d?: Date | string | null) => {
    if (!d) return false;
    const dt = new Date(d);
    return dt >= monthStart && dt <= monthEnd;
  };

  let waitingCount = 0;
  let waitingAmount = 0;
  let approvedUnpaidCount = 0;
  let approvedUnpaidAmount = 0;
  let approvedThisMonthCount = 0;
  let approvedThisMonthAmount = 0;
  let paidThisMonthCount = 0;
  let paidThisMonthAmount = 0;

  const catTotals = new Map<string, { amount: number; count: number }>();

  for (const c of claims) {
    const amt = Number(c.amount) || 0;
    const effectiveDate = c.billDate || c.submittedAt;

    if (c.status === 'pending') {
      waitingCount += 1;
      waitingAmount += amt;
    } else if (c.status === 'approved') {
      approvedUnpaidCount += 1;
      approvedUnpaidAmount += amt;
    }

    if (['approved', 'reimbursed'].includes(c.status) && inMonth(effectiveDate)) {
      approvedThisMonthCount += 1;
      approvedThisMonthAmount += amt;
      const cat = String(c.category || 'other');
      const cur = catTotals.get(cat) || { amount: 0, count: 0 };
      cur.amount += amt;
      cur.count += 1;
      catTotals.set(cat, cur);
    }

    if (c.status === 'reimbursed' && inMonth(c.reimbursedAt || effectiveDate)) {
      paidThisMonthCount += 1;
      paidThisMonthAmount += amt;
    }
  }

  const byCategory = Array.from(catTotals.entries())
    .map(([category, v]) => ({
      category,
      label: OFFICE_EXPENSE_CATEGORY_LABELS[category] || category,
      count: v.count,
      amount: v.amount,
    }))
    .sort((a, b) => b.amount - a.amount);

  res.json({
    success: true,
    data: {
      month: monthStr,
      waitingApproval: { count: waitingCount, amount: waitingAmount },
      approvedNotPaid: { count: approvedUnpaidCount, amount: approvedUnpaidAmount },
      approvedThisMonth: { count: approvedThisMonthCount, amount: approvedThisMonthAmount },
      paidThisMonth: { count: paidThisMonthCount, amount: paidThisMonthAmount },
      byCategory,
    },
  });
});

export const createOfficeExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const role = String(req.user?.role || '');
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }
  if (!OFFICE_EXPENSE_SUBMIT_ROLES.has(role)) {
    res.status(403).json({
      success: false,
      message: 'Only Front Office Admin, Finance Admin, Org Admin, or Superadmin can submit office expenses',
    });
    return;
  }

  const { error, parsed } = validateOfficeExpensePayload(req.body);
  if (error || !parsed) {
    res.status(400).json({ success: false, message: error || 'Invalid office expense payload' });
    return;
  }

  // Buyer is always the signed-in user; claimType='office', status='pending', decision/payment cleared
  const created = await prisma.expenseClaim.create({
    data: {
      organizationId: orgId,
      employeeId: req.user.id,
      claimType: 'office',
      vendor: parsed.vendor,
      billDate: parsed.billDate,
      billNumber: parsed.billNumber,
      amount: parsed.amount,
      category: parsed.category,
      description: parsed.description,
      receipts: parsed.receipts,
      status: 'pending',
      hrApprovedBy: null,
      hrApprovedAt: null,
      hrRemarks: null,
      approvedBy: null,
      approvedAt: null,
      remarks: null,
      paymentMethod: null,
      paymentReference: null,
      reimbursedAt: null,
    },
    include: EXPENSE_INCLUDE,
  });

  await notifyFinanceTeamForOfficeExpense(
    orgId,
    req.user.id,
    'New Office Expense Submitted',
    `${req.user.name || 'Staff'} submitted an office purchase of ₹${parsed.amount.toLocaleString('en-IN')} (${OFFICE_EXPENSE_CATEGORY_LABELS[parsed.category]} — ${parsed.vendor}) for Finance approval.`
  );

  res.status(201).json({
    success: true,
    data: mapOfficeExpenseRecord(created),
    message: 'Office expense submitted to Finance for approval',
  });
});

export const updateOfficeExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const role = String(req.user?.role || '');
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }

  const existing = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: orgId, claimType: 'office' },
    include: EXPENSE_INCLUDE,
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Office expense claim not found' });
    return;
  }

  const isBuyer = existing.employeeId === req.user.id;
  const isFinanceRole = OFFICE_EXPENSE_DECIDE_ROLES.has(role);

  if (isFinanceRole && role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'expenses'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }

  // Buyer editing their own pending or rejected claim (fix and resend)
  if (isBuyer && ['pending', 'rejected'].includes(existing.status)) {
    const mergedBody = {
      vendor: req.body.vendor ?? existing.vendor,
      category: req.body.category ?? existing.category,
      billDate: req.body.billDate ?? existing.billDate,
      billNumber: req.body.billNumber !== undefined ? req.body.billNumber : existing.billNumber,
      amount: req.body.amount ?? existing.amount,
      description: req.body.description ?? existing.description,
      receipts: req.body.receipts ?? existing.receipts,
    };
    const { error, parsed } = validateOfficeExpensePayload(mergedBody);
    if (error || !parsed) {
      res.status(400).json({ success: false, message: error || 'Invalid office expense payload' });
      return;
    }

    const wasRejected = existing.status === 'rejected';
    const updated = await prisma.expenseClaim.update({
      where: { id: existing.id },
      data: {
        vendor: parsed.vendor,
        category: parsed.category,
        billDate: parsed.billDate,
        billNumber: parsed.billNumber,
        amount: parsed.amount,
        description: parsed.description,
        receipts: parsed.receipts,
        status: 'pending',
        approvedBy: null,
        approvedAt: null,
        remarks: null,
      },
      include: EXPENSE_INCLUDE,
    });

    if (wasRejected) {
      await notifyFinanceTeamForOfficeExpense(
        orgId,
        req.user.id,
        'Office Expense Resent for Approval',
        `${req.user.name || 'Staff'} updated and resent the office purchase of ₹${parsed.amount.toLocaleString('en-IN')} (${parsed.vendor}) for Finance approval.`
      );
    }

    res.json({
      success: true,
      data: mapOfficeExpenseRecord(updated),
      message: wasRejected ? 'Office expense updated and resent to Finance' : 'Office expense updated',
    });
    return;
  }

  // Finance roles may edit remarks only
  if (isFinanceRole) {
    const remarks = req.body.remarks !== undefined ? String(req.body.remarks || '').trim() || null : existing.remarks;
    const updated = await prisma.expenseClaim.update({
      where: { id: existing.id },
      data: { remarks },
      include: EXPENSE_INCLUDE,
    });
    res.json({
      success: true,
      data: mapOfficeExpenseRecord(updated),
      message: 'Remarks updated',
    });
    return;
  }

  if (isBuyer) {
    res.status(400).json({
      success: false,
      message: `Cannot edit an office expense with status "${existing.status}"`,
    });
    return;
  }

  res.status(403).json({ success: false, message: 'Not authorized to edit this office expense' });
});

export const decideOfficeExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const role = String(req.user?.role || '');
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }
  if (!OFFICE_EXPENSE_DECIDE_ROLES.has(role)) {
    res.status(403).json({
      success: false,
      message: 'Only Finance roles, Org Admin, or Superadmin can approve or reject office expenses',
    });
    return;
  }
  if (role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'expenses'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }

  const existing = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: orgId, claimType: 'office' },
    include: EXPENSE_INCLUDE,
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Office expense claim not found' });
    return;
  }
  if (existing.status !== 'pending') {
    res.status(400).json({
      success: false,
      message: `Only pending office expenses can be decided (current status: ${existing.status})`,
    });
    return;
  }

  const action = String(req.body?.action || '').trim().toLowerCase();
  const isApprove = action === 'approve' || action === 'approved';
  const isReject = action === 'reject' || action === 'rejected';
  if (!isApprove && !isReject) {
    res.status(400).json({ success: false, message: 'Action must be "approve" or "reject"' });
    return;
  }

  const reason = String(req.body?.reason ?? req.body?.remarks ?? '').trim();
  if (isReject && reason.length < 5) {
    res.status(400).json({
      success: false,
      message: 'Please provide a rejection reason of at least 5 characters',
    });
    return;
  }

  const updated = await prisma.expenseClaim.update({
    where: { id: existing.id },
    data: {
      status: isApprove ? 'approved' : 'rejected',
      approvedBy: req.user.id,
      approvedAt: new Date(),
      remarks: reason || null,
    },
    include: EXPENSE_INCLUDE,
  });

  await sendExpenseNotification(
    orgId,
    [existing.employeeId],
    isApprove ? 'Office Expense Approved' : 'Office Expense Sent Back',
    isApprove
      ? `Your office expense of ₹${Number(existing.amount).toLocaleString('en-IN')} (${existing.vendor || existing.category}) was approved by Finance.`
      : `Your office expense of ₹${Number(existing.amount).toLocaleString('en-IN')} (${existing.vendor || existing.category}) was declined by Finance. Reason: ${reason}`,
    '/office-expenses'
  );

  res.json({
    success: true,
    data: mapOfficeExpenseRecord(updated),
    message: isApprove ? 'Office expense approved' : 'Office expense declined',
  });
});

export const payOfficeExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const role = String(req.user?.role || '');
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }
  if (!OFFICE_EXPENSE_DECIDE_ROLES.has(role)) {
    res.status(403).json({
      success: false,
      message: 'Only Finance roles, Org Admin, or Superadmin can mark office expenses paid',
    });
    return;
  }
  if (role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'expenses'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }

  const existing = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: orgId, claimType: 'office' },
    include: EXPENSE_INCLUDE,
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Office expense claim not found' });
    return;
  }
  if (existing.status !== 'approved') {
    res.status(400).json({
      success: false,
      message: `Only approved office expenses can be marked paid (current status: ${existing.status})`,
    });
    return;
  }

  const paymentMethod = String(req.body?.paymentMethod || '').trim();
  if (!paymentMethod) {
    res.status(400).json({ success: false, message: 'Payment method is required' });
    return;
  }
  const paymentReference = req.body?.paymentReference ? String(req.body.paymentReference).trim() : null;
  const remarks = req.body?.remarks ? String(req.body.remarks).trim() : existing.remarks;

  const updated = await prisma.expenseClaim.update({
    where: { id: existing.id },
    data: {
      status: 'reimbursed',
      paymentMethod,
      paymentReference,
      remarks,
      reimbursedAt: new Date(),
    },
    include: EXPENSE_INCLUDE,
  });

  await sendExpenseNotification(
    orgId,
    [existing.employeeId],
    'Office Expense Paid',
    `Your office expense of ₹${Number(existing.amount).toLocaleString('en-IN')} (${existing.vendor || existing.category}) has been paid via ${paymentMethod}${paymentReference ? ` (Ref: ${paymentReference})` : ''}.`,
    '/office-expenses'
  );

  res.json({
    success: true,
    data: mapOfficeExpenseRecord(updated),
    message: 'Office expense marked as paid',
  });
});

// Sales Users
export const getFinanceSalesUsers = asyncHandler(async (req: AuthRequest, res: Response) => {
  const users = await prisma.user.findMany({
    where: {
      organizationId: req.user.organizationId,
      status: { notIn: ['deleted', 'resigned', 'terminated'] as any },
      role: {
        notIn: [
          'student',
          'center_admin',
          'superadmin',
          'org_admin',
          'ceo',
          'ops_admin',
          'ops_sub_admin',
          'finance_admin',
          'finance_sub_admin',
          'finance',
          'hr_admin',
          'hr_sub_admin',
          'hr_executive',
          'accountant'
        ] as any
      },
      OR: [
        { role: { in: ['sales_admin', 'sales_sub_admin', 'bde', 'bda', 'counselor', 'sales_manager', 'sales', 'team_leader', 'branch_manager', 'telecaller'] as any } },
        { department: { type: 'sales' } },
        { department: { name: { contains: 'Sales', mode: 'insensitive' } } },
        { department: { name: { contains: 'Business', mode: 'insensitive' } } },
        { subDepartment: { parentDept: { type: 'sales' } } },
        { designationRef: { department: { type: 'sales' } } },
        { designationRef: { subDepartment: { parentDept: { type: 'sales' } } } },
        { designation: { contains: 'BDE', mode: 'insensitive' } },
        { designation: { contains: 'BDA', mode: 'insensitive' } },
        { designation: { contains: 'BDM', mode: 'insensitive' } },
        { designation: { contains: 'Sales', mode: 'insensitive' } },
        { designation: { contains: 'Counselor', mode: 'insensitive' } },
        { designation: { contains: 'Telecaller', mode: 'insensitive' } },
        { designation: { contains: 'Team Leader', mode: 'insensitive' } },
        { designation: { contains: 'Branch Manager', mode: 'insensitive' } }
      ]
    },
    include: {
      department: { select: { id: true, name: true, type: true } },
      designationRef: { select: { id: true, title: true } }
    },
    orderBy: { name: 'asc' }
  });

  const mapped = users.map(u => ({
    ...u,
    designation: u.designation || u.designationRef?.title || null
  }));

  res.json({ success: true, count: mapped.length, data: mapped });
});

// University Fee Payments

export const getUniversityFeePayments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { status, universityId, centerId, programId, search } = req.query;
  const whereClause: any = { organizationId: req.user.organizationId };
  if (status && status !== 'all') {
    whereClause.status = status;
  }
  
  if (universityId || centerId || programId || search) {
    whereClause.student = { ...whereClause.student };
    
    if (universityId) {
      whereClause.student.program = { universityId: universityId as string };
    }
    if (centerId) {
      whereClause.student.centerId = centerId as string;
    }
    if (programId) {
      whereClause.student.programId = programId as string;
    }
    if (search) {
      const s = search as string;
      whereClause.student = {
        ...whereClause.student,
        OR: [
          { name: { contains: s, mode: 'insensitive' } },
          { enrollmentNo: { contains: s, mode: 'insensitive' } },
          { uniEnrollmentNumber: { contains: s, mode: 'insensitive' } }
        ]
      };
    }
  }

  const payments = await prisma.universityFeePayment.findMany({
    where: whereClause,
    include: {
      student: {
        include: {
          program: true,
          center: true
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, count: payments.length, data: payments });
});


export const payUniversityFee = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { referenceNo, paidAt } = req.body;
  const screenshot = req.file ? `/uploads/${req.file.filename}` : undefined;

  const payment = await prisma.universityFeePayment.findUnique({
    where: { id: req.params.id }
  });

  if (!payment || payment.organizationId !== req.user.organizationId) {
    res.status(404).json({ success: false, message: 'University fee payment entry not found' });
    return;
  }

  const updated = await prisma.universityFeePayment.update({
    where: { id: req.params.id },
    data: {
      status: 'paid',
      referenceNo: referenceNo || null,
      paidAt: paidAt ? new Date(paidAt) : new Date(),
      screenshot: screenshot || payment.screenshot
    }
  });

  await unlockNextSemesterForPayment(payment).catch(() => {});

  res.json({ success: true, data: updated });
});

// Helper to unlock next semester fee upon payment
async function unlockNextSemesterForPayment(payment: any) {
  const semLabel = payment.semesterOrYear || '';
  const semMatch = semLabel.match(/^(Semester|Year)\s+(\d+)$/);
  if (semMatch && payment.enrollmentId) {
    const prefix = semMatch[1]; // "Semester" or "Year"
    const currentNum = parseInt(semMatch[2], 10);
    const nextNum = currentNum + 1;
    const nextLabel = `${prefix} ${nextNum}`;

    // Check if next semester already exists
    const nextExists = await prisma.universityFeePayment.findFirst({
      where: { enrollmentId: payment.enrollmentId, semesterOrYear: nextLabel }
    });

    if (nextExists) {
      if (nextExists.status === 'locked') {
        await prisma.universityFeePayment.update({
          where: { id: nextExists.id },
          data: { status: 'pending' }
        });
      }
    } else if (payment.enrollmentId) {
      const enrollment = await prisma.enrollment.findUnique({
        where: { id: payment.enrollmentId }
      });
      if (enrollment) {
        const { resolveProgramFeeStructure } = await import('../utils/feeStructureHelper.js');
        const feeStructure = await resolveProgramFeeStructure(
          payment.organizationId,
          enrollment.programId,
          enrollment.sessionId,
          enrollment.specialisation || null
        ).catch(() => null);

        if (feeStructure) {
          let breakdownsArray: any[] = [];
          if (typeof feeStructure.feeBreakdown === 'string') {
            try { breakdownsArray = JSON.parse(feeStructure.feeBreakdown); } catch (e) { breakdownsArray = []; }
          } else if (Array.isArray(feeStructure.feeBreakdown)) {
            breakdownsArray = feeStructure.feeBreakdown as any[];
          }

          breakdownsArray = filterBreakdownsForMethod(breakdownsArray, (enrollment as any).paymentMethod, feeStructure.billingCycle).blocks;

          // nextNum is 1-indexed; breakdown array is 0-indexed
          const nextBreakdown = breakdownsArray[nextNum - 1];
          if (nextBreakdown) {
            await prisma.universityFeePayment.create({
              data: {
                organizationId: payment.organizationId,
                studentId: payment.studentId,
                enrollmentId: payment.enrollmentId,
                semesterOrYear: nextLabel,
                amount: Number(nextBreakdown.universityFee || 0),
                status: 'pending'
              }
            });
          }
        }
      }
    }
  }
}

// Bulk/Batch Pay Multiple Students in a Single Transaction
export const batchPayUniversityFees = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { paymentIds, referenceNo, paidAt } = req.body;
  let ids: string[] = [];

  if (Array.isArray(paymentIds)) {
    ids = paymentIds;
  } else if (typeof paymentIds === 'string') {
    try {
      ids = JSON.parse(paymentIds);
    } catch {
      ids = paymentIds.split(',').map((s: string) => s.trim()).filter(Boolean);
    }
  }

  if (!ids || ids.length === 0) {
    res.status(400).json({ success: false, message: 'Please select at least one university fee payment to record' });
    return;
  }

  const screenshot = req.file ? `/uploads/${req.file.filename}` : undefined;
  const paymentDate = paidAt ? new Date(paidAt) : new Date();
  const batchId = `UBATCH-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

  const payments = await prisma.universityFeePayment.findMany({
    where: {
      id: { in: ids },
      organizationId: req.user.organizationId
    },
    include: {
      student: {
        include: {
          program: {
            include: { university: true }
          },
          center: true
        }
      }
    }
  });

  if (payments.length === 0) {
    res.status(404).json({ success: false, message: 'No valid fee payment records found' });
    return;
  }

  // Update all selected payments in bulk
  await prisma.universityFeePayment.updateMany({
    where: {
      id: { in: payments.map(p => p.id) },
      organizationId: req.user.organizationId
    },
    data: {
      status: 'paid',
      batchId,
      referenceNo: referenceNo || batchId,
      paidAt: paymentDate,
      screenshot: screenshot || null
    }
  });

  // Unlock next semester for each student
  for (const p of payments) {
    await unlockNextSemesterForPayment(p).catch(() => {});
  }

  res.json({
    success: true,
    message: `Successfully recorded single university payment for ${payments.length} student records`,
    data: {
      batchId,
      referenceNo: referenceNo || batchId,
      paidCount: payments.length,
      totalAmount: payments.reduce((sum, p) => sum + (p.amount || 0), 0),
      paidAt: paymentDate,
      screenshot
    }
  });
});

// Get University Fee Transaction Batches / History
export const getUniversityFeeBatches = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const { search, universityId } = req.query;

  const whereClause: any = {
    organizationId: orgId,
    status: 'paid',
    OR: [
      { batchId: { not: null } },
      { referenceNo: { not: null } }
    ]
  };

  if (universityId && universityId !== 'all') {
    whereClause.student = {
      program: { universityId: universityId as string }
    };
  }

  const payments = await prisma.universityFeePayment.findMany({
    where: whereClause,
    include: {
      student: {
        include: {
          program: {
            include: { university: true }
          },
          center: true
        }
      }
    },
    orderBy: { paidAt: 'desc' }
  });

  // Group by batchId (or referenceNo if batchId is missing)
  const batchMap: Record<string, {
    key: string;
    batchId?: string | null;
    referenceNo?: string | null;
    paidAt?: Date | null;
    screenshot?: string | null;
    universityNames: Set<string>;
    totalAmount: number;
    studentCount: number;
    payments: any[];
  }> = {};

  for (const p of payments) {
    const groupKey = p.batchId || p.referenceNo || p.id;
    if (!batchMap[groupKey]) {
      batchMap[groupKey] = {
        key: groupKey,
        batchId: p.batchId,
        referenceNo: p.referenceNo,
        paidAt: p.paidAt,
        screenshot: p.screenshot,
        universityNames: new Set<string>(),
        totalAmount: 0,
        studentCount: 0,
        payments: []
      };
    }
    const b = batchMap[groupKey];
    b.totalAmount += p.amount || 0;
    b.studentCount += 1;
    if (p.student?.program?.university?.name) {
      b.universityNames.add(p.student.program.university.name);
    }
    b.payments.push({
      id: p.id,
      studentName: p.student?.name || 'N/A',
      enrollmentNo: p.student?.enrollmentNo || 'N/A',
      uniEnrollmentNumber: p.student?.uniEnrollmentNumber || 'N/A',
      programName: p.student?.program?.name || 'N/A',
      centerName: p.student?.center?.name || 'N/A',
      semesterOrYear: p.semesterOrYear,
      amount: p.amount
    });
  }

  let batches = Object.values(batchMap).map(b => ({
    key: b.key,
    batchId: b.batchId,
    referenceNo: b.referenceNo,
    paidAt: b.paidAt,
    screenshot: b.screenshot,
    universityName: Array.from(b.universityNames).join(', ') || 'N/A',
    totalAmount: b.totalAmount,
    studentCount: b.studentCount,
    payments: b.payments
  }));

  if (search) {
    const s = String(search).toLowerCase();
    batches = batches.filter(b => 
      (b.referenceNo && b.referenceNo.toLowerCase().includes(s)) ||
      (b.batchId && b.batchId.toLowerCase().includes(s)) ||
      (b.universityName && b.universityName.toLowerCase().includes(s)) ||
      b.payments.some((p: any) => 
        p.studentName.toLowerCase().includes(s) || 
        p.enrollmentNo.toLowerCase().includes(s) ||
        p.uniEnrollmentNumber.toLowerCase().includes(s)
      )
    );
  }

  res.json({ success: true, count: batches.length, data: batches });
});

// Get Individual Transaction Details & All Students Paid in It
export const getUniversityFeeTransactionDetails = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { identifier } = req.params;
  const orgId = req.user.organizationId;

  const payments = await prisma.universityFeePayment.findMany({
    where: {
      organizationId: orgId,
      OR: [
        { batchId: identifier },
        { referenceNo: identifier },
        { id: identifier }
      ]
    },
    include: {
      student: {
        include: {
          program: {
            include: { university: true }
          },
          center: true
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  if (payments.length === 0) {
    res.status(404).json({ success: false, message: 'Transaction payment details not found' });
    return;
  }

  const first = payments[0];
  const totalAmount = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const universities = Array.from(new Set(payments.map(p => p.student?.program?.university?.name).filter(Boolean)));

  res.json({
    success: true,
    data: {
      batchId: first.batchId,
      referenceNo: first.referenceNo,
      paidAt: first.paidAt,
      screenshot: first.screenshot,
      totalAmount,
      studentCount: payments.length,
      universityName: universities.join(', ') || 'General',
      students: payments.map(p => ({
        id: p.id,
        studentId: p.studentId,
        studentName: p.student?.name || 'N/A',
        enrollmentNo: p.student?.enrollmentNo || 'N/A',
        uniEnrollmentNumber: p.student?.uniEnrollmentNumber || 'N/A',
        studentEmail: p.student?.email,
        studentPhone: p.student?.phone,
        programName: p.student?.program?.name || 'N/A',
        universityName: p.student?.program?.university?.name || 'N/A',
        centerName: p.student?.center?.name || 'N/A',
        semesterOrYear: p.semesterOrYear,
        amount: p.amount,
        status: p.status,
        paidAt: p.paidAt,
        referenceNo: p.referenceNo,
        screenshot: p.screenshot
      }))
    }
  });
});


// ─── Total Data Report ─────────────────────────────────────────────────────────

export const getTotalReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityId, programId, sessionId, search, dateFrom, dateTo } = req.query as Record<string, string>;

  // Fetch fee structures first so we can build university→programId mapping
  const feeStructures = await prisma.programFeeStructure.findMany({
    where: { organizationId: req.user.organizationId },
    include: {
      program: { select: { id: true, name: true } },
      university: { select: { id: true, name: true, coordinatorName: true } },
      admissionSession: { select: { id: true, name: true } },
    },
  });

  let programIdsForUniversity: string[] | undefined;
  if (universityId && universityId !== '__all__') {
    const uids = String(universityId).split(',').map(u => u.trim()).filter(Boolean);
    const progs = await prisma.program.findMany({
      where: { universityId: uids.length === 1 ? uids[0] : { in: uids } },
      select: { id: true }
    });
    programIdsForUniversity = progs.map(p => p.id);
    if (programIdsForUniversity.length === 0) {
      res.json({ success: true, count: 0, data: [] });
      return;
    }
  }

  let programIdFilter: any = undefined;
  if (programId && programId !== '__all__' && programIdsForUniversity) {
    const pids = String(programId).split(',').map(p => p.trim()).filter(Boolean);
    const intersected = pids.filter(p => programIdsForUniversity!.includes(p));
    if (intersected.length === 0) {
      res.json({ success: true, count: 0, data: [] });
      return;
    }
    programIdFilter = { programId: intersected.length === 1 ? intersected[0] : { in: intersected } };
  } else if (programId && programId !== '__all__') {
    const pids = String(programId).split(',').map(p => p.trim()).filter(Boolean);
    programIdFilter = { programId: pids.length === 1 ? pids[0] : { in: pids } };
  } else if (programIdsForUniversity) {
    programIdFilter = { programId: { in: programIdsForUniversity } };
  }

  const sessionCondition = (() => {
    if (!sessionId || sessionId === '__all__') return {};
    const sids = String(sessionId).split(',').map(s => s.trim()).filter(Boolean);
    return { sessionId: sids.length === 1 ? sids[0] : { in: sids } };
  })();

  const enrollments = await prisma.enrollment.findMany({
    where: {
      organizationId: req.user.organizationId,
      ...programIdFilter,
      ...sessionCondition,
      ...( (() => {
        const dateFilter: any = {};
        if (dateFrom && !isNaN(new Date(dateFrom).getTime())) {
          dateFilter.gte = new Date(dateFrom);
        }
        if (dateTo && !isNaN(new Date(dateTo + 'T23:59:59.999Z').getTime())) {
          dateFilter.lte = new Date(dateTo + 'T23:59:59.999Z');
        }
        return Object.keys(dateFilter).length > 0 ? {
          OR: [
            { admissionDate: dateFilter },
            { admissionDate: null, createdAt: dateFilter }
          ]
        } : {};
      })() ),
      ...(search && {
        OR: [
          { studentName: { contains: search, mode: 'insensitive' } },
          { studyCenter: { name: { contains: search, mode: 'insensitive' } } },
        ]
      }),
    },
    include: {
      program: { select: { id: true, name: true, university: { select: { name: true, coordinatorName: true } } } },
      session: { select: { id: true, name: true } },
      studyCenter: { select: { id: true, name: true, branchName: true, coordinatorName: true } },
      payment: true,
      commissionIn: {
        include: {
          commissionOuts: true
        }
      }
    },
    orderBy: { createdAt: 'desc' },
  });

  // Fetch university fee payments for enrolled students
  const studentIds = [...new Set(enrollments.map(e => e.studentId).filter(Boolean))] as string[];
  const universityPayments = studentIds.length > 0
    ? await prisma.universityFeePayment.findMany({
        where: {
          organizationId: req.user.organizationId,
          studentId: { in: studentIds },
        },
      })
    : [];

  const uniPaymentMap: Record<string, any[]> = {};
  for (const up of universityPayments) {
    let eId = up.enrollmentId;
    if (!eId && up.studentId) {
      const e = enrollments.find(e => e.studentId === up.studentId);
      if (e) eId = e.id;
    }
    if (eId) {
      uniPaymentMap[eId] = uniPaymentMap[eId] || [];
      uniPaymentMap[eId].push(up);
    }
  }

  // Fetch Re-Registration Invoices
  const invoices = studentIds.length > 0
    ? await prisma.invoice.findMany({
        where: {
          organizationId: req.user.organizationId,
          studentId: { in: studentIds },
          status: 'paid'
        },
      })
    : [];

  const invoiceMap: Record<string, any[]> = {};
  for (const inv of invoices) {
    if (inv.studentId) {
      const e = enrollments.find(e => e.studentId === inv.studentId);
      if (e) {
        invoiceMap[e.id] = invoiceMap[e.id] || [];
        invoiceMap[e.id].push(inv);
      }
    }
  }

  const rows = enrollments.map(enrollment => {
    const payment = enrollment.payment;
    const uniPayments = uniPaymentMap[enrollment.id] || [];
    const studentInvoices = invoiceMap[enrollment.id] || [];
    const reRegPaidAmount = studentInvoices.reduce((sum, i) => sum + i.amount, 0);

    const totalUniAmount = uniPayments.reduce((sum, p) => sum + p.amount, 0);
    const paidUniAmount = uniPayments.filter(p => p.status === 'paid').reduce((sum, p) => sum + p.amount, 0);
    let uniStatus = 'Pending';
    if (uniPayments.length > 0) {
      if (uniPayments.every(p => p.status === 'paid')) uniStatus = 'Paid';
      else if (uniPayments.some(p => p.status === 'paid')) uniStatus = 'Partially Paid';
    } else {
      uniStatus = 'pending';
    }

    // Find best-matching fee structure (session-specific first, then program-only)
    const feeStruct =
      feeStructures.find(f => f.programId === enrollment.programId && f.admissionSessionId === enrollment.sessionId) ||
      feeStructures.find(f => f.programId === enrollment.programId && !f.admissionSessionId);

    const additionalFees: any[] = Array.isArray(feeStruct?.additionalFees) ? feeStruct.additionalFees : [];
    const coordinatorFee = additionalFees.find((f: any) => {
      const label = typeof f?.label === 'string' ? f.label.toLowerCase() : '';
      const type = typeof f?.type === 'string' ? f.type.toLowerCase() : '';
      return label.includes('coordinator') || type.includes('coordinator');
    });

    const commInList = enrollment.commissionIn || [];
    const commOutList = commInList.flatMap(c => c.commissionOuts || []);

      let centerPaymentAmount = enrollment.totalFee !== null ? enrollment.totalFee : (payment?.amount ?? null);
      let centerPaymentStatus = payment ? 'Paid' : 'Due';
      
      if (!payment && enrollment.paymentType === 'direct_to_university') {
        centerPaymentAmount = enrollment.totalFee !== null ? enrollment.totalFee : 0;
        centerPaymentStatus = 'Paid';
      }

      return {
        id: enrollment.id,
        studentName: enrollment.studentName,
        enrollmentNumber: enrollment.enrollmentNumber,
        uniEnrollmentNumber: enrollment.uniEnrollmentNumber,
        admissionDate: enrollment.admissionDate || enrollment.createdAt,
        admissionSession: enrollment.session?.name || '',
        centerName: enrollment.studyCenter?.name || '',
        subCenterName: enrollment.studyCenter?.branchName || '',
        program: enrollment.program?.name || '',
        university: (feeStruct?.university?.name || (enrollment.program as any)?.university?.name) || '',
        centerPaymentAmount,
        centerPaymentStatus,
        centerPaymentFor: enrollment.status || '',
      universityPaymentAmount: uniPayments.length > 0 ? totalUniAmount : null,
      universityPaidAmount: uniPayments.length > 0 ? paidUniAmount : 0,
      universityPaymentStatus: uniStatus,
      universityPaymentScreenshots: uniPayments.map(p => p.screenshot).filter(Boolean),
      coordinatorName: enrollment.studyCenter?.coordinatorName || feeStruct?.university?.coordinatorName || (enrollment.program as any)?.university?.coordinatorName || coordinatorFee?.coordinator || null,
      coordinatorPaymentAmount: coordinatorFee?.amount || null,
      coordinatorPaymentStatus: coordinatorFee
        ? (uniStatus === 'Paid' ? 'paid' : 'Due')
        : 'Not Applicable',
      enrollmentStatus: enrollment.status,
      reRegTotalCollected: reRegPaidAmount,
      // Commission Got from University details
      // Commission Got from University details
      commissionInAmount: commInList.length > 0 ? commInList.reduce((sum: number, c: any) => sum + (c.receivedAmount || 0), 0) : null,
      commissionInExpected: commInList.length > 0 ? commInList.reduce((sum: number, c: any) => sum + (c.expectedAmount || 0), 0) : null,
      commissionInStatus: commInList.length > 0 ? (commInList.every((c: any) => c.status === 'received') ? 'received' : 'pending') : 'pending',
      commissionInDate: commInList.length > 0 ? (commInList.filter((c: any) => c.receivedAt).sort((a: any, b: any) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime())[0]?.receivedAt || null) : null,
      // Commission Given to Centers details
      commissionOutAmount: commOutList.length > 0 ? commOutList.reduce((sum: number, c: any) => sum + (c.netAmount ?? (c.amount - (c.tdsAmount || 0))), 0) : null,
      commissionOutGross: commOutList.length > 0 ? commOutList.reduce((sum: number, c: any) => sum + (c.amount || 0), 0) : null,
      commissionOutTds: commOutList.length > 0 ? commOutList.reduce((sum: number, c: any) => sum + (c.tdsAmount || 0), 0) : null,
      commissionOutStatus: commOutList.length > 0 ? (commOutList.every((c: any) => c.status === 'paid') ? 'paid' : 'pending') : 'pending',
      commissionOutDate: commOutList.length > 0 ? (commOutList.filter((c: any) => c.paidAt).sort((a: any, b: any) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime())[0]?.paidAt || null) : null,
    };
  });

  res.json({ success: true, count: rows.length, data: rows });
});

// ─── Re-Reg Pending Report ────────────────────────────────────────────────────
export const getReregPendingReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { centerId, universityId, programId, search, dueDate, branchId } = req.query as any;
  const orgId = req.user.organizationId;
  const allBranchesScope = await getAllBranchesScope(orgId);
  
  let centerCondition: any = {};
  if (req.user.role === 'center_admin') {
    const cid = (req.user as any).studyCenterId || (req.user as any).centerId || req.user.studyCenter?.id;
    centerCondition = { studyCenterId: cid };
  } else if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    if (centerId && centerId !== '__all__') {
      const cids = String(centerId).split(',').map(c => c.trim()).filter(c => scope.centerIds.includes(c));
      centerCondition = { studyCenterId: { in: cids } };
    } else {
      centerCondition = { studyCenterId: { in: scope.centerIds } };
    }
  } else if (centerId && centerId !== '__all__') {
    const cids = String(centerId).split(',').map(c => c.trim()).filter(Boolean);
    centerCondition = { studyCenterId: cids.length === 1 ? cids[0] : { in: cids } };
  } else if (branchId && branchId !== '__all__' && branchId !== 'all') {
    const branchIds = String(branchId).split(',').map(b => b.trim()).filter(Boolean);
    const scopes = await Promise.all(branchIds.map(bid => getBranchScopeByBranchId(orgId, bid)));
    const branchCenterIds = Array.from(new Set(scopes.flatMap(s => s.centerIds)));
    centerCondition = { studyCenterId: { in: branchCenterIds } };
  }

  // Build program filter
  let programFilter: any = {};
  let progIdsFromUni: string[] | undefined;
  if (universityId && universityId !== '__all__') {
    const uids = String(universityId).split(',').map(u => u.trim()).filter(Boolean);
    progIdsFromUni = (await prisma.program.findMany({
      where: { organizationId: orgId, universityId: uids.length === 1 ? uids[0] : { in: uids } },
      select: { id: true },
    })).map(p => p.id);
  }

  if (programId && programId !== '__all__' && progIdsFromUni) {
    const pids = String(programId).split(',').map(p => p.trim()).filter(Boolean);
    const intersected = pids.filter(p => progIdsFromUni!.includes(p));
    programFilter.programId = { in: intersected };
  } else if (programId && programId !== '__all__') {
    const pids = String(programId).split(',').map(p => p.trim()).filter(Boolean);
    programFilter.programId = pids.length === 1 ? pids[0] : { in: pids };
  } else if (progIdsFromUni) {
    programFilter.programId = { in: progIdsFromUni };
  }

  // Find all enrollments matching filters
  const enrollments = await prisma.enrollment.findMany({
    where: {
      organizationId: orgId,
      ...centerCondition,
      ...programFilter,
      ...(search && {
        OR: [
          { studentName: { contains: search, mode: 'insensitive' } },
          { studentEmail: { contains: search, mode: 'insensitive' } },
          { studentPhone: { contains: search, mode: 'insensitive' } },
          { enrollmentNumber: { contains: search, mode: 'insensitive' } },
        ],
      }),
    },
    include: {
      program: { select: { id: true, name: true, duration: true, university: { select: { id: true, name: true } } } },
      session: { select: { id: true, name: true } },
      studyCenter: { select: { id: true, name: true, branchName: true } },
      student: { select: { id: true, createdAt: true, enrolledAt: true, invoices: true, status: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  // Pre-fetch all fee structures for this organization to avoid N+1 queries
  const feeStructures = await prisma.programFeeStructure.findMany({
    where: { organizationId: orgId }
  });

  const rows: any[] = [];

  for (const e of enrollments) {
    if (!e.student) continue;

    const sessionId = e.sessionId || null;
    
    // Find candidate fee structures
    const candidates = feeStructures.filter((c: any) => 
      (c.programId === e.programId) ||
      (c.level === 'university' && c.universityId === (e.program as any).university?.id)
    );

    // Rank candidate fee structures
    const sorted = candidates.map(c => {
      let score = 0;
      if (c.level === 'program' && c.programId === e.programId) {
        if (c.admissionSessionId === sessionId) score = 100;
        else if (c.admissionSessionId === null) score = 80;
        else score = 60;
      } else if (c.level === 'university' && c.universityId === (e.program as any).university?.id) {
        if (c.admissionSessionId === sessionId) score = 40;
        else if (c.admissionSessionId === null) score = 20;
        else score = 10;
      }
      return { c, score };
    }).sort((a, b) => b.score - a.score);

    const feeStructure = sorted[0]?.c;
    if (!feeStructure) continue;

    let breakdownArray: any[] = [];
    if (feeStructure.feeBreakdown) {
      if (typeof feeStructure.feeBreakdown === 'string') {
        try { breakdownArray = JSON.parse(feeStructure.feeBreakdown); } catch (err) {}
      } else if (Array.isArray(feeStructure.feeBreakdown)) {
        breakdownArray = feeStructure.feeBreakdown;
      }
    }

    if ((e as any).paymentMethod === 'full_payment' || (e as any).paymentType === 'full_payment') continue;

    const filtered = filterBreakdownsForMethod(breakdownArray, (e as any).paymentMethod, feeStructure.billingCycle);
    breakdownArray = filtered.blocks;
    if (breakdownArray.length === 0) continue;

    const cycleLabel = filtered.label;

    const invoices = e.student.invoices || [];

    let nextUnpaidDate: Date | null = null;
    let nextUnpaidName = '';

    // Find the next UNPAID installment, starting from the 2nd installment (i = 1)
    // The 1st installment (i = 0) is paid during initial enrollment, so it is not a "Re-Registration".
    for (let i = 1; i < breakdownArray.length; i++) {
      const b = breakdownArray[i];
      const name = `${cycleLabel} ${b.year || i + 1}`;
      
      const isPaid = invoices.some((inv: any) => {
        const items = Array.isArray(inv.items) ? inv.items : JSON.parse(typeof inv.items === 'string' ? inv.items : '[]');
        return inv.status === 'paid' && items.some((item: any) => item.description?.toLowerCase().includes(name.toLowerCase()));
      });

      if (!isPaid) {
        // This is the next unpaid installment (i > 0)
        nextUnpaidName = name;
        if (b.dueDate) {
          nextUnpaidDate = new Date(b.dueDate);
        } else {
          nextUnpaidDate = new Date(e.student.enrolledAt || e.student.createdAt);
          if (cycleLabel === 'Semester') nextUnpaidDate.setMonth(nextUnpaidDate.getMonth() + i * 6);
          else nextUnpaidDate.setFullYear(nextUnpaidDate.getFullYear() + i);
        }
        break; // Stop at the first unpaid installment
      }
    }

    if (nextUnpaidName && nextUnpaidDate) {
      if (dueDate) {
        const filterDate = new Date(dueDate);
        filterDate.setHours(23, 59, 59, 999);
        if (nextUnpaidDate > filterDate) {
          continue;
        }
      }

      const daysUntilDeadline = Math.ceil((nextUnpaidDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));


      const closingDate = nextUnpaidDate.toISOString();
      const sessionStr = e.session?.name ? `${e.session.name} - ${nextUnpaidName}` : nextUnpaidName;
      const resolvedBranch = (e.studyCenterId && allBranchesScope.centerBranchMap[e.studyCenterId]) || null;
      rows.push({
        id: e.id,
        studentName: e.studentName,
        studentEmail: e.studentEmail,
        studentPhone: e.studentPhone,
        enrollmentNumber: e.enrollmentNumber || '',
        program: e.program?.name || '',
        university: (e.program as any)?.university?.name || '',
        center: e.studyCenter?.name || '',
        branchId: resolvedBranch?.branchId || null,
        branchName: resolvedBranch?.branchName || e.studyCenter?.branchName || 'Unassigned',
        session: sessionStr,
        reregClosingDate: closingDate,
        reregPaymentStatus: 'Pending',
        enrollmentStatus: e.status,
        daysUntilDeadline,
      });
    }
  }

  res.json({ success: true, count: rows.length, data: rows });
});

// ─── Re-Reg Completed Report ──────────────────────────────────────────────────
export const getReregCompletedReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { centerId, universityId, programId, search, branchId } = req.query as any;
  const orgId = req.user.organizationId;
  const allBranchesScope = await getAllBranchesScope(orgId);
  
  let centerCondition: any = {};
  if (req.user.role === 'center_admin') {
    const cid = (req.user as any).studyCenterId || (req.user as any).centerId || req.user.studyCenter?.id;
    centerCondition = { studyCenterId: cid };
  } else if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    if (centerId && centerId !== '__all__') {
      const cids = String(centerId).split(',').map(c => c.trim()).filter(c => scope.centerIds.includes(c));
      centerCondition = { studyCenterId: { in: cids } };
    } else {
      centerCondition = { studyCenterId: { in: scope.centerIds } };
    }
  } else if (centerId && centerId !== '__all__') {
    const cids = String(centerId).split(',').map(c => c.trim()).filter(Boolean);
    centerCondition = { studyCenterId: cids.length === 1 ? cids[0] : { in: cids } };
  } else if (branchId && branchId !== '__all__' && branchId !== 'all') {
    const branchIds = String(branchId).split(',').map(b => b.trim()).filter(Boolean);
    const scopes = await Promise.all(branchIds.map(bid => getBranchScopeByBranchId(orgId, bid)));
    const branchCenterIds = Array.from(new Set(scopes.flatMap(s => s.centerIds)));
    centerCondition = { studyCenterId: { in: branchCenterIds } };
  }

  // Build program filter
  let programFilter: any = {};
  let progIdsFromUni: string[] | undefined;
  if (universityId && universityId !== '__all__') {
    const uids = String(universityId).split(',').map(u => u.trim()).filter(Boolean);
    progIdsFromUni = (await prisma.program.findMany({
      where: { organizationId: orgId, universityId: uids.length === 1 ? uids[0] : { in: uids } },
      select: { id: true },
    })).map(p => p.id);
  }

  if (programId && programId !== '__all__' && progIdsFromUni) {
    const pids = String(programId).split(',').map(p => p.trim()).filter(Boolean);
    const intersected = pids.filter(p => progIdsFromUni!.includes(p));
    programFilter.programId = { in: intersected };
  } else if (programId && programId !== '__all__') {
    const pids = String(programId).split(',').map(p => p.trim()).filter(Boolean);
    programFilter.programId = pids.length === 1 ? pids[0] : { in: pids };
  } else if (progIdsFromUni) {
    programFilter.programId = { in: progIdsFromUni };
  }

  // Find all enrollments matching filters
  const enrollments = await prisma.enrollment.findMany({
    where: {
      organizationId: orgId,
      ...centerCondition,
      ...programFilter,
      ...(search && {
        OR: [
          { studentName: { contains: search, mode: 'insensitive' } },
          { studentEmail: { contains: search, mode: 'insensitive' } },
          { enrollmentNumber: { contains: search, mode: 'insensitive' } },
        ]
      })
    },
    include: {
      program: {
        select: { id: true, name: true, duration: true, university: { select: { id: true, name: true } } }
      },
      session: { select: { id: true, name: true } },
      studyCenter: { select: { id: true, name: true, branchName: true } },
      student: { 
        select: { 
          id: true, createdAt: true, enrolledAt: true, status: true, email: true, name: true,
          invoices: {
            where: { status: 'paid' }
          }
        } 
      },
    }
  });

  const rows: any[] = [];
  
  for (const e of enrollments) {
    if (!e.student || !e.student.invoices || e.student.invoices.length === 0) continue;

    const invoices = e.student.invoices;

    for (const inv of invoices) {
      let items: any[] = [];
      if (typeof inv.items === 'string') {
        try { items = JSON.parse(inv.items); } catch(err) {}
      } else if (Array.isArray(inv.items)) {
        items = inv.items;
      }

      // Find items that represent a re-registration payment
      // e.g., "Semester 2", "Year 2", etc. (excluding Semester 1/Year 1)
      const reregItems = items.filter(item => {
        const desc = (item.description || '').toLowerCase();
        return (desc.includes('semester') || desc.includes('year')) && 
               !desc.includes('semester 1') && !desc.includes('year 1');
      });

      if (reregItems.length > 0) {
        for (const item of reregItems) {
          // Try to extract just the "Semester X" or "Year X" part
          const match = item.description?.match(/(Semester|Year)\s+\d+/i);
          const installmentName = match ? match[0] : item.description;
          const resolvedBranch = (e.studyCenterId && allBranchesScope.centerBranchMap[e.studyCenterId]) || null;

          rows.push({
            id: `${e.id}-${inv.id}-${item.id || Math.random()}`,
            studentName: e.studentName,
            studentEmail: e.studentEmail,
            studentPhone: e.studentPhone,
            enrollmentNumber: e.enrollmentNumber || '',
            program: e.program?.name || '',
            university: (e.program as any)?.university?.name || '',
            center: e.studyCenter?.name || '',
            branchId: resolvedBranch?.branchId || null,
            branchName: resolvedBranch?.branchName || e.studyCenter?.branchName || 'Unassigned',
            session: e.session?.name || '',
            completedInstallment: installmentName,
            paidDate: inv.createdAt,
            amountPaid: item.amount || inv.amount,
            invoiceId: inv.id
          });
        }
      }
    }
  }

  // Sort rows by paidDate descending (newest first)
  rows.sort((a, b) => new Date(b.paidDate).getTime() - new Date(a.paidDate).getTime());

  res.json({ success: true, count: rows.length, data: rows });
});

export const getUniversityWalletLedger = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityId } = req.params;
  const ledger = await prisma.universityWalletLedger.findMany({
    where: { organizationId: req.user.organizationId, universityId },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, data: ledger });
});

export const addUniversityWalletTransaction = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityId } = req.params;
  const { type, amount, transactionId, remarks, date } = req.body;

  const result = await prisma.$transaction(async (tx) => {
    const lastTransaction = await tx.universityWalletLedger.findFirst({
      where: { organizationId: req.user.organizationId, universityId },
      orderBy: { createdAt: 'desc' }
    });

    let runningBalance = lastTransaction?.runningBalance || 0;
    if (type === 'credit') runningBalance += Number(amount);
    else if (type === 'debit') runningBalance -= Number(amount);

    return await tx.universityWalletLedger.create({
      data: {
        organizationId: req.user.organizationId,
        universityId,
        type,
        amount: Number(amount),
        transactionId,
        remarks,
        date: date ? new Date(date) : new Date(),
        runningBalance
      }
    });
  });

  res.json({ success: true, data: result });
});

// ─── Sales Users Financial Performance Report (individual sales user breakdown) ───
export const getFinanceSalesUsersReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const { year, month, staffId, search, status, dateFrom, dateTo } = req.query as Record<string, string>;

  // 1. Fetch all sales staff & branch/team leaders plus hierarchy data
  const [baseSalesUsers, centerReferrers, enrollmentSalesUsers, allOrgUsers, allDesignations, allBranchesScope] = await Promise.all([
    prisma.user.findMany({
      where: {
        organizationId: orgId,
        status: { not: 'deleted' },
        OR: [
          { role: { in: ['sales_admin', 'bde', 'bda', 'counselor', 'sales_sub_admin', 'sales_manager', 'sales', 'team_leader', 'branch_manager'] } },
          { department: { name: { contains: 'Sales', mode: 'insensitive' } } },
          { department: { name: { contains: 'Business', mode: 'insensitive' } } },
          { department: { type: 'sales' } },
          { subDepartment: { parentDept: { type: 'sales' } } },
          { designationRef: { department: { type: 'sales' } } },
          { designationRef: { subDepartment: { parentDept: { type: 'sales' } } } }
        ]
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        designation: true,
        designationId: true,
        reportingTo: true,
        branchId: true,
        status: true,
        createdAt: true,
        branch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        designationRef: { select: { id: true, title: true, branchId: true, branch: { select: { id: true, name: true } } } }
      },
      orderBy: { name: 'asc' }
    }),
    prisma.studyCenter.findMany({
      where: { organizationId: orgId, referredBy: { not: null } },
      select: { referredBy: true },
      distinct: ['referredBy']
    }),
    prisma.enrollment.findMany({
      where: { organizationId: orgId, salesUserId: { not: null } },
      select: { salesUserId: true },
      distinct: ['salesUserId']
    }),
    prisma.user.findMany({
      where: { organizationId: orgId, status: { not: 'deleted' } },
      select: { id: true, reportingTo: true, designationId: true, branchId: true, role: true, designation: true, designationRef: { select: { title: true, branchId: true } } }
    }),
    prisma.designation.findMany({
      where: { organizationId: orgId, status: { not: 'deleted' } },
      select: { id: true, parentDesignationId: true, branchId: true }
    }),
    getAllBranchesScope(orgId)
  ]);

  const allCandidateUsers = [...baseSalesUsers];
  const existingIds = new Set(allCandidateUsers.map(u => u.id));
  const extraUserIds = [
    ...centerReferrers.map(c => c.referredBy).filter(Boolean),
    ...enrollmentSalesUsers.map(e => e.salesUserId).filter(Boolean)
  ].filter(id => !existingIds.has(id as string)) as string[];

  if (extraUserIds.length > 0) {
    const extraUsers = await prisma.user.findMany({
      where: {
        id: { in: extraUserIds },
        organizationId: orgId,
        status: { not: 'deleted' }
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        designation: true,
        designationId: true,
        reportingTo: true,
        branchId: true,
        status: true,
        createdAt: true,
        branch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        designationRef: { select: { id: true, title: true, branchId: true, branch: { select: { id: true, name: true } } } }
      }
    });
    allCandidateUsers.push(...extraUsers);
  }

  // Build dropdown list of all sales staff before applying staffId filter
  const allSalesStaff = allCandidateUsers.map(u => {
    const resolvedBranch = allBranchesScope.staffBranchMap[u.id];
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      designation: u.designation || u.designationRef?.title || null,
      branchName: u.branch?.name || u.designationRef?.branch?.name || resolvedBranch?.branchName || '-',
      departmentName: u.department?.name || '-'
    };
  });

  // Determine which users to display cards/rows for
  let salesUsers = allCandidateUsers;
  if (staffId && staffId !== 'all') {
    salesUsers = allCandidateUsers.filter(u => u.id === staffId);
    if (salesUsers.length === 0) {
      const singleUser = await prisma.user.findFirst({
        where: { id: staffId, organizationId: orgId, status: { not: 'deleted' } },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          designation: true,
          designationId: true,
          reportingTo: true,
          branchId: true,
          status: true,
          createdAt: true,
          branch: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
          designationRef: { select: { id: true, title: true, branchId: true, branch: { select: { id: true, name: true } } } }
        }
      });
      if (singleUser) salesUsers = [singleUser];
    }
  }

  // Helper: resolve a user's own + downline team staff IDs and branch center IDs
  const resolveEffectiveScopeForUser = (user: any): { teamStaffIds: Set<string>; extraCenterIds: Set<string> } => {
    const teamStaffIds = new Set<string>([user.id]);
    const extraCenterIds = new Set<string>();
    const userBranchId = user.branchId || user.designationRef?.branchId || allBranchesScope.staffBranchMap[user.id]?.branchId || null;
    const desigTitle = user.designation || user.designationRef?.title || '';
    const isBM =
      user.role === 'branch_manager' ||
      /branch\s*manager/i.test(desigTitle) ||
      allBranchesScope.branches.some((b: any) => b.branchManagerId === user.id);

    if (isBM) {
      const managedBranch =
        allBranchesScope.branches.find((b: any) => b.branchManagerId === user.id) ||
        (userBranchId ? allBranchesScope.branches.find((b: any) => b.id === userBranchId) : null);
      if (managedBranch && allBranchesScope.branchScopes[managedBranch.id]) {
        const bScope = allBranchesScope.branchScopes[managedBranch.id];
        bScope.staffIds.forEach((id: string) => teamStaffIds.add(id));
        bScope.centerIds.forEach((id: string) => extraCenterIds.add(id));
      }
    }

    // 1. Recursive reportingTo downline
    const rq = [user.id];
    while (rq.length > 0) {
      const curr = rq.shift()!;
      for (const u of allOrgUsers) {
        if (u.reportingTo === curr && !teamStaffIds.has(u.id)) {
          teamStaffIds.add(u.id);
          rq.push(u.id);
        }
      }
    }

    // 2. Designation hierarchy downline
    if (user.designationId) {
      const childDesigIds = new Set<string>();
      const dq = [user.designationId];
      while (dq.length > 0) {
        const cd = dq.shift()!;
        for (const d of allDesignations) {
          if (d.parentDesignationId === cd && !childDesigIds.has(d.id)) {
            childDesigIds.add(d.id);
            dq.push(d.id);
          }
        }
      }
      for (const u of allOrgUsers) {
        if (u.designationId && childDesigIds.has(u.designationId)) {
          const uBranch = u.branchId || u.designationRef?.branchId || allBranchesScope.staffBranchMap[u.id]?.branchId || null;
          if (!userBranchId || !uBranch || uBranch === userBranchId) {
            teamStaffIds.add(u.id);
          }
        }
      }
    }

    // Also include transitive reportingTo of any designation-downline members
    const rq2 = Array.from(teamStaffIds);
    while (rq2.length > 0) {
      const curr = rq2.shift()!;
      for (const u of allOrgUsers) {
        if (u.reportingTo === curr && !teamStaffIds.has(u.id)) {
          teamStaffIds.add(u.id);
          rq2.push(u.id);
        }
      }
    }

    return { teamStaffIds, extraCenterIds };
  };

  const userScopesMap = new Map<string, { teamStaffIds: Set<string>; extraCenterIds: Set<string> }>();
  const unionStaffIds = new Set<string>();
  const unionExtraCenterIds = new Set<string>();
  for (const u of salesUsers) {
    const sc = resolveEffectiveScopeForUser(u);
    userScopesMap.set(u.id, sc);
    sc.teamStaffIds.forEach(id => unionStaffIds.add(id));
    sc.extraCenterIds.forEach(id => unionExtraCenterIds.add(id));
  }

  const allSalesUserIds = Array.from(unionStaffIds);

  // 2. Fetch all study centers referred by these sales users (or in branch scope)
  const centerOrClauses: any[] = [];
  if (allSalesUserIds.length > 0) {
    centerOrClauses.push({ referredBy: { in: allSalesUserIds } });
  }
  if (unionExtraCenterIds.size > 0) {
    centerOrClauses.push({ id: { in: Array.from(unionExtraCenterIds) } });
  }

  const allCenters = centerOrClauses.length > 0
    ? await prisma.studyCenter.findMany({
        where: {
          organizationId: orgId,
          OR: centerOrClauses
        },
        include: {
          wallet: { select: { balance: true } },
          _count: { select: { enrollments: true, students: true } }
        }
      })
    : [];

  const formattedCenterById = new Map<string, any>();
  const centersByReferrerId: Record<string, any[]> = {};
  for (const c of allCenters) {
    const fc = {
      id: c.id,
      name: c.name,
      code: c.code,
      city: c.city,
      state: c.state,
      status: c.status,
      referredBy: c.referredBy,
      coordinatorName: c.coordinatorName,
      contact: c.contact,
      walletBalance: c.wallet?.balance || 0,
      enrollmentCount: c._count?.enrollments || 0,
      studentCount: c._count?.students || 0,
      createdAt: c.createdAt
    };
    formattedCenterById.set(c.id, fc);
    if (c.referredBy) {
      if (!centersByReferrerId[c.referredBy]) centersByReferrerId[c.referredBy] = [];
      centersByReferrerId[c.referredBy].push(fc);
    }
  }

  // 3. Build date filter
  let dateFilter: any = null;
  if (dateFrom || dateTo) {
    dateFilter = {};
    if (dateFrom && !isNaN(new Date(dateFrom).getTime())) {
      dateFilter.gte = new Date(dateFrom);
    }
    if (dateTo && !isNaN(new Date(dateTo + 'T23:59:59.999Z').getTime())) {
      dateFilter.lte = new Date(dateTo + 'T23:59:59.999Z');
    }
  } else if (year && year !== 'all') {
    const yr = parseInt(year);
    if (!isNaN(yr)) {
      if (month && month !== 'all') {
        const mo = parseInt(month) - 1;
        const start = new Date(yr, mo, 1, 0, 0, 0);
        const end = new Date(yr, mo + 1, 0, 23, 59, 59, 999);
        dateFilter = { gte: start, lte: end };
      } else {
        const start = new Date(yr, 0, 1, 0, 0, 0);
        const end = new Date(yr, 11, 31, 23, 59, 59, 999);
        dateFilter = { gte: start, lte: end };
      }
    }
  }

  // 4. Fetch Enrollments
  const allCenterIds = allCenters.map(c => c.id);
  const enrollmentWhere: any = {
    organizationId: orgId,
    OR: [
      { salesUserId: { in: allSalesUserIds } },
      ...(allCenterIds.length > 0 ? [{ studyCenterId: { in: allCenterIds } }] : []),
      { student: { referredBy: { in: allSalesUserIds } } }
    ]
  };

  if (dateFilter) {
    enrollmentWhere.AND = [
      {
        OR: [
          { admissionDate: dateFilter },
          { admissionDate: null, createdAt: dateFilter }
        ]
      }
    ];
  }

  if (status && status !== 'all') {
    if (status === 'enrolled') {
      enrollmentWhere.status = 'enrolled';
    } else if (status === 'pending') {
      enrollmentWhere.status = { contains: 'pending' };
    } else if (status === 'rejected') {
      enrollmentWhere.status = 'rejected';
    }
  }

  const enrollments = await prisma.enrollment.findMany({
    where: enrollmentWhere,
    include: {
      program: {
        select: {
          id: true,
          name: true,
          code: true,
          university: { select: { id: true, name: true } }
        }
      },
      session: { select: { id: true, name: true } },
      studyCenter: {
        select: {
          id: true,
          name: true,
          code: true,
          city: true,
          referredBy: true
        }
      },
      student: {
        select: {
          id: true,
          name: true,
          enrollmentNo: true,
          referredBy: true
        }
      },
      salesUser: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true
        }
      },
      payment: true,
      studentFeeReceipts: true,
      commissionIn: {
        include: {
          commissionOuts: true
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  // 5. Fetch & sync targets (filtered by selected year/month if applicable)
  const rawTargets = await prisma.target.findMany({
    where: {
      organizationId: orgId,
      employeeId: { in: allSalesUserIds }
    }
  });
  const syncedTargetsAll = await calculateAndSyncTargets(rawTargets, orgId);
  const periodFilteredTargets = filterTargets(syncedTargetsAll, {
    year: year && year !== 'all' ? String(year) : undefined,
    month: month && month !== 'all' ? String(month) : undefined,
  });

  const targetsByUserId: Record<string, any[]> = {};
  for (const t of periodFilteredTargets) {
    if (t.employeeId) {
      if (!targetsByUserId[t.employeeId]) targetsByUserId[t.employeeId] = [];
      targetsByUserId[t.employeeId].push(t);
    }
  }

  // Map enrollments to sales users (direct leaf mapping + center mapping)
  const enrollmentsByRepId: Record<string, any[]> = {};
  const enrollmentsByCenterId: Record<string, any[]> = {};
  for (const e of enrollments) {
    const repId = e.salesUserId || e.studyCenter?.referredBy || e.student?.referredBy;
    if (repId) {
      if (!enrollmentsByRepId[repId]) enrollmentsByRepId[repId] = [];
      enrollmentsByRepId[repId].push(e);
    }
    if (e.studyCenterId) {
      if (!enrollmentsByCenterId[e.studyCenterId]) enrollmentsByCenterId[e.studyCenterId] = [];
      enrollmentsByCenterId[e.studyCenterId].push(e);
    }
  }

  const REJECTED_STATUSES = ['rejected', 'department_rejected', 'ops_rejected', 'university_rejected', 'cancelled', 'dropout', 'refunded'];

  // 6. Aggregate data for each sales user (including downline team & branch for TLs, Asst BDMs, BDMs, and Branch Managers)
  const salesUsersData = salesUsers.map(user => {
    const scope = userScopesMap.get(user.id) || { teamStaffIds: new Set([user.id]), extraCenterIds: new Set() };

    // Collect unique study centers for this user + downline team / branch
    const centerSet = new Map<string, any>();
    for (const sId of scope.teamStaffIds) {
      for (const c of (centersByReferrerId[sId] || [])) {
        centerSet.set(c.id, c);
      }
    }
    for (const cId of scope.extraCenterIds) {
      if (formattedCenterById.has(cId)) {
        centerSet.set(cId, formattedCenterById.get(cId));
      }
    }
    const userCenters = Array.from(centerSet.values());

    // Collect unique enrollments for this user + downline team / branch
    const enrollmentSet = new Map<string, any>();
    for (const sId of scope.teamStaffIds) {
      for (const e of (enrollmentsByRepId[sId] || [])) {
        enrollmentSet.set(e.id, e);
      }
    }
    for (const c of userCenters) {
      for (const e of (enrollmentsByCenterId[c.id] || [])) {
        enrollmentSet.set(e.id, e);
      }
    }
    const userEnrollments = Array.from(enrollmentSet.values());

    // Collect targets for this user (or sum of team targets if user has none directly)
    let userTargets = targetsByUserId[user.id] || [];
    if (userTargets.length === 0 && scope.teamStaffIds.size > 1) {
      const teamTargets: any[] = [];
      for (const sId of scope.teamStaffIds) {
        if (targetsByUserId[sId]) teamTargets.push(...targetsByUserId[sId]);
      }
      userTargets = teamTargets;
    }

    const validEnrollments = userEnrollments.filter(e => !REJECTED_STATUSES.includes(String(e.status || '').toLowerCase()));
    const activeEnrollments = status === 'rejected' ? userEnrollments : validEnrollments;

    const totalAdmissions = activeEnrollments.length;
    const enrolledCount = userEnrollments.filter(e => e.status === 'enrolled').length;
    const rejectedCount = userEnrollments.filter(e => REJECTED_STATUSES.includes(String(e.status || '').toLowerCase())).length;
    const pendingCount = validEnrollments.filter(e => e.status !== 'enrolled').length;
    const conversionRate = totalAdmissions > 0 ? Number(((enrolledCount / totalAdmissions) * 100).toFixed(1)) : 0;

    let totalRevenue = 0;
    let totalCollected = 0;
    let totalCommissionInExpected = 0;
    let totalCommissionInReceived = 0;
    let totalCommissionOut = 0;

    const formattedAdmissions = activeEnrollments.map(e => {
      const fee = Number(e.totalFee || 0);
      const debited = Number(e.payment?.amount || 0);
      const receiptsTotal = (e.studentFeeReceipts || []).reduce((acc: number, r: any) => acc + Number(r.amount || 0), 0);
      const collected = debited > 0 ? debited : receiptsTotal > 0 ? receiptsTotal : (e.status === 'enrolled' ? fee : 0);
      const pending = Math.max(0, fee - collected);

      totalRevenue += fee;
      totalCollected += collected;

      let admCommExpected = 0;
      let admCommReceived = 0;
      const cinList = Array.isArray(e.commissionIn) ? e.commissionIn : (e.commissionIn ? [e.commissionIn] : []);
      for (const cin of cinList) {
        const exp = Number(cin.expectedAmount || 0);
        const rec = Number(cin.receivedAmount || 0);
        admCommExpected += exp;
        admCommReceived += rec;
        totalCommissionInExpected += exp;
        totalCommissionInReceived += rec;
        if (Array.isArray(cin.commissionOuts)) {
          for (const cout of cin.commissionOuts) {
            totalCommissionOut += Number(cout.amount || 0);
          }
        }
      }

      return {
        id: e.id,
        enrollmentNumber: e.enrollmentNumber || e.student?.enrollmentNo || '-',
        studentName: e.studentName || e.student?.name || '-',
        studentEmail: e.studentEmail || '-',
        studentPhone: e.studentPhone || '-',
        programName: e.program?.name || '-',
        programCode: e.program?.code || '-',
        universityName: e.program?.university?.name || '-',
        sessionName: e.session?.name || '-',
        studyCenterName: e.studyCenter?.name || '-',
        studyCenterCode: e.studyCenter?.code || '-',
        studyCenterCity: e.studyCenter?.city || '-',
        admissionDate: e.admissionDate || e.createdAt,
        status: e.status,
        totalFee: fee,
        collectedAmount: collected,
        pendingAmount: pending,
        paymentStatus: collected >= fee && fee > 0 ? 'paid' : collected > 0 ? 'partial' : 'pending',
        paymentMethod: e.paymentMethod,
        paymentType: e.paymentType,
        commissionExpected: admCommExpected,
        commissionReceived: admCommReceived
      };
    });

    const totalPendingFee = Math.max(0, totalRevenue - totalCollected);
    const netMargin = Math.max(0, totalCollected - totalCommissionOut);
    const totalCentersWalletBalance = userCenters.reduce((sum: number, c: any) => sum + Number(c.walletBalance || 0), 0);

    // Calculate 12-month trend scoped to selected or current year
    const targetTrendYear = (year && year !== 'all' && !isNaN(parseInt(year)))
      ? parseInt(year)
      : new Date().getFullYear();

    const monthlyTrend = Array.from({ length: 12 }, (_, i) => {
      const monthNum = i + 1;
      const monthAdmissions = activeEnrollments.filter(e => {
        const d = e.admissionDate ? new Date(e.admissionDate) : new Date(e.createdAt);
        return !isNaN(d.getTime()) && d.getFullYear() === targetTrendYear && d.getMonth() === i;
      });
      const monthRevenue = monthAdmissions.reduce((sum: number, e: any) => sum + Number(e.totalFee || 0), 0);
      const monthCollected = monthAdmissions.reduce((sum: number, e: any) => {
        const fee = Number(e.totalFee || 0);
        const debited = Number(e.payment?.amount || 0);
        const receipts = (e.studentFeeReceipts || []).reduce((acc: number, r: any) => acc + Number(r.amount || 0), 0);
        return sum + (debited > 0 ? debited : receipts > 0 ? receipts : (e.status === 'enrolled' ? fee : 0));
      }, 0);

      return {
        month: monthNum,
        admissions: monthAdmissions.length,
        enrolled: monthAdmissions.filter(e => e.status === 'enrolled').length,
        revenue: monthRevenue,
        collected: monthCollected
      };
    });

    // Targets breakdown (sum all matching targets by type for the selected period)
    const revTargetVal = userTargets
      .filter((t: any) => /revenue|fee|amount|sales/i.test(t.type || ''))
      .reduce((s: number, t: any) => s + Number(t.target ?? t.targetAmount ?? 0), 0);
    const stuTargetVal = userTargets
      .filter((t: any) => /student|admission/i.test(t.type || ''))
      .reduce((s: number, t: any) => s + Number(t.target ?? t.targetAmount ?? 0), 0);
    const cenTargetVal = userTargets
      .filter((t: any) => /center/i.test(t.type || ''))
      .reduce((s: number, t: any) => s + Number(t.target ?? t.targetAmount ?? 0), 0);

    const targetStats = {
      revenueTarget: revTargetVal,
      revenueAchieved: totalRevenue,
      revenueProgress: revTargetVal > 0
        ? Number(((totalRevenue / revTargetVal) * 100).toFixed(1))
        : 0,
      studentsTarget: stuTargetVal,
      studentsAchieved: totalAdmissions,
      studentsProgress: stuTargetVal > 0
        ? Number(((totalAdmissions / stuTargetVal) * 100).toFixed(1))
        : 0,
      centersTarget: cenTargetVal,
      centersAchieved: userCenters.length,
      centersProgress: cenTargetVal > 0
        ? Number(((userCenters.length / cenTargetVal) * 100).toFixed(1))
        : 0
    };

    const resolvedBranch = allBranchesScope.staffBranchMap[user.id];

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        designation: user.designation || user.designationRef?.title || null,
        status: user.status,
        branchName: user.branch?.name || user.designationRef?.branch?.name || resolvedBranch?.branchName || '-',
        departmentName: user.department?.name || '-',
        createdAt: user.createdAt
      },
      stats: {
        totalAdmissions,
        enrolledCount,
        pendingCount,
        rejectedCount,
        conversionRate,
        studyCentersCount: userCenters.length,
        totalCentersWalletBalance,
        totalRevenue,
        totalCollected,
        totalPendingFee,
        totalCommissionInExpected,
        totalCommissionInReceived,
        totalCommissionOut,
        netMargin
      },
      targetStats,
      monthlyTrend,
      centers: userCenters,
      admissions: formattedAdmissions
    };
  });

  // Filter by search query if present
  let filteredUsers = salesUsersData;
  if (search && search.trim() !== '') {
    const q = search.toLowerCase();
    filteredUsers = salesUsersData.filter(item => {
      const uMatch = item.user.name?.toLowerCase().includes(q) || item.user.email?.toLowerCase().includes(q);
      const cMatch = item.centers.some((c: any) => c.name?.toLowerCase().includes(q) || c.code?.toLowerCase().includes(q));
      const aMatch = item.admissions.some((a: any) => a.studentName?.toLowerCase().includes(q) || a.enrollmentNumber?.toLowerCase().includes(q));
      return uMatch || cMatch || aMatch;
    });
  }

  // Sort by totalAdmissions desc, then totalRevenue desc
  filteredUsers.sort((a, b) => b.stats.totalAdmissions - a.stats.totalAdmissions || b.stats.totalRevenue - a.stats.totalRevenue);

  // 7. Deduplicated Overall Summary across filteredUsers (so manager roll-ups never double-count totals)
  const uniqueCentersMap = new Map<string, any>();
  const uniqueAdmissionsMap = new Map<string, any>();
  const uniqueRawEnrollmentsMap = new Map<string, any>();
  for (const uItem of filteredUsers) {
    for (const c of uItem.centers) uniqueCentersMap.set(c.id, c);
    for (const a of uItem.admissions) uniqueAdmissionsMap.set(a.id, a);
    const scope = userScopesMap.get(uItem.user.id);
    if (scope) {
      for (const sId of scope.teamStaffIds) {
        for (const e of (enrollmentsByRepId[sId] || [])) uniqueRawEnrollmentsMap.set(e.id, e);
      }
      for (const c of uItem.centers) {
        for (const e of (enrollmentsByCenterId[c.id] || [])) uniqueRawEnrollmentsMap.set(e.id, e);
      }
    }
  }

  const dedupAdmissions = Array.from(uniqueAdmissionsMap.values());
  const dedupRawEnrollments = Array.from(uniqueRawEnrollmentsMap.values());
  const dedupTotalAdmissions = dedupAdmissions.length;
  const dedupEnrolled = dedupAdmissions.filter(a => a.status === 'enrolled').length;
  const dedupRejected = dedupRawEnrollments.filter(e => REJECTED_STATUSES.includes(String(e.status || '').toLowerCase())).length;
  const dedupPending = dedupAdmissions.filter(a => a.status !== 'enrolled' && !REJECTED_STATUSES.includes(String(a.status || '').toLowerCase())).length;
  const dedupRevenue = dedupAdmissions.reduce((s, a) => s + Number(a.totalFee || 0), 0);
  const dedupCollected = dedupAdmissions.reduce((s, a) => s + Number(a.collectedAmount || 0), 0);
  const dedupPendingFee = Math.max(0, dedupRevenue - dedupCollected);
  const dedupCommInExp = dedupAdmissions.reduce((s, a) => s + Number(a.commissionExpected || 0), 0);
  const dedupCommInRec = dedupAdmissions.reduce((s, a) => s + Number(a.commissionReceived || 0), 0);
  let dedupCommOut = 0;
  for (const e of dedupRawEnrollments) {
    if (REJECTED_STATUSES.includes(String(e.status || '').toLowerCase()) && status !== 'rejected') continue;
    const cinList = Array.isArray(e.commissionIn) ? e.commissionIn : (e.commissionIn ? [e.commissionIn] : []);
    for (const cin of cinList) {
      if (Array.isArray(cin.commissionOuts)) {
        for (const cout of cin.commissionOuts) dedupCommOut += Number(cout.amount || 0);
      }
    }
  }
  const dedupNetMargin = Math.max(0, dedupCollected - dedupCommOut);

  const summary = {
    totalSalesUsers: filteredUsers.length,
    totalCentersOnboarded: uniqueCentersMap.size,
    totalAdmissions: dedupTotalAdmissions,
    totalEnrolled: dedupEnrolled,
    totalPending: dedupPending,
    totalRejected: dedupRejected,
    totalRevenue: dedupRevenue,
    totalCollected: dedupCollected,
    totalPendingFee: dedupPendingFee,
    totalCommissionInExpected: dedupCommInExp,
    totalCommissionInReceived: dedupCommInRec,
    totalCommissionOut: dedupCommOut,
    totalNetMargin: dedupNetMargin,
    avgConversionRate: dedupTotalAdmissions > 0
      ? Number(((dedupEnrolled / dedupTotalAdmissions) * 100).toFixed(1))
      : 0
  };

  // Calculate available years from enrollments
  const currentYear = new Date().getFullYear();
  const yearSet = new Set<number>([currentYear, currentYear - 1, currentYear - 2]);
  for (const e of enrollments) {
    const d = e.admissionDate ? new Date(e.admissionDate) : new Date(e.createdAt);
    if (!isNaN(d.getFullYear())) yearSet.add(d.getFullYear());
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  res.json({
    success: true,
    data: {
      summary,
      salesUsers: filteredUsers,
      allSalesStaff,
      availableYears,
      filters: { year, month, staffId, status, search, dateFrom, dateTo }
    }
  });
});

export const getFinanceOverviewStats = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;

  // 1. Enrollments
  const enrollments = await prisma.enrollment.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      studentName: true,
      enrollmentNumber: true,
      totalFee: true,
      status: true,
      admissionDate: true,
      createdAt: true,
      payment: { select: { amount: true, debitedAt: true } },
      studentFeeReceipts: { select: { amount: true, receiptDate: true } },
      studyCenter: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  let totalEnrollmentReceivables = 0;
  let totalEnrollmentCollected = 0;
  let fullyPaidCount = 0;
  let partialPaidCount = 0;
  let unpaidCount = 0;

  for (const e of enrollments) {
    const fee = Number(e.totalFee || 0);
    totalEnrollmentReceivables += fee;
    const debited = Number(e.payment?.amount || 0);
    const receipts = (e.studentFeeReceipts || []).reduce((s: number, r: any) => s + Number(r.amount || 0), 0);
    const paid = debited > 0 ? debited : receipts > 0 ? receipts : (e.status === 'enrolled' ? fee : 0);
    totalEnrollmentCollected += paid;

    if (fee > 0 && paid >= fee) {
      fullyPaidCount++;
    } else if (paid > 0 && paid < fee) {
      partialPaidCount++;
    } else {
      unpaidCount++;
    }
  }

  // 2. Invoices
  const invoices = await prisma.invoice.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      invoiceNo: true,
      total: true,
      status: true,
      createdAt: true,
      center: { select: { name: true } },
      student: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  const totalInvoiceReceivables = invoices.reduce((s: number, i: any) => s + Number(i.total || 0), 0);
  const totalInvoiceCollected = invoices.filter((i: any) => i.status === 'paid').reduce((s: number, i: any) => s + Number(i.total || 0), 0);

  // 3. Wallet Top-ups
  const walletTopUps = await prisma.walletTopUp.findMany({
    where: { status: 'approved', organizationId: orgId },
    select: {
      id: true,
      amount: true,
      status: true,
      paymentMethod: true,
      referenceNumber: true,
      createdAt: true,
      studyCenter: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  const totalWalletTopUps = walletTopUps.reduce((s: number, w: any) => s + Number(w.amount || 0), 0);

  // 4. Payroll / Salaries
  const payrolls = await prisma.payroll.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      netSalary: true,
      grossSalary: true,
      status: true,
      paymentDate: true,
      createdAt: true,
      user: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  const totalSalaries = payrolls.reduce((s: number, p: any) => s + Number(p.netSalary || 0), 0);

  // 5. Expense claims
  const expenses = await prisma.expenseClaim.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      amount: true,
      category: true,
      description: true,
      status: true,
      createdAt: true,
      user: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  const approvedExpenses = expenses.filter((e: any) => ['approved', 'reimbursed'].includes(e.status));
  const totalExpenses = approvedExpenses.reduce((s: number, e: any) => s + Number(e.amount || 0), 0);
  const pendingExpensesCount = expenses.filter((e: any) => e.status === 'hr_approved').length;

  // 6. University Fee Payments
  const uniFees = await prisma.universityFeePayment.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      amount: true,
      status: true,
      paidAt: true,
      createdAt: true,
      student: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  const totalUniFees = uniFees.reduce((s: number, u: any) => s + Number(u.amount || 0), 0);

  // 7. Pending approvals count
  const pendingBatchesCount = await prisma.payrollBatch.count({
    where: {
      organizationId: orgId,
      status: 'pending_finance_approval' as any
    }
  });
  const pendingWalletTopUpsCount = await prisma.walletTopUp.count({
    where: { organizationId: orgId, status: 'pending' as any }
  });
  const pendingEnrollmentsCount = await prisma.enrollment.count({
    where: {
      organizationId: orgId,
      status: { in: ['pending_doc_review', 'document_review', 'pending_finance_review', 'payment_pending'] }
    }
  });
  const pendingCentersCount = await prisma.studyCenter.count({
    where: { organizationId: orgId, status: 'pending_payment' as any }
  });

  const totalReceivables = totalEnrollmentReceivables + totalInvoiceReceivables;
  const totalCollected = totalEnrollmentCollected + totalInvoiceCollected;
  const totalOperationalExpenses = totalSalaries + totalExpenses;
  const collectionRate = totalReceivables > 0 ? Math.round((totalCollected / totalReceivables) * 100) : 0;
  const totalPending = Math.max(0, totalReceivables - totalCollected);

  // Build Recent Transactions Feed
  const recentActivities: any[] = [];

  // Recent enrollment payments
  for (const e of enrollments.slice(0, 10)) {
    if (e.payment?.amount || e.status === 'enrolled') {
      recentActivities.push({
        id: `ADM-${e.id.slice(-6).toUpperCase()}`,
        name: e.studentName || 'Student Admission',
        sub: e.studyCenter?.name || e.enrollmentNumber || 'Course Fee',
        amount: Number(e.payment?.amount || e.totalFee || 0),
        date: e.payment?.debitedAt || e.admissionDate || e.createdAt,
        status: e.payment?.amount ? 'Paid' : e.status,
        type: 'revenue'
      });
    }
  }

  // Recent wallet top-ups
  for (const w of walletTopUps.slice(0, 8)) {
    recentActivities.push({
      id: `WTU-${w.id.slice(-6).toUpperCase()}`,
      name: w.studyCenter?.name || 'Center Wallet Top-Up',
      sub: `Wallet Deposit (${w.paymentMethod || 'Online'})`,
      amount: Number(w.amount || 0),
      date: w.createdAt,
      status: 'Approved',
      type: 'revenue'
    });
  }

  // Recent university fee payments
  for (const u of uniFees.slice(0, 6)) {
    recentActivities.push({
      id: `UNI-${u.id.slice(-6).toUpperCase()}`,
      name: u.student?.name || 'University Fee',
      sub: 'University Fee Disbursement',
      amount: Number(u.amount || 0),
      date: u.paidAt || u.createdAt,
      status: u.status || 'Paid',
      type: 'expense'
    });
  }

  // Recent invoices
  for (const i of invoices.slice(0, 5)) {
    recentActivities.push({
      id: i.invoiceNo ? `#${i.invoiceNo}` : `#INV-${i.id.slice(-6).toUpperCase()}`,
      name: i.center?.name || i.student?.name || 'Invoice',
      sub: 'Service Invoice',
      amount: Number(i.total || 0),
      date: i.createdAt,
      status: i.status || 'Pending',
      type: 'revenue'
    });
  }

  // Recent expenses
  for (const exp of expenses.slice(0, 5)) {
    recentActivities.push({
      id: `EXP-${exp.id.slice(-6).toUpperCase()}`,
      name: exp.user?.name || 'Employee Claim',
      sub: exp.category || exp.description || 'Expense',
      amount: Number(exp.amount || 0),
      date: exp.createdAt,
      status: exp.status || 'Pending',
      type: 'expense'
    });
  }

  // Sort unified feed by date descending
  recentActivities.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  res.json({
    success: true,
    data: {
      totals: {
        receivables: totalReceivables,
        enrollmentReceivables: totalEnrollmentReceivables,
        invoiceReceivables: totalInvoiceReceivables,
        collected: totalCollected,
        pending: totalPending,
        collectionRate,
        operationalExpenses: totalOperationalExpenses,
        salaries: totalSalaries,
        expenses: totalExpenses,
        universityFees: totalUniFees,
        walletTopUps: totalWalletTopUps
      },
      counts: {
        enrollments: enrollments.length,
        invoices: invoices.length,
        fullyPaid: fullyPaidCount,
        partialPaid: partialPaidCount,
        unpaid: unpaidCount,
        payrolls: payrolls.length,
        expenseClaims: expenses.length,
        universityFees: uniFees.length,
        walletTopUps: walletTopUps.length,
        pendingExpenses: pendingExpensesCount,
        pendingBatches: pendingBatchesCount,
        pendingWalletTopUps: pendingWalletTopUpsCount,
        pendingEnrollments: pendingEnrollmentsCount,
        pendingCenters: pendingCentersCount
      },
      feeBreakdown: {
        fullyPaidPct: enrollments.length > 0 ? Math.round((fullyPaidCount / enrollments.length) * 100) : 0,
        partialPaidPct: enrollments.length > 0 ? Math.round((partialPaidCount / enrollments.length) * 100) : 0,
        unpaidPct: enrollments.length > 0 ? Math.round((unpaidCount / enrollments.length) * 100) : 0,
      },
      recentActivities: recentActivities.slice(0, 10),
      chartData: [
        { label: 'Receivables', value: Math.round(totalReceivables / 1000), fullValue: totalReceivables, color: 'hsl(var(--primary))' },
        { label: 'Collected', value: Math.round(totalCollected / 1000), fullValue: totalCollected, color: 'hsl(var(--success))' },
        { label: 'Wallet Funds', value: Math.round(totalWalletTopUps / 1000), fullValue: totalWalletTopUps, color: '#3b82f6' },
        { label: 'Salaries', value: Math.round(totalSalaries / 1000), fullValue: totalSalaries, color: '#f59e0b' },
        { label: 'Univ Fees', value: Math.round(totalUniFees / 1000), fullValue: totalUniFees, color: '#8b5cf6' },
      ]
    }
  });
});


