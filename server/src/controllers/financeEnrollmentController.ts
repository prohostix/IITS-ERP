// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import bcrypt from 'bcryptjs';
import { resolveProgramFeeStructure } from '../utils/feeStructureHelper.js';
import { getSalesChainForCenterOrEnrollment } from './notificationController.js';
import { checkSubAdminSection, getSubAdminTeamPermission } from '../utils/teamPermissions.js';

export const getAllEnrollments = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'enrollments'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const { status, search } = req.query;
  const where: any = { organizationId: req.user.organizationId };
  const subAdminPerm = await getSubAdminTeamPermission(req.user);
  if (subAdminPerm?.scope) {
    where.studyCenterId = { in: subAdminPerm.scope.centerIds };
  }

  if (status) {
    where.status = status as string;
  }

  if (search) {
    where.OR = [
      { studentName: { contains: search as string, mode: 'insensitive' } },
      { studentEmail: { contains: search as string, mode: 'insensitive' } },
      { studentPhone: { contains: search as string, mode: 'insensitive' } },
      { enrollmentNumber: { contains: search as string, mode: 'insensitive' } },
    ];
  }

  const [enrollments, allEnrollmentsForSummary] = await Promise.all([
    prisma.enrollment.findMany({
      where,
      include: {
        program: { select: { name: true, code: true } },
        studyCenter: { select: { name: true, code: true } },
        payment: true
      },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.enrollment.findMany({
      where: { organizationId: req.user.organizationId },
      select: { status: true }
    })
  ]);

  // Compute summary counts
  const summary = {
    payment_pending: 0,
    document_review: 0,
    pending_finance_review: 0,
    enrolled: 0,
    rejected: 0,
    department_rejected: 0
  };

  allEnrollmentsForSummary.forEach(e => {
    if (e.status === 'payment_pending') summary.payment_pending++;
    else if (e.status === 'document_review' || e.status === 'pending_doc_review') summary.document_review++;
    else if (e.status === 'pending_finance_review') summary.pending_finance_review++;
    else if (e.status === 'enrolled') summary.enrolled++;
    else if (e.status === 'rejected') summary.rejected++;
    else if (e.status === 'department_rejected') summary.department_rejected++;
  });

  res.status(200).json({ success: true, count: enrollments.length, data: enrollments, summary });
});

export const getFinanceEnrollments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const enrollments = await prisma.enrollment.findMany({
    where: { organizationId: req.user.organizationId, status: 'pending_finance_review' },
    include: { program: true, studyCenter: true, payment: true },
    orderBy: { createdAt: 'asc' }
  });
  res.json({ success: true, count: enrollments.length, data: enrollments });
});

export const approveFinanceEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  // 1. Fetch enrollment details first to inspect program and studyCenterId
  const dbEnrollment = await prisma.enrollment.findUnique({
    where: { id: req.params.id },
    include: { program: { include: { university: true } } }
  });

  if (!dbEnrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  // 2. Fetch program fee structure matching session and specialisation
  let feeStructure = await resolveProgramFeeStructure(
    req.user.organizationId,
    dbEnrollment.programId,
    dbEnrollment.sessionId,
    dbEnrollment.specialisation
  );

  if (!feeStructure) {
    res.status(400).json({ success: false, message: 'Program fee structure is not configured' });
    return;
  }

  // Calculate total fee
  const addFees = Array.isArray(feeStructure.additionalFees) ? feeStructure.additionalFees : [];
  const nonGstFees = addFees.filter((f: any) => f.label !== 'GST');
  const additionalFeesTotal = nonGstFees.reduce((s: number, f: any) => s + f.amount, 0);

  let breakdowns = (feeStructure as any).feeBreakdown;
  if (typeof breakdowns === 'string') {
    try { breakdowns = JSON.parse(breakdowns); } catch (e) { breakdowns = []; }
  }

  let subtotal = 0;
  if (breakdowns && Array.isArray(breakdowns) && breakdowns.length > 0) {
    const b = breakdowns[0]; // first payment config
    // University fee is internal only — student pays baseFee + examFee
    subtotal = Number(b.baseFee || 0) + Number(b.examFee || 0) + additionalFeesTotal;
  } else {
    subtotal = Number(feeStructure.baseFee || 0) + Number(feeStructure.examFee || 0) + additionalFeesTotal;
  }

  const gstEntry = addFees.find((f: any) => f.label === 'GST');
  const gstAmount = gstEntry ? Math.round((subtotal * gstEntry.amount) / 100) : 0;
  
  // Use the totalFee calculated at enrollment time (which respects paymentMethod), or fallback
  const totalFee = (dbEnrollment as any).totalFee || (subtotal + gstAmount);

  // 3. Perform final updates and create student inside a transaction
  const enrollment = await prisma.$transaction(async (tx) => {

    // Create/find User
    let user = await tx.user.findUnique({ where: { email: dbEnrollment.studentEmail } });
    if (!user) {
      const rawPassword = 'password123';
      const hashedPassword = await bcrypt.hash(rawPassword, 10);
      const userId = `STD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      user = await tx.user.create({
        data: {
          userId,
          email: dbEnrollment.studentEmail,
          password: hashedPassword,
          name: dbEnrollment.studentName,
          role: 'student',
          organizationId: req.user.organizationId,
          status: 'active'
        }
      });
    }

    // Generate a fresh unique enrollment number for this enrollment record
    // Always generate new to avoid unique constraint conflicts when a student re-enrolls
    const enrollmentNo = `ENR-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    // Find or create Student
    let student = await tx.student.findUnique({ where: { email: dbEnrollment.studentEmail } });
    if (!student) {
      student = await tx.student.create({
        data: {
          name: dbEnrollment.studentName,
          enrollmentNo,
          phone: dbEnrollment.studentPhone,
          address: dbEnrollment.studentAddress,
          specialisation: dbEnrollment.specialisation,
          sessionId: dbEnrollment.sessionId,
          abcId: dbEnrollment.abcId,
          debId: dbEnrollment.debId,
          dob: dbEnrollment.dob,
          gender: dbEnrollment.gender,
          religion: dbEnrollment.religion,
          caste: dbEnrollment.caste,
          fatherName: dbEnrollment.fatherName,
          motherName: dbEnrollment.motherName,
          parentMobile: dbEnrollment.parentMobile,
          studentPhoto: dbEnrollment.studentPhoto,
          pincode: dbEnrollment.pincode,
          alternativePhone: dbEnrollment.alternativePhone,
          maritalStatus: dbEnrollment.maritalStatus,
          currentlyWorking: dbEnrollment.currentlyWorking,
          status: 'active',
          enrolledAt: new Date(),
          organization: { connect: { id: req.user.organizationId } },
          center: { connect: { id: dbEnrollment.studyCenterId } },
          user: { connect: { email: dbEnrollment.studentEmail } },
          program: { connect: { id: dbEnrollment.programId } }
        }
      });
    } else {
      // Sync fields in case they were updated during the review process
      const updateData: any = {
        status: 'active',
        name: dbEnrollment.studentName,
        phone: dbEnrollment.studentPhone,
        address: dbEnrollment.studentAddress,
        specialisation: dbEnrollment.specialisation,
        abcId: dbEnrollment.abcId,
        debId: dbEnrollment.debId,
        dob: dbEnrollment.dob,
        gender: dbEnrollment.gender,
        religion: dbEnrollment.religion,
        caste: dbEnrollment.caste,
        fatherName: dbEnrollment.fatherName,
        motherName: dbEnrollment.motherName,
        parentMobile: dbEnrollment.parentMobile,
        studentPhoto: dbEnrollment.studentPhoto,
        pincode: dbEnrollment.pincode,
        alternativePhone: dbEnrollment.alternativePhone,
        maritalStatus: dbEnrollment.maritalStatus,
        currentlyWorking: dbEnrollment.currentlyWorking
      };
      if (!student.enrolledAt) {
        updateData.enrolledAt = new Date();
      }
      student = await tx.student.update({
        where: { id: student.id },
        data: updateData
      });
    }

    // Link enrollment to student
    const updatedEnrollment = await tx.enrollment.update({
      where: { id: dbEnrollment.id },
      data: {
        status: 'enrolled' as any,
        financeReviewer: { connect: { id: req.user.id } },
        financeReviewedAt: new Date(),
        student: { connect: { id: student.id } },
        enrollmentNumber: enrollmentNo
      },
      include: { program: { include: { university: true } } }
    });
    return updatedEnrollment;
  });

  // Use dbEnrollment (pre-transaction) which already has university included
  const uniCategory = (dbEnrollment as any).program?.university?.category;
  const NO_WALLET_CATEGORIES = ['direct_iits', 'team_lease'];
  const isDirectToUni = dbEnrollment.paymentType === 'direct_to_university' || NO_WALLET_CATEGORIES.includes(uniCategory);

  // Automatically calculate and create expected CommissionIn
  let breakdownsArray: any[] = [];
  if (typeof feeStructure.feeBreakdown === 'string') {
    try { breakdownsArray = JSON.parse(feeStructure.feeBreakdown); } catch (e) { breakdownsArray = []; }
  } else if (Array.isArray(feeStructure.feeBreakdown)) {
    breakdownsArray = feeStructure.feeBreakdown;
  }

  const commRateForCheck = Number(feeStructure.commissionRate || 0);
  let hasBreakdownCommRate = false;
  if (breakdownsArray.length > 0 && breakdownsArray[0].commissionRate) {
    hasBreakdownCommRate = Number(breakdownsArray[0].commissionRate) > 0;
  }

  if (commRateForCheck > 0 || hasBreakdownCommRate || isDirectToUni) {
    let expectedAmount = 0;
    
    const isInstallment = ['yearly', 'semester', 'installment'].includes(dbEnrollment.paymentMethod);
    if (isInstallment && breakdownsArray.length > 0) {
      const targetType = dbEnrollment.paymentMethod === 'semester' ? 'semester' : 'year';
      const b = breakdownsArray.find((item: any) => item.installmentType === targetType) || breakdownsArray[0];
      const bCommRate = Number(b.commissionRate || feeStructure.commissionRate || 0);
      const bUni = Number(b.universityFee || 0);
      
      if (bCommRate > 0) {
        expectedAmount = (bUni * bCommRate) / 100;
      }
    } else if (dbEnrollment.paymentMethod === 'full_payment' && breakdownsArray.length > 0) {
      const yearBreakdowns = breakdownsArray.filter((b: any) => b.installmentType === 'year');
      const blocks = yearBreakdowns.length > 0 ? yearBreakdowns : breakdownsArray;
      let totalUniFee = blocks.reduce((sum: number, b: any) => sum + Number(b.universityFee || 0), 0);
      let commRate = Number(feeStructure.commissionRate || 0);
      if (commRate === 0 && blocks[0]?.commissionRate) {
        commRate = Number(blocks[0].commissionRate);
      }
      if (commRate > 0) {
        expectedAmount = (totalUniFee * commRate) / 100;
      }
    } else {
      const commRate = Number(feeStructure.commissionRate || 0);
      const uni = Number(feeStructure.universityFee || 0);
      
      if (commRate > 0) {
        expectedAmount = (uni * commRate) / 100;
      }
    }

    // Add one-time commission percentage of one-time university fee
    // (Only if the student is paying in full, just like how it's forwarded to the university)
    if (dbEnrollment.paymentMethod === 'full_payment') {
      const oneTimeCommPercent = Number((feeStructure as any).oneTimeCommission || 0);
      const oneTimeUniFee = Number((feeStructure as any).oneTimeUniversityFee || 0);
      if (oneTimeCommPercent > 0 && oneTimeUniFee > 0) {
        expectedAmount += (oneTimeUniFee * oneTimeCommPercent) / 100;
      }
    }

    const existingComm = await prisma.commissionIn.findFirst({
      where: { enrollmentId: enrollment.id, title: 'Initial Enrollment' }
    });
    if (!existingComm) {
      await prisma.commissionIn.create({
        data: {
          organizationId: req.user.organizationId,
          enrollmentId: enrollment.id,
          title: 'Initial Enrollment',
          expectedAmount,
          status: 'pending'
        }
      });
    }
  }

  if (enrollment.studentId && enrollment.programId) {
    if (feeStructure.universityFee !== undefined) {
      const existing = await prisma.universityFeePayment.findMany({
        where: { enrollmentId: enrollment.id }
      });

      if (existing.length === 0) {
        const breakdown = (feeStructure.feeBreakdown as any[]) || [];
        const oneTimeUniFee = Number((feeStructure as any).oneTimeUniversityFee || 0);
        const isInstallment = ['yearly', 'semester', 'installment'].includes(dbEnrollment.paymentMethod);

        if (isInstallment) {
          // INSTALLMENT: Create ALL semester/year rows, but lock subsequent ones
          const targetType = dbEnrollment.paymentMethod === 'semester' ? 'semester' : 'year';
          let filteredBreakdown = breakdown.filter((b: any) => b.installmentType === targetType);
          if (filteredBreakdown.length === 0) filteredBreakdown = breakdown; // fallback if untagged

          const isSemester = dbEnrollment.paymentMethod === 'semester' || feeStructure.billingCycle === 'per_semester';

          if (filteredBreakdown.length > 0) {
            const paymentsToCreate = filteredBreakdown.map((cycle: any, index: number) => ({
              organizationId: req.user.organizationId,
              studentId: enrollment.studentId!,
              enrollmentId: enrollment.id,
              semesterOrYear: isSemester ? `Semester ${cycle.year || cycle.semester || index + 1}` : `Year ${cycle.year || index + 1}`,
              amount: Number(cycle.universityFee || 0),
              status: index === 0 ? 'pending' : 'locked'
            }));
            await prisma.universityFeePayment.createMany({ data: paymentsToCreate });
          } else if (feeStructure.universityFee > 0) {
            await prisma.universityFeePayment.create({
              data: {
                organizationId: req.user.organizationId,
                studentId: enrollment.studentId!,
                enrollmentId: enrollment.id,
                semesterOrYear: isSemester ? 'Semester 1' : 'Year 1',
                amount: feeStructure.universityFee,
                status: 'pending'
              }
            });
          }
        } else {
          // FULL PAYMENT: Create ONLY a single one-time full payment row
          const fullAmount = oneTimeUniFee > 0 ? oneTimeUniFee : (feeStructure.fullProgramFee || 0);
          await prisma.universityFeePayment.create({
            data: {
              organizationId: req.user.organizationId,
              studentId: enrollment.studentId!,
              enrollmentId: enrollment.id,
              semesterOrYear: 'Full Payment (One-Time)',
              amount: fullAmount,
              status: 'pending'
            }
          });
        }
      }

    }
  }

  // Create notifications for Study Center and Sales Chain
  try {
    const [centerAdmins, salesChainIds] = await Promise.all([
      prisma.user.findMany({
        where: { studyCenterId: enrollment.studyCenterId, role: 'center_admin' as any },
        select: { id: true }
      }),
      getSalesChainForCenterOrEnrollment(req.user.organizationId, {
        studyCenterId: enrollment.studyCenterId,
        salesUserId: enrollment.salesUserId
      })
    ]);
    const centerAdminSet = new Set(centerAdmins.map(a => a.id));
    const recipients = Array.from(new Set([...centerAdmins.map(a => a.id), ...salesChainIds]));

    if (recipients.length > 0) {
      await prisma.notification.createMany({
        data: recipients.map(userId => ({
          organizationId: req.user.organizationId,
          userId,
          title: '🎉 Student Enrolled',
          message: `Student ${enrollment.studentName} has been successfully enrolled for ${enrollment.program.name}.`,
          type: 'general' as any,
          priority: 'high' as any,
          link: centerAdminSet.has(userId) ? 'enrollments' : 'center_admissions'
        }))
      });
    }
  } catch (notifErr) { console.error('Notification dispatch failed:', notifErr); }

  res.json({ success: true, data: enrollment });
});

export const rejectFinanceEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const existing = await prisma.enrollment.findUnique({ where: { id: req.params.id } });
  if (existing?.paymentType === 'wallet') {
    const payment = await prisma.enrollmentPayment.findFirst({ where: { enrollmentId: existing.id } });
    if (payment) {
      await prisma.$transaction(async (tx) => {
        await tx.studyCenterWallet.update({
          where: { studyCenterId: existing.studyCenterId },
          data: { balance: { increment: payment.amount } }
        });
        await tx.enrollmentPayment.delete({ where: { id: payment.id } });
      });
    }
  }

  const enrollment = await prisma.enrollment.update({
    where: { id: req.params.id },
    data: { status: 'rejected' as any, financeReviewer: { connect: { id: req.user.id } }, financeReviewedAt: new Date(), financeRemarks: req.body.remarks },
    include: { program: true }
  });

  // Create notifications for Study Center and Sales Chain
  try {
    const [centerAdmins, salesChainIds] = await Promise.all([
      prisma.user.findMany({
        where: { studyCenterId: enrollment.studyCenterId, role: 'center_admin' as any },
        select: { id: true }
      }),
      getSalesChainForCenterOrEnrollment(req.user.organizationId, {
        studyCenterId: enrollment.studyCenterId,
        salesUserId: enrollment.salesUserId
      })
    ]);
    const centerAdminSet = new Set(centerAdmins.map(a => a.id));
    const recipients = Array.from(new Set([...centerAdmins.map(a => a.id), ...salesChainIds]));

    if (recipients.length > 0) {
      await prisma.notification.createMany({
        data: recipients.map(userId => ({
          organizationId: req.user.organizationId,
          userId,
          title: '❌ Enrollment Rejected by Finance',
          message: `Enrollment for ${enrollment.studentName} was rejected. Remarks: ${req.body.remarks}`,
          type: 'general' as any,
          priority: 'high' as any,
          link: centerAdminSet.has(userId) ? 'enrollments' : 'center_admissions'
        }))
      });
    }
  } catch (notifErr) { console.error('Notification dispatch failed:', notifErr); }

  res.json({ success: true, data: enrollment });
});

export const processRefund = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  let {
    refundAmount,
    refundStatus = 'processed',
    refundMethod = 'wallet', // 'wallet' | 'cash'
    referenceNo,
    remarks,
    receiptUrl
  } = req.body;

  if (req.file) {
    receiptUrl = `/uploads/${req.file.filename}`;
  }

  const enrollment = await prisma.enrollment.findUnique({
    where: { id },
    include: {
      payment: true,
      studyCenter: true,
      program: { include: { university: true } }
    }
  });

  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  const amountToRefund = Number(refundAmount) || (enrollment.payment ? enrollment.payment.amount : 0) || (enrollment.totalFee || 0);

  await prisma.$transaction(async (tx) => {
    // 1. If refundStatus is 'processed' and refundMethod is 'wallet', credit the study center's wallet!
    if (refundStatus === 'processed' && refundMethod === 'wallet' && amountToRefund > 0) {
      await tx.studyCenterWallet.upsert({
        where: { studyCenterId: enrollment.studyCenterId },
        create: {
          studyCenterId: enrollment.studyCenterId,
          organizationId: req.user.organizationId,
          balance: amountToRefund
        },
        update: {
          balance: { increment: amountToRefund }
        }
      });
    }

    // 2. Build refund history metadata
    const existingHistory = Array.isArray(enrollment.statusHistory) ? (enrollment.statusHistory as any[]) : [];
    const refundEntry = {
      action: 'refund',
      status: refundStatus === 'processed' ? 'refunded' : refundStatus,
      refundAmount: amountToRefund,
      refundMethod, // 'wallet' | 'cash'
      referenceNo: referenceNo || null,
      receiptUrl: receiptUrl || null,
      remarks: remarks || null,
      processedBy: req.user.id,
      processedByName: req.user.name,
      processedAt: new Date().toISOString()
    };
    const updatedHistory = [...existingHistory, refundEntry];

    // 3. Attach receipt document if provided
    const existingDocs = Array.isArray(enrollment.documents) ? (enrollment.documents as any[]) : [];
    const updatedDocs = receiptUrl
      ? [...existingDocs, { name: 'Refund Receipt', url: receiptUrl, type: 'refund_receipt', uploadedAt: new Date().toISOString() }]
      : existingDocs;

    // 4. Update Enrollment
    await tx.enrollment.update({
      where: { id },
      data: {
        status: refundStatus === 'processed' ? 'refunded' : enrollment.status,
        refundStatus,
        refundAmount: amountToRefund,
        financeRemarks: remarks || `Refund: ₹${amountToRefund.toLocaleString('en-IN')} via ${refundMethod.toUpperCase()}${referenceNo ? ` (Ref: ${referenceNo})` : ''}`,
        financeReviewedBy: req.user.id,
        financeReviewedAt: new Date(),
        statusHistory: updatedHistory,
        documents: updatedDocs
      }
    });

    // 5. If linked student exists, log/update student status
    if (enrollment.studentId && refundStatus === 'processed') {
      try {
        await tx.student.update({
          where: { id: enrollment.studentId },
          data: {
            status: 'dropout'
          }
        });
      } catch (_e) {}
    }
  });

  // 6. Broadcast notification
  try {
    const notifUsers = await prisma.user.findMany({
      where: {
        organizationId: req.user.organizationId,
        OR: [
          { role: 'center_admin', studyCenterId: enrollment.studyCenterId },
          { role: { in: ['finance_admin', 'finance', 'superadmin', 'org_admin'] } }
        ]
      },
      select: { id: true }
    });

    if (notifUsers.length > 0) {
      await prisma.notification.createMany({
        data: notifUsers.map(u => ({
          userId: u.id,
          title: '💰 Enrollment Fee Refund Processed',
          message: `Refund of ₹${amountToRefund.toLocaleString('en-IN')} for ${enrollment.studentName} (${enrollment.program?.name || 'Program'}) has been processed via ${refundMethod === 'wallet' ? 'Center Wallet Credit' : 'Cash / Direct Payout'}.`,
          type: 'finance',
          link: 'center_ledger'
        }))
      });
    }
  } catch (notifErr) {
    console.error('Refund notification dispatch failed:', notifErr);
  }

  res.json({ success: true, message: 'Refund processed successfully' });
});
