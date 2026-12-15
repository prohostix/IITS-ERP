import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { BankAllocationError, linkPaymentInTx } from '../services/bankAllocations.js';
import { filterBreakdownsForMethod } from '../utils/feeStructureHelper.js';
import { getBranchScope, isBranchScopedUser, intersectAllowedIds } from '../utils/branchScope.js';
import { checkSubAdminSection, resolveEffectiveBranchScope } from '../utils/teamPermissions.js';

export const getStudentPaymentLogs = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!(await checkSubAdminSection(req.user, 'student_payments'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const { search, universityId, programId, branchId, isNoWallet } = req.query;

  let where: any = { organizationId: req.user.organizationId };

  let andConditions: any[] = [];

  if (search) {
    andConditions.push({
      OR: [
        { studentName: { contains: search as string, mode: 'insensitive' } },
        { enrollmentNumber: { contains: search as string, mode: 'insensitive' } },
      ]
    });
  }

  if (programId && programId !== 'all') where.programId = programId as string;
  const scope = await resolveEffectiveBranchScope(req.user);
  if (scope) {
    const requestedCenter = (branchId && branchId !== 'all') ? String(branchId) : undefined;
    where.studyCenterId = { in: intersectAllowedIds(requestedCenter, scope.centerIds) };
  } else if (branchId && branchId !== 'all') {
    where.studyCenterId = branchId as string;
  }
  
  if (universityId && universityId !== 'all') {
    where.program = { universityId: universityId as string };
  }

  if (isNoWallet === 'true') {
    andConditions.push({
      OR: [
        { paymentType: 'direct_to_university' },
        { program: { university: { category: { in: ['direct_iits', 'team_lease'] } } } }
      ]
    });
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  const enrollments = await prisma.enrollment.findMany({
    where,
    include: {
      program: {
        select: { 
          name: true, 
          code: true, 
          universityId: true,
          programFeeStructure: {
            select: { billingCycle: true, admissionSessionId: true, organizationId: true, specialisation: true, fullProgramFee: true, feeBreakdown: true, baseFee: true }
          }
        }
      },
      studentFeeReceipts: {
        orderBy: { receiptDate: 'desc' }
      },
      payment: true // initial wallet payment might be relevant if considered as fee received?
    },
    orderBy: { createdAt: 'desc' }
  });

  const formattedLogs = enrollments.map(enr => {
    const pfs = enr.program?.programFeeStructure || [];
    const feeStruct = pfs.find((f: any) => f.admissionSessionId === enr.sessionId && f.specialisation === enr.specialisation) ||
           pfs.find((f: any) => !f.admissionSessionId && f.specialisation === enr.specialisation) ||
           pfs.find((f: any) => f.admissionSessionId === enr.sessionId && !f.specialisation) ||
           pfs.find((f: any) => !f.admissionSessionId && !f.specialisation) ||
           pfs[0];

    const extraFees = (enr.extraFees as any[]) || [];
    const totalExtraFees = extraFees.reduce((sum, fee) => sum + Number(fee.amount || 0), 0);

    const isFullPay = enr.paymentType === 'full_payment' || enr.paymentMethod === 'full_payment';
    const rawBreakdown: any[] = Array.isArray(feeStruct?.feeBreakdown)
      ? (feeStruct!.feeBreakdown as any[])
      : (typeof feeStruct?.feeBreakdown === 'string' ? (() => { try { return JSON.parse(feeStruct!.feeBreakdown as any); } catch { return []; } })() : []);
    const targetBreakdowns: any[] = filterBreakdownsForMethod(rawBreakdown, enr.paymentMethod, feeStruct?.billingCycle).blocks;

    let calculatedFullFee = 0;
    if (isFullPay && feeStruct?.fullProgramFee) {
      calculatedFullFee = Number(feeStruct.fullProgramFee || 0);
    } else if (targetBreakdowns.length > 0) {
      calculatedFullFee = targetBreakdowns.reduce((sum: number, b: any) => {
        const semTotal = Number(b.baseFee || 0) + Number(b.examFee || 0) + (Array.isArray(b.additionalFees) ? b.additionalFees.reduce((s: number, f: any) => s + Number(f.amount || 0), 0) : 0);
        return sum + semTotal;
      }, 0);
    }
    
    const fullProgramFee = calculatedFullFee > 0 ? calculatedFullFee : (feeStruct?.baseFee || enr.totalFee || 0);
    const totalFee = fullProgramFee + totalExtraFees;
    
    // Sum receipts + initial wallet payment
    const manualReceipts = enr.studentFeeReceipts.reduce((sum, receipt) => sum + receipt.amount, 0);
    const walletPayment = (enr.paymentType === 'direct_to_university' ? 0 : enr.totalFee) || 0;
    const totalReceived = manualReceipts + walletPayment;
    const balance = totalFee - totalReceived;
    
    const status = totalFee === 0 ? 'No Fee Set' : (balance <= 0 ? 'Paid' : (totalReceived > 0 ? 'Partial' : 'Pending'));

    return {
      id: enr.id,
      studentName: enr.studentName,
      enrollmentNumber: enr.enrollmentNumber || '',
      paymentType: enr.paymentType,
      paymentMethod: enr.paymentMethod,
      program: {
        ...enr.program,
        billingCycle: feeStruct?.billingCycle
      },
      totalFee,
      baseFee: fullProgramFee,
      feeBreakdown: targetBreakdowns.length > 0 ? targetBreakdowns : (feeStruct?.feeBreakdown || []),
      extraFees,
      received: totalReceived,
      balance,
      status,
      receipts: enr.studentFeeReceipts,
      createdAt: enr.createdAt
    };
  });

  res.json({ success: true, data: formattedLogs });
});

export const recordReceipt = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { amount, paymentMode, referenceNo, remarks, receiptDate, bankTransactionId } = req.body;

  if (!amount || amount <= 0) {
    res.status(400);
    throw new Error('Valid amount is required');
  }

  const enrollment = await prisma.enrollment.findUnique({
    where: { id, organizationId: req.user.organizationId }
  });

  if (!enrollment) {
    res.status(404);
    throw new Error('Enrollment not found');
  }

  const cleanBankId = typeof bankTransactionId === 'string' && bankTransactionId.trim() ? bankTransactionId.trim() : null;

  if (!cleanBankId) {
    const receipt = await prisma.studentFeeReceipt.create({
      data: {
        organizationId: req.user.organizationId,
        enrollmentId: id,
        amount: Number(amount),
        paymentMode,
        referenceNo,
        remarks,
        receiptDate: receiptDate ? new Date(receiptDate) : new Date(),
        recordedBy: req.user.id
      }
    });
    res.status(201).json({ success: true, data: receipt });
    return;
  }

  try {
    const { receipt, bankLineTotals } = await prisma.$transaction(async (tx) => {
      const createdReceipt = await tx.studentFeeReceipt.create({
        data: {
          organizationId: req.user.organizationId,
          enrollmentId: id,
          amount: Number(amount),
          paymentMode,
          referenceNo,
          remarks,
          receiptDate: receiptDate ? new Date(receiptDate) : new Date(),
          recordedBy: req.user.id
        }
      });

      const linked = await linkPaymentInTx(tx, {
        organizationId: req.user.organizationId,
        userId: req.user.id,
        bankTransactionId: cleanBankId,
        erpType: 'student_receipt',
        erpId: createdReceipt.id,
        knownErpRecord: {
          id: createdReceipt.id,
          amount: Number(createdReceipt.amount),
          reference: createdReceipt.referenceNo || null,
          direction: 'in',
        },
      });

      return { receipt: createdReceipt, bankLineTotals: linked.totals };
    });

    res.status(201).json({ success: true, data: receipt, bankLineTotals });
  } catch (err) {
    if (err instanceof BankAllocationError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});

export const addExtraFee = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { amount, reason } = req.body;

  if (!amount || amount <= 0) {
    res.status(400);
    throw new Error('Valid amount is required');
  }
  if (!reason) {
    res.status(400);
    throw new Error('Reason is required');
  }

  const enrollment = await prisma.enrollment.findUnique({
    where: { id, organizationId: req.user.organizationId }
  });

  if (!enrollment) {
    res.status(404);
    throw new Error('Enrollment not found');
  }

  const currentExtraFees = (enrollment.extraFees as any[]) || [];
  const updatedExtraFees = [
    ...currentExtraFees, 
    { amount: Number(amount), reason, date: new Date().toISOString() }
  ];

  await prisma.enrollment.update({
    where: { id },
    data: { extraFees: updatedExtraFees }
  });

  res.json({ success: true, message: 'Extra fee added successfully' });
});
