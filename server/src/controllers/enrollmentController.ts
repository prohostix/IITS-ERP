// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import { z } from 'zod';
import { resolveProgramFeeStructure } from '../utils/feeStructureHelper.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getBranchScope, getBranchScopeByBranchId, getAllBranchesScope, isBranchScopedUser } from '../utils/branchScope.js';
import { getSalesChainForCenterOrEnrollment } from './notificationController.js';
import { checkEnrollmentDocumentGate, persistInitialEnrollmentDocuments } from '../utils/documentRequirementsGate.js';
import { validateAcademicAnswers, documentNamesMatch, buildUnifiedEnrollmentDocuments } from '../utils/academicQuestionsHelper.js';

async function programHasCategoryRequirements(programId?: string | null): Promise<boolean> {
  if (!programId) return false;
  const program = await prisma.program.findUnique({
    where: { id: programId },
    select: {
      categoryId: true,
      category: {
        select: {
          requirements: {
            where: { isActive: true },
            select: { id: true },
            take: 1,
          },
        },
      },
    },
  });
  return Boolean(program?.categoryId && program.category && (program.category.requirements?.length || 0) > 0);
}

async function resolveSubmittedChecklistRequirementNames(
  rawChecklistSubmissions: unknown,
  existingEnrollmentId?: string
): Promise<string[]> {
  const list = Array.isArray(rawChecklistSubmissions)
    ? rawChecklistSubmissions
    : typeof rawChecklistSubmissions === 'string' && rawChecklistSubmissions.trim()
      ? JSON.parse(rawChecklistSubmissions)
      : [];

  const submittedReqIds = Array.from(
    new Set(
      list
        .filter(
          (item: any) =>
            item &&
            typeof item.requirementId === 'string' &&
            item.requirementId.trim() &&
            (Boolean(item.fileUrl) ||
              (item.formData && Object.keys(item.formData).length > 0) ||
              ['uploaded', 'verified', 'exempt'].includes(String(item.status || '').toLowerCase()))
        )
        .map((item: any) => item.requirementId.trim())
    )
  ) as string[];

  const names: string[] = [];
  if (submittedReqIds.length > 0) {
    const reqs = await prisma.documentRequirement.findMany({
      where: { id: { in: submittedReqIds } },
      select: { name: true },
    });
    for (const r of reqs) {
      if (r.name) names.push(r.name);
    }
  }

  if (existingEnrollmentId) {
    const existingDocs = await prisma.enrollmentDocument.findMany({
      where: {
        enrollmentId: existingEnrollmentId,
        status: { in: ['uploaded', 'verified', 'exempt'] },
      },
      select: { requirement: { select: { name: true } } },
    });
    for (const ed of existingDocs) {
      if (ed.requirement?.name) names.push(ed.requirement.name);
    }
  }

  return names;
}
import bcrypt from 'bcryptjs';

class EnrollmentBusinessError extends Error {
  statusCode: number;
  expose: boolean;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'EnrollmentBusinessError';
    this.statusCode = statusCode;
    this.expose = statusCode < 500;
  }
}

function computeServerEnrollmentFee(feeStructure: any, paymentMethod: string): {
  totalFeeCalculated: number;
  walletFeeAmount: number;
} {
  let grossFee = 0;
  let commRate = feeStructure.commissionRate ? Number(feeStructure.commissionRate) : 0;

  let breakdowns = feeStructure.feeBreakdown as any;
  if (typeof breakdowns === 'string') {
    try { breakdowns = JSON.parse(breakdowns); } catch (e) { breakdowns = []; }
  }

  const addFees = Array.isArray((feeStructure as any).additionalFees) ? (feeStructure as any).additionalFees : [];
  const nonGstFees = addFees.filter((f: any) => f.label !== 'GST');
  const additionalFeesTotal = nonGstFees.reduce((s: number, f: any) => s + Number(f.amount || 0), 0);

  if (breakdowns && Array.isArray(breakdowns) && breakdowns.length > 0) {
    if (paymentMethod === 'full_payment') {
      const fullFee = Number((feeStructure as any).fullProgramFee || 0);
      if (fullFee > 0) {
        grossFee = fullFee + additionalFeesTotal;
      } else {
        const yearBreakdowns = breakdowns.filter((b: any) => b.installmentType === 'year');
        const blocks = yearBreakdowns.length > 0 ? yearBreakdowns : breakdowns;
        const examFees = blocks.reduce((sum: number, b: any) => sum + Number(b.examFee || 0), 0);
        const baseFees = blocks.reduce((sum: number, b: any) => sum + Number(b.baseFee || 0), 0);
        grossFee = baseFees + examFees + additionalFeesTotal;
      }
      const oneTimeComm = Number((feeStructure as any).oneTimeCommission || 0);
      if (oneTimeComm > 0) commRate = oneTimeComm;
    } else if (paymentMethod === 'semester') {
      const b = breakdowns.find((item: any) => item.installmentType === 'semester') || breakdowns[0];
      let sem1AdditionalFees = 0;
      if (Array.isArray(b?.additionalFees)) {
        sem1AdditionalFees = b.additionalFees.reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0);
      }
      grossFee = Number(b?.baseFee || 0) + Number(b?.examFee || 0) + sem1AdditionalFees;
      if (b && b.commissionRate !== undefined && b.commissionRate !== null && b.commissionRate !== '') {
        commRate = Number(b.commissionRate);
      }
    } else {
      // 'yearly' or legacy 'installment'
      const b = breakdowns.find((item: any) => item.installmentType === 'year') || breakdowns[0];
      let year1AdditionalFees = 0;
      if (Array.isArray(b?.additionalFees)) {
        year1AdditionalFees = b.additionalFees.reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0);
      }
      grossFee = Number(b?.baseFee || 0) + Number(b?.examFee || 0) + year1AdditionalFees;
      if (b && b.commissionRate !== undefined && b.commissionRate !== null && b.commissionRate !== '') {
        commRate = Number(b.commissionRate);
      }
    }
  } else {
    grossFee = Number(feeStructure.baseFee || 0) + additionalFeesTotal;
  }

  const gstEntry = addFees.find((f: any) => f.label === 'GST');
  const gstAmount = gstEntry ? Math.round((grossFee * Number(gstEntry.amount || 0)) / 100) : 0;
  const totalFeeCalculated = grossFee + gstAmount;
  const commissionAmount = (grossFee * commRate) / 100;
  const walletFeeAmount = totalFeeCalculated > 0 ? Math.round(totalFeeCalculated - commissionAmount) : 0;

  return { totalFeeCalculated, walletFeeAmount };
}

export const getWallet = asyncHandler(async (req: AuthRequest, res: Response) => {
  const centerId = req.user.studyCenterId || '';
  const [wallet, totalEnrollments, pendingReview] = await Promise.all([
    prisma.studyCenterWallet.findUnique({ where: { studyCenterId: centerId } }),
    prisma.enrollment.count({ where: { studyCenterId: centerId } }),
    prisma.enrollment.count({
      where: {
        studyCenterId: centerId,
        status: { in: ['document_review', 'dept_review', 'finance_review'] }
      }
    })
  ]);

  res.json({
    success: true,
    data: {
      ...(wallet || {}),
      balance: wallet?.balance || 0,
      totalEnrollments,
      pendingReview
    }
  });
});

export const submitTopUp = asyncHandler(async (req: AuthRequest, res: Response) => {
  const data: any = {
    ...req.body,
    amount: Number(req.body.amount),
    studyCenterId: req.user.studyCenterId || '',
    organizationId: req.user.organizationId,
  };
  
  if (req.file) {
    data.proofDocument = `/uploads/${req.file.filename}`;
  }

  const topUp = await prisma.walletTopUp.create({ data });
  res.status(201).json({ success: true, data: topUp });
});

export const getTopUpHistory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const topUps = await prisma.walletTopUp.findMany({ where: { studyCenterId: req.user.studyCenterId || '' } });
  res.json({ success: true, count: topUps.length, data: topUps });
});

export const getWalletTransactions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const centerId = req.user.studyCenterId || '';

  // Get approved top-ups
  const topUps = await prisma.walletTopUp.findMany({
    where: { studyCenterId: centerId, status: 'approved' },
    orderBy: { createdAt: 'desc' }
  });

  // Get enrollment debits
  const debits = await prisma.enrollmentPayment.findMany({
    where: { studyCenterId: centerId },
    include: {
      enrollment: {
        include: {
          program: true
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  // Get student invoices paid by center wallet
  const studentInvoices = await prisma.invoice.findMany({
    where: { 
      centerId, 
      studentId: { not: null },
      status: 'paid'
    },
    include: {
      student: {
        include: {
          program: true
        }
      }
    },
    orderBy: { paidAt: 'desc' }
  });

  // Get paid commission payouts credited to center
  const commissions = await prisma.commissionOut.findMany({
    where: {
      studyCenterId: centerId,
      status: 'paid'
    },
    include: {
      commissionIn: {
        include: {
          enrollment: { select: { studentName: true, enrollmentNumber: true } }
        }
      }
    },
    orderBy: { paidAt: 'desc' }
  });

  // Map into a unified ledger structure
  const ledger = [
    ...topUps.map(t => ({
      id: t.id,
      date: t.verifiedAt || t.createdAt,
      type: 'credit',
      amount: t.amount,
      method: t.paymentMethod,
      reference: t.referenceNumber || 'N/A',
      description: 'Wallet Top-Up Approved'
    })),
    ...commissions.map(co => {
      const gross = Number(co.amount || 0);
      const tds = Number(co.tdsAmount || 0);
      const net = co.netAmount !== null && co.netAmount !== undefined ? Number(co.netAmount) : Math.max(0, gross - tds);
      return {
        id: `comm-${co.id}`,
        date: co.paidAt || co.createdAt,
        type: 'credit',
        amount: net,
        method: 'commission_credit',
        reference: co.paymentDetails || `COMM-${co.id.slice(0, 8)}`,
        description: `Commission Payout (Net after TDS): ${co.commissionIn?.enrollment?.studentName || 'Student'} (Gross: ₹${gross.toLocaleString('en-IN')}, TDS: -₹${tds.toLocaleString('en-IN')})`
      };
    }),
    ...debits.map(d => ({
      id: d.id,
      date: d.debitedAt || d.createdAt,
      type: 'debit',
      amount: d.amount,
      method: 'wallet_debit',
      reference: d.enrollment?.enrollmentNumber || 'N/A',
      description: `Enrollment: ${d.enrollment?.studentName || 'Student'} (${d.enrollment?.program?.name || 'Program'})`
    })),
    ...studentInvoices.map(inv => ({
      id: inv.id,
      date: inv.paidAt || inv.createdAt,
      type: 'debit',
      amount: inv.total,
      method: 'wallet_debit',
      reference: inv.invoiceNo,
      description: `Student Fee: ${inv.student?.name || 'Student'} (${inv.student?.program?.name || 'Program'}) - ${inv.items?.[0]?.description || 'Installment'}`
    }))
  ];

  // Sort by date descending
  ledger.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  res.json({ success: true, count: ledger.length, data: ledger });
});

export const getEnrollablePrograms = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId, status: 'active' as any };
  
  if (req.user.studyCenterId) {
    where.OR = [
      {
        programAllocations: {
          some: {
            centerId: req.user.studyCenterId,
            isActive: true
          }
        }
      },
      {
        university: {
          universityAllocations: {
            some: {
              centerId: req.user.studyCenterId,
              isActive: true
            }
          }
        }
      }
    ];
  }

  const programs = await prisma.program.findMany({
    where,
    include: {
      university: { select: { id: true, name: true, code: true, category: true, optionalFields: true } },
      programFeeStructure: {
        where: {
          organizationId: req.user.organizationId
        }
      }
    }
  });
  res.json({ success: true, count: programs.length, data: programs });
});

export const checkEmailUniqueness = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { studentEmail, programId, sessionId } = req.body;
  if (!studentEmail || !programId || !sessionId) {
    res.json({ success: false, isUnique: false, message: 'Missing parameters' });
    return;
  }

  const existing = await prisma.enrollment.findFirst({
    where: {
      studentEmail,
      programId,
      sessionId,
      organizationId: req.user.organizationId,
      status: { not: 'rejected' } // Only count active/pending applications
    }
  });

  if (existing) {
    res.json({ success: true, isUnique: false, message: 'An application with this email already exists for this program and session' });
  } else {
    res.json({ success: true, isUnique: true });
  }
});

function toUpperText(val: any): any {
  return typeof val === 'string' ? val.trim().toUpperCase() : val;
}

function uppercaseEducationalDetails(raw: any): any {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!Array.isArray(parsed)) return parsed || [];
  return parsed.map((item: any) => {
    if (!item || typeof item !== 'object') return item;
    const out: any = { ...item };
    for (const k of ['qualification', 'institution', 'boardUniversity', 'subject', 'stream', 'board', 'university', 'degree', 'grade']) {
      if (typeof out[k] === 'string') out[k] = out[k].trim().toUpperCase();
    }
    return out;
  });
}

export const createEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const {
    studentName: rawStudentName,
    studentEmail: rawStudentEmail,
    studentPhone,
    studentAddress: rawStudentAddress,
    programId,
    documents,
    checklistSubmissions,
    educationalDetails: rawEducationalDetails,
    sessionId,
    specialisation: rawSpecialisation,
    abcId: rawAbcId,
    debId: rawDebId,
    aadhaarNumber: rawAadhaarNumber,
    dob,
    gender: rawGender,
    religion: rawReligion,
    caste: rawCaste,
    fatherName: rawFatherName,
    motherName: rawMotherName,
    parentMobile,
    studentPhoto,
    admissionDate,
    pincode,
    alternativePhone,
    maritalStatus: rawMaritalStatus,
    currentlyWorking: rawCurrentlyWorking,
    academicAnswers: rawAcademicAnswers,
    paymentMethod,
    totalFee,
  } = req.body;

  const studentName = toUpperText(rawStudentName);
  const studentEmail = typeof rawStudentEmail === 'string' ? rawStudentEmail.trim().toLowerCase() : rawStudentEmail;
  const studentAddress = toUpperText(rawStudentAddress);
  const specialisation = toUpperText(rawSpecialisation);
  const abcId = toUpperText(rawAbcId);
  const debId = toUpperText(rawDebId);
  const aadhaarNumber = rawAadhaarNumber ? String(rawAadhaarNumber).replace(/\D/g, '') : undefined;
  const gender = toUpperText(rawGender);
  const religion = toUpperText(rawReligion);
  const caste = toUpperText(rawCaste);
  const fatherName = toUpperText(rawFatherName);
  const motherName = toUpperText(rawMotherName);
  const maritalStatus = toUpperText(rawMaritalStatus);
  const currentlyWorking = toUpperText(rawCurrentlyWorking);
  const educationalDetails = rawEducationalDetails ? uppercaseEducationalDetails(rawEducationalDetails) : [];
  const organizationId = req.user.organizationId;
  const studyCenterId = req.user.studyCenterId;

  if (!studentName || !studentEmail || !studentPhone || !studentAddress || !programId) {
    res.status(400).json({ success: false, message: 'Missing required fields' });
    return;
  }
  if (!dob || !String(dob).trim()) {
    res.status(400).json({ success: false, message: 'Date of Birth is required' });
    return;
  }
  if (!studyCenterId) {
    res.status(400).json({ success: false, message: 'No study center assigned to your account' });
    return;
  }

  if (abcId && !/^\d{12}$/.test(abcId)) {
    res.status(400).json({ success: false, message: 'ABC ID must be exactly 12 digits' });
    return;
  }
  if (debId && !/^\d{12}$/.test(debId)) {
    res.status(400).json({ success: false, message: 'DEB ID must be exactly 12 digits' });
    return;
  }
  if (aadhaarNumber && !/^\d{12}$/.test(aadhaarNumber)) {
    res.status(400).json({ success: false, message: 'Aadhaar Number must be exactly 12 digits' });
    return;
  }

  // Form customisation validation
  const center = await prisma.studyCenter.findUnique({
    where: { id: studyCenterId }
  });
  if (center?.customEnrollmentFields) {
    const config = typeof center.customEnrollmentFields === 'string' 
      ? JSON.parse(center.customEnrollmentFields) 
      : center.customEnrollmentFields;
    if (config && typeof config === 'object' && !Array.isArray(config)) {
      const hasRequiredDocField = Object.entries(config).some(
        ([field, requirement]) => requirement === 'required' && field.startsWith('doc_')
      );
      const skipCenterDocChecks = hasRequiredDocField
        ? await programHasCategoryRequirements(programId)
        : false;
      const submittedChecklistReqNames =
        hasRequiredDocField && !skipCenterDocChecks
          ? await resolveSubmittedChecklistRequirementNames(req.body.checklistSubmissions)
          : [];
      for (const [field, requirement] of Object.entries(config)) {
        if (requirement === 'required') {
          if (field.startsWith('doc_')) {
            if (skipCenterDocChecks) {
              continue;
            }
            const docMap: any = { doc_aadhaar: 'Aadhaar Card', doc_10th: '10th Certificate', doc_12th: '12th Certificate', doc_degree: 'Degree Certificate' };
            const reqName = docMap[field];
            const docs = req.body.documents || [];
            
            const isDocUploaded = (docName: string) => {
              const target1 = docName.toLowerCase();
              const target2 = docName.replace('Certificate', 'Marksheet').toLowerCase();
              const inLegacyDocs = docs.some((d: any) => 
                (d.reqName && d.reqName.toLowerCase() === target1) ||
                (d.name && d.name.toLowerCase() === target1) ||
                (d.reqName && d.reqName.toLowerCase() === target2) ||
                (d.name && d.name.toLowerCase() === target2) ||
                documentNamesMatch(d.reqName || d.name, docName)
              );
              if (inLegacyDocs) return true;
              return submittedChecklistReqNames.some((n) => documentNamesMatch(n, docName));
            };

            if (!isDocUploaded(reqName)) {
              res.status(400).json({ success: false, message: `Document '${reqName}' is required by this center's configuration` });
              return;
            }
            continue;
          }
          const val = req.body[field];
          if (val === undefined || val === null || String(val).trim() === '') {
            res.status(400).json({ success: false, message: `Field '${field}' is required by this center's configuration` });
            return;
          }
        }
      }
    }
  }

  const prog = await prisma.program.findUnique({ where: { id: programId } });
  if (!prog) {
    res.status(404).json({ success: false, message: 'Program not found' });
    return;
  }

  let finalSessionId = sessionId;

  if (finalSessionId) {
    const chosenSession = await prisma.admissionSession.findFirst({
      where: {
        id: finalSessionId,
        organizationId,
        status: 'active'
      }
    });
    if (!chosenSession) {
      res.status(400).json({ success: false, message: 'Selected admission session is invalid or inactive' });
      return;
    }
    if (prog.universityId && chosenSession.universityId && chosenSession.universityId !== prog.universityId) {
      res.status(400).json({ success: false, message: 'Selected admission session does not belong to the selected university' });
      return;
    }
  } else {
    // Auto-find the active admission session for this program/org and university
    const session = await prisma.admissionSession.findFirst({
      where: {
        organizationId,
        status: 'active',
        ...(prog.universityId ? { universityId: prog.universityId } : {}),
        OR: [
          { programId },
          { programId: null }
        ]
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!session) {
      res.status(400).json({ success: false, message: 'No active admission session found for this program. Please contact admin.' });
      return;
    }
    finalSessionId = session.id;
  }

  // Check for duplicate email in same program+session
  const existing = await prisma.enrollment.findFirst({
    where: { studentEmail, programId, sessionId: finalSessionId, organizationId }
  });
  if (existing) {
    res.status(400).json({ success: false, message: 'An application with this email already exists for this program and session' });
    return;
  }

  // Category-based Document Requirements gate (only blocks when category.enforceBlock is true)
  const parsedChecklist = Array.isArray(checklistSubmissions)
    ? checklistSubmissions
    : (typeof checklistSubmissions === 'string' ? JSON.parse(checklistSubmissions) : []);
  const docGate = await checkEnrollmentDocumentGate(programId, organizationId, parsedChecklist);
  if (docGate.blocked) {
    res.status(400).json({
      success: false,
      message: docGate.message || 'Missing required documents',
      missingDocuments: docGate.missingRequired.map(r => ({ id: r.id, name: r.name })),
    });
    return;
  }

  // Category-based Academic Questions validation
  const parsedAcademicAnswers = Array.isArray(rawAcademicAnswers)
    ? rawAcademicAnswers
    : (typeof rawAcademicAnswers === 'string' && rawAcademicAnswers.trim() ? JSON.parse(rawAcademicAnswers) : []);
  let normalizedAcademicAnswers: any[] = [];
  if (prog.categoryId) {
    const categoryQuestions = await prisma.academicQuestion.findMany({
      where: { categoryId: prog.categoryId, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (categoryQuestions.length > 0) {
      const academicCheck = validateAcademicAnswers(categoryQuestions, parsedAcademicAnswers);
      if (!academicCheck.ok) {
        res.status(400).json({
          success: false,
          message: `Academic detail "${academicCheck.firstMissingLabel}" is required`,
          missingQuestions: academicCheck.missingLabels,
        });
        return;
      }
      normalizedAcademicAnswers = academicCheck.normalized;
    }
  }

  // Attach stable requirementId to Enrollment.documents entries when matched against category requirements
  const parsedDocumentsRaw = documents ? (typeof documents === 'string' ? JSON.parse(documents) : documents) : [];
  const enrichedDocuments = Array.isArray(parsedDocumentsRaw)
    ? parsedDocumentsRaw.map((doc: any) => {
        if (!doc || typeof doc !== 'object') return doc;
        if (doc.requirementId !== undefined) return doc;
        const storedName = String(doc.reqName || doc.name || '').trim().toLowerCase();
        const matchedReq = (docGate.requirements || []).find(
          (r: any) => String(r.name || '').trim().toLowerCase() === storedName
        );
        return { ...doc, requirementId: matchedReq ? matchedReq.id : null };
      })
    : [];

  const enrollment = await prisma.$transaction(async (tx) => {
    // 1. Create or find User
    let user = await tx.user.findUnique({ where: { email: studentEmail } });
    if (!user) {
      const rawPassword = 'password123'; // Default password for new students
      const hashedPassword = await bcrypt.hash(rawPassword, 10);
      const userId = `STD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      
      user = await tx.user.create({
        data: {
          userId,
          email: studentEmail,
          password: hashedPassword,
          name: studentName,
          role: 'student',
          organizationId: organizationId,
          status: 'active'
        }
      });
    }

    let student = await tx.student.findUnique({ where: { email: studentEmail } });
    if (!student) {
      const enrollmentNo = `ENR-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      student = await tx.student.create({
        data: {
          name: studentName,
          enrollmentNo,
          phone: studentPhone,
          address: studentAddress,
          specialisation,
          sessionId: finalSessionId,
          abcId,
          debId,
          aadhaarNumber: aadhaarNumber || null,
          dob,
          gender,
          religion,
          caste,
          fatherName,
          motherName,
          parentMobile,
          studentPhoto,
          pincode,
          alternativePhone,
          maritalStatus,
          currentlyWorking,
          status: 'pending',
          organization: { connect: { id: organizationId } },
          center: { connect: { id: studyCenterId } },
          user: { connect: { email: studentEmail } },
          program: { connect: { id: programId } }
        }
      });
    } else {
      // Update existing student with latest program and session if they are creating a new enrollment
      student = await tx.student.update({
        where: { id: student.id },
        data: {
          name: studentName,
          programId: programId,
          sessionId: finalSessionId,
          specialisation: specialisation || null,
          ...(dob ? { dob } : {}),
          ...(aadhaarNumber ? { aadhaarNumber } : {}),
        }
      });
    }

    // 3. Compute server-side fee (ignore client-supplied totalFee) and create Enrollment
    const effectivePaymentMethod = paymentMethod || 'installment';
    const prog = await tx.program.findUnique({ where: { id: programId }, include: { university: true } });
    const feeStructure = await resolveProgramFeeStructure(organizationId, programId, finalSessionId, specialisation || null);
    const serverFee = feeStructure ? computeServerEnrollmentFee(feeStructure, effectivePaymentMethod) : null;
    const computedTotalFee = serverFee && serverFee.totalFeeCalculated > 0 ? serverFee.totalFeeCalculated : null;

    const enrollment = await tx.enrollment.create({
      data: {
        studentName,
        studentEmail,
        studentPhone,
        studentAddress,
        specialisation,
        abcId,
        debId,
        aadhaarNumber: aadhaarNumber || null,
        dob,
        gender,
        religion,
        caste,
        fatherName,
        motherName,
        parentMobile,
        studentPhoto,
        pincode,
        alternativePhone,
        maritalStatus,
        currentlyWorking,
        admissionDate: admissionDate ? new Date(admissionDate) : new Date(),
        status: 'pending_doc_review',
        documents: enrichedDocuments,
        educationalDetails: educationalDetails ? (typeof educationalDetails === 'string' ? JSON.parse(educationalDetails) : educationalDetails) : [],
        academicAnswers: normalizedAcademicAnswers,
        paymentMethod: effectivePaymentMethod,
        totalFee: computedTotalFee,
        organization: { connect: { id: organizationId } },
        program:      { connect: { id: programId } },
        studyCenter:  { connect: { id: studyCenterId } },
        session:      { connect: { id: finalSessionId } },
        student:      { connect: { id: student.id } },
      }
    });

    if ((prog?.university as any)?.category === 'direct_iits') {
      if (!feeStructure) {
        throw new EnrollmentBusinessError('Fee structure not configured for this program');
      }

      const feeAmount = serverFee?.walletFeeAmount || 0;
      if (feeAmount > 0) {
        const wallet = await tx.studyCenterWallet.findUnique({ where: { studyCenterId } });
        const available = wallet?.balance || 0;
        if (!wallet || available < feeAmount) {
          throw new EnrollmentBusinessError(
            `Insufficient wallet balance. Required: Rs ${feeAmount.toLocaleString('en-IN')}, Available: Rs ${available.toLocaleString('en-IN')} for this enrollment.`
          );
        }
        await tx.studyCenterWallet.update({
          where: { id: wallet.id },
          data: { balance: { decrement: feeAmount } }
        });
        await tx.enrollmentPayment.create({
          data: {
            enrollmentId: enrollment.id,
            studyCenterId: studyCenterId,
            walletId: wallet.id,
            amount: feeAmount
          }
        });
        await tx.enrollment.update({
          where: { id: enrollment.id },
          data: { paymentType: 'wallet' }
        });
      }
    }

    return enrollment;
  });

  // Persist any inline document checklist submissions into enrollment_documents
  if (parsedChecklist.length > 0 && docGate.requirements.length > 0) {
    try {
      await persistInitialEnrollmentDocuments({
        enrollmentId: enrollment.id,
        requirements: docGate.requirements,
        submissions: parsedChecklist,
        uploadedBy: req.user.id,
      });
    } catch (docErr) {
      console.error('Failed to persist initial enrollment documents:', docErr);
    }
  }

  // Notify Operations Users and the Sales Chain owning this Study Center
  try {
    const [opsUsers, salesChainIds, prog] = await Promise.all([
      prisma.user.findMany({
        where: { 
          organizationId,
          status: 'active',
          OR: [
            { role: { in: ['ops_admin', 'ops_sub_admin'] } as any },
            { role: 'employee' as any, department: { type: 'operations' } }
          ]
        },
        select: { id: true }
      }),
      getSalesChainForCenterOrEnrollment(organizationId, { studyCenterId }),
      prisma.program.findUnique({ where: { id: programId } })
    ]);
    const programName = prog ? prog.name : '';
    const opsIdSet = new Set(opsUsers.map(u => u.id));
    const allRecipients = Array.from(new Set([...opsUsers.map(u => u.id), ...salesChainIds]));

    if (allRecipients.length > 0) {
      await prisma.notification.createMany({
        data: allRecipients.map(userId => ({
          organizationId,
          userId,
          title: '📄 New Enrollment Pending Verification',
          message: `A new enrollment for ${studentName} has been submitted by ${center.name} for ${programName}.`,
          type: 'general' as any,
          priority: 'medium' as any,
          link: opsIdSet.has(userId) ? 'enrollment_review' : 'center_admissions'
        }))
      });
    }
  } catch (notifErr) { console.error('Notification dispatch failed:', notifErr); }

  res.status(201).json({ success: true, data: enrollment });
});


export const getMyEnrollments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { status } = req.query;
  const where: any = { studyCenterId: req.user.studyCenterId || '' };

  if (status) {
    where.status = status as string;
  }

  const enrollments = await prisma.enrollment.findMany({
    where,
    include: {
      program: {
        include: { university: { select: { name: true, code: true } } }
      },
      session: {
        select: { name: true }
      }
    },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, count: enrollments.length, data: enrollments });
});

export const getMyCenterStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.findUnique({ where: { id: req.user.studyCenterId || '' } });
  res.json({ success: true, data: center });
});

export const submitMyCenterPayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  res.json({ success: true, message: 'Payment submitted' });
});

export const getAllEnrollments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const where: any = { organizationId };

  // Scoping for Sales users: include centers referred by them AND their downline team in hierarchy
  if (['sales_admin', 'sales_sub_admin', 'bde', 'team_leader', 'sales'].includes(req.user.role)) {
    const [allUsers, allDesignations] = await Promise.all([
      prisma.user.findMany({
        where: { organizationId, status: { not: 'deleted' } },
        select: { id: true, reportingTo: true, designationId: true, branchId: true }
      }),
      prisma.designation.findMany({
        where: { organizationId, status: { not: 'deleted' } },
        select: { id: true, parentDesignationId: true }
      })
    ]);

    const visibleStaffIds = new Set<string>([req.user.id]);
    const queue = [req.user.id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const u of allUsers) {
        if (u.reportingTo === curr && !visibleStaffIds.has(u.id)) {
          visibleStaffIds.add(u.id);
          queue.push(u.id);
        }
      }
    }

    if (req.user.designationId) {
      const childDesigIds = new Set<string>();
      const dq = [req.user.designationId];
      while (dq.length > 0) {
        const cd = dq.shift()!;
        for (const d of allDesignations) {
          if (d.parentDesignationId === cd && !childDesigIds.has(d.id)) {
            childDesigIds.add(d.id);
            dq.push(d.id);
          }
        }
      }
      for (const u of allUsers) {
        if (u.designationId && childDesigIds.has(u.designationId)) {
          if (!req.user.branchId || !u.branchId || u.branchId === req.user.branchId) {
            visibleStaffIds.add(u.id);
          }
        }
      }
    }

    const staffList = Array.from(visibleStaffIds);
    where.OR = [
      { studyCenter: { referredBy: { in: staffList } } },
      { salesUserId: { in: staffList } }
    ];
  } else if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    where.OR = [
      { studyCenterId: { in: scope.centerIds } },
      { salesUserId: { in: scope.staffIds } }
    ];
  } else if (req.query.branchId && req.query.branchId !== 'all') {
    const scope = await getBranchScopeByBranchId(req.user.organizationId, String(req.query.branchId));
    where.OR = [
      { studyCenterId: { in: scope.centerIds } },
      { salesUserId: { in: scope.staffIds } }
    ];
  }

  const [enrollments, allBranchesScope] = await Promise.all([
    prisma.enrollment.findMany({
      where,
      include: {
        studyCenter: { select: { id: true, name: true, code: true, referredBy: true, branchName: true } },
        program: {
          include: {
            university: { select: { name: true, code: true } },
            category: {
              include: {
                requirements: {
                  where: { isActive: true },
                  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                },
              },
            },
          }
        },
        session: { select: { id: true, name: true } },
        enrollmentDocuments: {
          include: { requirement: { select: { id: true, name: true } } },
        },
      },
      orderBy: { createdAt: 'desc' }
    }),
    getAllBranchesScope(req.user.organizationId)
  ]);

  const mapped = enrollments.map((e: any) => {
    const cid = e.studyCenterId || e.studyCenter?.id || '';
    const resolvedBranch = (cid && allBranchesScope.centerBranchMap[cid]) || (e.studyCenter?.referredBy ? allBranchesScope.staffBranchMap[e.studyCenter.referredBy] : null);
    const branchName = resolvedBranch?.branchName || e.studyCenter?.branchName || null;
    const branchId = resolvedBranch?.branchId || null;
    return {
      ...e,
      documents: buildUnifiedEnrollmentDocuments(e),
      branchId,
      branchName,
      studyCenter: e.studyCenter ? { ...e.studyCenter, branchName: e.studyCenter.branchName || branchName, branchId } : e.studyCenter
    };
  });

  res.json({ success: true, count: mapped.length, data: mapped });
});

export const getActiveSessions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityId } = req.query;
  const where: any = {
    organizationId: req.user.organizationId,
    status: 'active'
  };
  if (universityId && universityId !== 'all') {
    where.universityId = universityId as string;
  }
  const sessions = await prisma.admissionSession.findMany({
    where,
    include: {
      university: { select: { id: true, name: true, code: true } }
    },
    orderBy: { name: 'asc' }
  });
  res.json({ success: true, count: sessions.length, data: sessions });
});

export const updateEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const {
    studentName: rawStudentName,
    studentEmail: rawStudentEmail,
    studentPhone,
    studentAddress: rawStudentAddress,
    programId,
    documents,
    checklistSubmissions,
    educationalDetails: rawEducationalDetails,
    sessionId,
    specialisation: rawSpecialisation,
    abcId: rawAbcId,
    debId: rawDebId,
    aadhaarNumber: rawAadhaarNumber,
    dob,
    gender: rawGender,
    religion: rawReligion,
    caste: rawCaste,
    fatherName: rawFatherName,
    motherName: rawMotherName,
    parentMobile,
    studentPhoto,
    admissionDate,
    pincode,
    alternativePhone,
    maritalStatus: rawMaritalStatus,
    currentlyWorking: rawCurrentlyWorking,
  } = req.body;

  const studentName = rawStudentName !== undefined ? toUpperText(rawStudentName) : undefined;
  const studentEmail = rawStudentEmail !== undefined && typeof rawStudentEmail === 'string' ? rawStudentEmail.trim().toLowerCase() : rawStudentEmail;
  const studentAddress = rawStudentAddress !== undefined ? toUpperText(rawStudentAddress) : undefined;
  const specialisation = rawSpecialisation !== undefined ? toUpperText(rawSpecialisation) : undefined;
  const abcId = rawAbcId !== undefined ? toUpperText(rawAbcId) : undefined;
  const debId = rawDebId !== undefined ? toUpperText(rawDebId) : undefined;
  const aadhaarNumber = rawAadhaarNumber !== undefined ? (rawAadhaarNumber ? String(rawAadhaarNumber).replace(/\D/g, '') : null) : undefined;
  const gender = rawGender !== undefined ? toUpperText(rawGender) : undefined;
  const religion = rawReligion !== undefined ? toUpperText(rawReligion) : undefined;
  const caste = rawCaste !== undefined ? toUpperText(rawCaste) : undefined;
  const fatherName = rawFatherName !== undefined ? toUpperText(rawFatherName) : undefined;
  const motherName = rawMotherName !== undefined ? toUpperText(rawMotherName) : undefined;
  const maritalStatus = rawMaritalStatus !== undefined ? toUpperText(rawMaritalStatus) : undefined;
  const currentlyWorking = rawCurrentlyWorking !== undefined ? toUpperText(rawCurrentlyWorking) : undefined;
  const educationalDetails = rawEducationalDetails !== undefined ? uppercaseEducationalDetails(rawEducationalDetails) : undefined;

  if (aadhaarNumber && !/^\d{12}$/.test(aadhaarNumber)) {
    res.status(400).json({ success: false, message: 'Aadhaar Number must be exactly 12 digits' });
    return;
  }
  const organizationId = req.user.organizationId;
  const studyCenterId = req.user.studyCenterId;

  if (!studyCenterId) {
    res.status(400).json({ success: false, message: 'No study center assigned to your account' });
    return;
  }

  const enrollment = await prisma.enrollment.findFirst({
    where: { id, studyCenterId }
  });

  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  if (enrollment.status !== 'rejected') {
    res.status(400).json({ success: false, message: 'Only rejected enrollments can be edited and re-submitted' });
    return;
  }

  if (abcId && !/^\d{12}$/.test(abcId)) {
    res.status(400).json({ success: false, message: 'ABC ID must be exactly 12 digits' });
    return;
  }
  if (debId && !/^\d{12}$/.test(debId)) {
    res.status(400).json({ success: false, message: 'DEB ID must be exactly 12 digits' });
    return;
  }

  // Form customisation validation
  const center = await prisma.studyCenter.findUnique({
    where: { id: studyCenterId }
  });
  if (center?.customEnrollmentFields) {
    const config = typeof center.customEnrollmentFields === 'string' 
      ? JSON.parse(center.customEnrollmentFields) 
      : center.customEnrollmentFields;
    if (config && typeof config === 'object' && !Array.isArray(config)) {
      const hasRequiredDocField = Object.entries(config).some(
        ([field, requirement]) => requirement === 'required' && field.startsWith('doc_')
      );
      const skipCenterDocChecks = hasRequiredDocField
        ? await programHasCategoryRequirements(programId || enrollment.programId)
        : false;
      const submittedChecklistReqNames =
        hasRequiredDocField && !skipCenterDocChecks
          ? await resolveSubmittedChecklistRequirementNames(req.body.checklistSubmissions, enrollment.id)
          : [];
      for (const [field, requirement] of Object.entries(config)) {
        if (requirement === 'required') {
          if (field.startsWith('doc_')) {
            if (skipCenterDocChecks) {
              continue;
            }
            const docMap: any = { doc_aadhaar: 'Aadhaar Card', doc_10th: '10th Certificate', doc_12th: '12th Certificate', doc_degree: 'Degree Certificate' };
            const reqName = docMap[field];
            const docs = req.body.documents || (enrollment as any).documents || [];
            const satisfiedByDocs = docs.some(
              (d: any) =>
                d.reqName === reqName ||
                d.name === reqName ||
                d.name === reqName.replace('Certificate', 'Marksheet') ||
                documentNamesMatch(d.reqName || d.name, reqName)
            );
            const satisfiedByChecklist = submittedChecklistReqNames.some((n) =>
              documentNamesMatch(n, reqName)
            );
            if (!satisfiedByDocs && !satisfiedByChecklist) {
              res.status(400).json({ success: false, message: `Document '${reqName}' is required by this center's configuration` });
              return;
            }
            continue;
          }
          const val = req.body[field] !== undefined ? req.body[field] : (enrollment as any)[field];
          if (val === undefined || val === null || String(val).trim() === '') {
            res.status(400).json({ success: false, message: `Field '${field}' is required by this center's configuration` });
            return;
          }
        }
      }
    }
  }

  let finalSessionId = sessionId || enrollment.sessionId;
  const targetProgramId = programId || enrollment.programId;

  // Check for duplicate email in same program+session (excluding this enrollment)
  const existing = await prisma.enrollment.findFirst({
    where: {
      studentEmail: studentEmail || enrollment.studentEmail,
      programId: targetProgramId,
      sessionId: finalSessionId,
      organizationId,
      id: { not: id }
    }
  });
  if (existing) {
    res.status(400).json({ success: false, message: 'An application with this email already exists for this program and session' });
    return;
  }

  let feeAmountToDeduct = 0;
  let computedTotalFeeOnUpdate: number | null = null;
  const prog = await prisma.program.findUnique({ where: { id: targetProgramId }, include: { university: true } });
  const isDirectIits = (prog?.university as any)?.category === 'direct_iits';
  const paymentMethod = enrollment.paymentMethod || 'installment';
  const spec = specialisation !== undefined ? specialisation : (enrollment.specialisation || null);
  const feeStructure = (isDirectIits || enrollment.totalFee === null || enrollment.totalFee === undefined)
    ? await resolveProgramFeeStructure(organizationId, targetProgramId, finalSessionId, spec)
    : null;

  if (feeStructure) {
    const serverFee = computeServerEnrollmentFee(feeStructure, paymentMethod);
    if (serverFee.totalFeeCalculated > 0) {
      computedTotalFeeOnUpdate = serverFee.totalFeeCalculated;
    }
    if (isDirectIits && serverFee.walletFeeAmount > 0) {
      feeAmountToDeduct = serverFee.walletFeeAmount;
    }
  }

  let updatedEnrollment;
  try {
    updatedEnrollment = await prisma.$transaction(async (tx) => {
      let chargedWallet = false;
      if (isDirectIits) {
        const existingPayment = await tx.enrollmentPayment.findFirst({
          where: { enrollmentId: id },
          select: { id: true },
        });
        if (!existingPayment) {
          if (!feeStructure) {
            throw new EnrollmentBusinessError('Fee structure not configured for this program');
          }
          if (feeAmountToDeduct > 0) {
            const wallet = await tx.studyCenterWallet.findUnique({ where: { studyCenterId } });
            const available = wallet?.balance || 0;
            if (!wallet || available < feeAmountToDeduct) {
              throw new EnrollmentBusinessError(
                `Insufficient wallet balance. Required: Rs ${feeAmountToDeduct.toLocaleString('en-IN')}, Available: Rs ${available.toLocaleString('en-IN')} for this enrollment.`
              );
            }
            await tx.studyCenterWallet.update({
              where: { id: wallet.id },
              data: { balance: { decrement: feeAmountToDeduct } }
            });
            await tx.enrollmentPayment.create({
              data: {
                enrollmentId: id,
                studyCenterId: studyCenterId,
                walletId: wallet.id,
                amount: feeAmountToDeduct
              }
            });
            chargedWallet = true;
          }
        }
      }

      if (enrollment.studentId && (studentName !== undefined || dob !== undefined || aadhaarNumber !== undefined)) {
        await tx.student.update({
          where: { id: enrollment.studentId },
          data: {
            ...(studentName !== undefined ? { name: studentName } : {}),
            ...(dob !== undefined ? { dob } : {}),
            ...(aadhaarNumber !== undefined ? { aadhaarNumber } : {}),
          },
        }).catch(() => {});
      }

      return await tx.enrollment.update({
        where: { id },
        data: {
          studentName: studentName !== undefined ? studentName : enrollment.studentName,
          studentEmail: studentEmail !== undefined ? studentEmail : enrollment.studentEmail,
          studentPhone: studentPhone !== undefined ? studentPhone : enrollment.studentPhone,
          studentAddress: studentAddress !== undefined ? studentAddress : enrollment.studentAddress,
          specialisation: specialisation !== undefined ? specialisation : enrollment.specialisation,
          abcId: abcId !== undefined ? abcId : enrollment.abcId,
          debId: debId !== undefined ? debId : enrollment.debId,
          aadhaarNumber: aadhaarNumber !== undefined ? aadhaarNumber : enrollment.aadhaarNumber,
          dob: dob !== undefined ? dob : enrollment.dob,
          gender: gender !== undefined ? gender : enrollment.gender,
          religion: religion !== undefined ? religion : enrollment.religion,
          caste: caste !== undefined ? caste : enrollment.caste,
          fatherName: fatherName !== undefined ? fatherName : enrollment.fatherName,
          motherName: motherName !== undefined ? motherName : enrollment.motherName,
          parentMobile: parentMobile !== undefined ? parentMobile : enrollment.parentMobile,
          studentPhoto: studentPhoto !== undefined ? studentPhoto : enrollment.studentPhoto,
          pincode: pincode !== undefined ? pincode : enrollment.pincode,
          alternativePhone: alternativePhone !== undefined ? alternativePhone : enrollment.alternativePhone,
          maritalStatus: maritalStatus !== undefined ? maritalStatus : enrollment.maritalStatus,
          currentlyWorking: currentlyWorking !== undefined ? currentlyWorking : enrollment.currentlyWorking,
          admissionDate: admissionDate !== undefined ? (admissionDate ? new Date(admissionDate) : null) : enrollment.admissionDate,
          programId: targetProgramId,
          sessionId: finalSessionId,
          status: 'pending_doc_review',
          departmentRemarks: null, // Clear remarks since it is re-submitted
          paymentType: chargedWallet ? 'wallet' : enrollment.paymentType,
          ...((enrollment.totalFee === null || enrollment.totalFee === undefined) && computedTotalFeeOnUpdate !== null
            ? { totalFee: computedTotalFeeOnUpdate }
            : {}),
          documents: documents ? (typeof documents === 'string' ? JSON.parse(documents) : documents) : enrollment.documents,
          educationalDetails: educationalDetails ? (typeof educationalDetails === 'string' ? JSON.parse(educationalDetails) : educationalDetails) : enrollment.educationalDetails,
        }
      });
    });
  } catch (error: any) {
    if (error instanceof EnrollmentBusinessError) {
      res.status(error.statusCode).json({ success: false, message: error.message });
      return;
    }
    console.error('[EnrollmentController] updateEnrollment failed:', error);
    res.status(400).json({ success: false, message: 'Failed to update enrollment' });
    return;
  }

  res.status(200).json({ success: true, data: updatedEnrollment });
});

export const processPaymentStage = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { paymentType, emiDetails, paymentProof } = req.body;

  const dbEnrollment = await prisma.enrollment.findUnique({
    where: { id },
    include: { program: { include: { university: true } } }
  });

  if (!dbEnrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  if (dbEnrollment.status !== 'payment_pending') {
    res.status(400).json({ success: false, message: 'Enrollment is not in payment pending stage' });
    return;
  }

  const category = (dbEnrollment.program.university as any).category || 'team_lease';

  if (paymentType === 'wallet') {
    // Determine fee using helper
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

    const addFees = Array.isArray(feeStructure.additionalFees) ? feeStructure.additionalFees : [];
    const nonGstFees = addFees.filter((f: any) => f.label !== 'GST');
    const additionalFeesTotal = nonGstFees.reduce((s: number, f: any) => s + f.amount, 0);

    let breakdowns = (feeStructure as any).feeBreakdown;
    if (typeof breakdowns === 'string') {
      try { breakdowns = JSON.parse(breakdowns); } catch (e) { breakdowns = []; }
    }

    let subtotal = 0;
    if (breakdowns && Array.isArray(breakdowns) && breakdowns.length > 0) {
      const b = breakdowns[0];
      // Per-installment additional fees (Sem 1 / Year 1)
      const semAdditionalFees = Array.isArray(b.additionalFees)
        ? b.additionalFees.reduce((sum: number, f: any) => sum + (Number(f.amount) || 0), 0)
        : 0;
      // University fee is internal only — student pays baseFee + examFee + installment-specific fees only
      // One-time additional fees (additionalFeesTotal) are NOT included in installment payments
      subtotal = Number(b.baseFee || 0) + Number(b.examFee || 0) + semAdditionalFees;
    } else {
      subtotal = Number(feeStructure.baseFee || 0) + Number((feeStructure as any).examFee || 0) + additionalFeesTotal;
    }

    const gstEntry = addFees.find((f: any) => f.label === 'GST');
    const gstAmount = gstEntry ? Math.round((subtotal * gstEntry.amount) / 100) : 0;
    const totalFee = (dbEnrollment as any).totalFee || (subtotal + gstAmount);

    await prisma.$transaction(async (tx) => {
      const wallet = await tx.studyCenterWallet.findUnique({
        where: { studyCenterId: dbEnrollment.studyCenterId }
      });

      if (!wallet || wallet.balance < totalFee) {
        throw new Error(`Insufficient wallet balance. Required: ₹${totalFee}`);
      }

      await tx.studyCenterWallet.update({
        where: { id: wallet.id },
        data: { balance: { decrement: totalFee } }
      });

      await tx.enrollmentPayment.create({
        data: {
          enrollmentId: dbEnrollment.id,
          studyCenterId: dbEnrollment.studyCenterId,
          walletId: wallet.id,
          amount: totalFee
        }
      });

      await tx.enrollment.update({
        where: { id },
        data: {
          status: 'pending_finance_review',
          paymentType: 'wallet'
        }
      });
    });

  } else if (category === 'premium') {
    await prisma.enrollment.update({
      where: { id },
      data: {
        status: 'pending_finance_review',
        paymentType: paymentType || 'direct_to_university',
        emiDetails: emiDetails || null,
        documents: paymentProof ? [
          ...(Array.isArray(dbEnrollment.documents) ? dbEnrollment.documents : []),
          { reqName: 'Payment Proof', url: paymentProof }
        ] : dbEnrollment.documents
      }
    });
  } else {
    res.status(400).json({ success: false, message: 'Invalid payment stage operation for this category' });
    return;
  }

  // Notify Finance admins about the enrollment payment ready for review
  try {
    const financeAdmins = await prisma.user.findMany({
      where: {
        organizationId: req.user.organizationId,
        role: { in: ['finance_admin', 'finance_sub_admin', 'finance'] as any }
      }
    });

    if (financeAdmins.length > 0) {
      await prisma.notification.createMany({
        data: financeAdmins.map(admin => ({
          organizationId: req.user.organizationId,
          userId: admin.id,
          title: '📄 Enrollment Fee Paid via Wallet',
          message: `Payment for ${dbEnrollment.studentName} (${dbEnrollment.program?.name || 'Program'}) has been submitted via wallet. Pending finance verification.`,
          type: 'general' as any,
          priority: 'high' as any,
          link: 'enrollments_finance'
        }))
      });
    }
  } catch (_e) {}

  res.json({ success: true, message: 'Payment stage completed' });
});

// --- DRAFTS ---

export const saveDraft = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id, ...data } = req.body;
  const organizationId = req.user.organizationId;
  const studyCenterId = req.user.studyCenterId;

  if (!studyCenterId) {
    res.status(400).json({ success: false, message: 'No study center assigned' });
    return;
  }

  if (id) {
    // Update existing draft
    const draft = await prisma.enrollmentDraft.updateMany({
      where: { id, studyCenterId, organizationId },
      data: { data },
    });
    if (draft.count === 0) {
      res.status(404).json({ success: false, message: 'Draft not found' });
      return;
    }
    res.json({ success: true, message: 'Draft updated successfully' });
  } else {
    // Create new draft
    const draft = await prisma.enrollmentDraft.create({
      data: {
        organizationId,
        studyCenterId,
        data,
      },
    });
    res.json({ success: true, message: 'Draft saved successfully', draftId: draft.id });
  }
});

export const getDrafts = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const role = req.user.role;
  const where: any = { organizationId };

  if (role === 'center_admin') {
    const studyCenterId = req.user.studyCenterId;
    if (!studyCenterId) {
      res.status(400).json({ success: false, message: 'No study center assigned' });
      return;
    }
    where.studyCenterId = studyCenterId;
  } else if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    where.studyCenterId = { in: scope.centerIds };
  } else if (['sales_admin', 'sales_sub_admin', 'bde', 'team_leader', 'sales'].includes(role)) {
    const [allUsers, allDesignations] = await Promise.all([
      prisma.user.findMany({
        where: { organizationId, status: { not: 'deleted' } },
        select: { id: true, reportingTo: true, designationId: true, branchId: true }
      }),
      prisma.designation.findMany({
        where: { organizationId, status: { not: 'deleted' } },
        select: { id: true, parentDesignationId: true }
      })
    ]);

    const visibleStaffIds = new Set<string>([req.user.id]);
    const queue = [req.user.id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const u of allUsers) {
        if (u.reportingTo === curr && !visibleStaffIds.has(u.id)) {
          visibleStaffIds.add(u.id);
          queue.push(u.id);
        }
      }
    }

    if (req.user.designationId) {
      const childDesigIds = new Set<string>();
      const dq = [req.user.designationId];
      while (dq.length > 0) {
        const cd = dq.shift()!;
        for (const d of allDesignations) {
          if (d.parentDesignationId === cd && !childDesigIds.has(d.id)) {
            childDesigIds.add(d.id);
            dq.push(d.id);
          }
        }
      }
      for (const u of allUsers) {
        if (u.designationId && childDesigIds.has(u.designationId)) {
          if (!req.user.branchId || !u.branchId || u.branchId === req.user.branchId) {
            visibleStaffIds.add(u.id);
          }
        }
      }
    }

    const staffList = Array.from(visibleStaffIds);
    const referredCenters = await prisma.studyCenter.findMany({
      where: { organizationId, referredBy: { in: staffList } },
      select: { id: true },
    });
    where.studyCenterId = { in: referredCenters.map((c: any) => c.id) };
  }

  const drafts = await prisma.enrollmentDraft.findMany({
    where,
    include: {
      studyCenter: {
        select: { id: true, name: true, code: true, branchName: true },
      },
    },
    orderBy: { updatedAt: 'desc' },
  });

  res.json({ success: true, data: drafts });
});

export const deleteDraft = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const studyCenterId = req.user.studyCenterId;

  const draft = await prisma.enrollmentDraft.deleteMany({
    where: { id, studyCenterId },
  });

  if (draft.count === 0) {
    res.status(404).json({ success: false, message: 'Draft not found' });
    return;
  }

  res.json({ success: true, message: 'Draft deleted' });
});
