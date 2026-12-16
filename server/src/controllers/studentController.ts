// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { buildUnifiedEnrollmentDocuments } from '../utils/academicQuestionsHelper.js';
import { getCanonicalStudentCounts } from '../utils/metricsCounter.js';
import { filterBreakdownsForMethod } from '../utils/feeStructureHelper.js';
import { getBranchScope, getBranchScopeByBranchId, getAllBranchesScope, isBranchScopedUser, intersectAllowedIds } from '../utils/branchScope.js';
import {
  normalizeAcademicAnswers,
  findMissingAcademicQuestions,
} from '../utils/academicQuestionsHelper.js';
import { checkSubAdminSection, resolveEffectiveBranchScope } from '../utils/teamPermissions.js';
import bcrypt from 'bcryptjs';
import { createNotification, broadcastNotification, getSalesChainForCenterOrEnrollment } from './notificationController.js';

export const getStudents = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  const andConditions: any[] = [];

  if (req.user.role === 'student') {
    where.email = req.user.email;
  } else if (req.user.role === 'center_admin') {
    const cid = req.user.studyCenterId || '';
    andConditions.push({
      OR: [
        { centerId: cid },
        { enrollments: { some: { studyCenterId: cid } } }
      ]
    });
  } else {
    if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'students'))) {
      res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
      return;
    }
    const effScope = await resolveEffectiveBranchScope(req.user);
    if (effScope) {
      const scope = effScope;
      andConditions.push({
        OR: [
          { centerId: { in: scope.centerIds } },
          { enrollments: { some: { studyCenterId: { in: scope.centerIds } } } }
        ]
      });
    } else if (req.query.branchId && req.query.branchId !== 'all') {
    const branchIds = String(req.query.branchId).split(',').map(b => b.trim()).filter(Boolean);
    const scopes = await Promise.all(
      branchIds.map(bId => getBranchScopeByBranchId(req.user.organizationId, bId))
    );
    const branchCenterIds = new Set<string>();
    for (const scope of scopes) {
      scope.centerIds.forEach(cid => branchCenterIds.add(cid));
    }
    const cids = Array.from(branchCenterIds);
      andConditions.push({
        OR: [
          { centerId: { in: cids } },
          { enrollments: { some: { studyCenterId: { in: cids } } } }
        ]
      });
    }
  }
  
  if (req.query.status && req.query.status !== 'all') {
    const statuses = String(req.query.status).split(',').map(s => s.trim()).filter(Boolean);
    const expandedStatuses: string[] = [];
    for (const s of statuses) {
      if (s === 'rejected') {
        expandedStatuses.push('rejected', 'rejected_by_university');
      } else {
        expandedStatuses.push(s);
      }
    }
    if (expandedStatuses.length === 1) {
      where.status = expandedStatuses[0];
    } else if (expandedStatuses.length > 1) {
      where.status = { in: expandedStatuses };
    }
  }
  if (req.query.centerId && req.query.centerId !== 'all' && req.user.role !== 'center_admin') {
    const cids = String(req.query.centerId).split(',').map(c => c.trim()).filter(Boolean);
    if (cids.length === 1) {
      andConditions.push({
        OR: [
          { centerId: cids[0] },
          { enrollments: { some: { studyCenterId: cids[0] } } }
        ]
      });
    } else if (cids.length > 1) {
      andConditions.push({
        OR: [
          { centerId: { in: cids } },
          { enrollments: { some: { studyCenterId: { in: cids } } } }
        ]
      });
    }
  }
  if (req.query.universityId && req.query.universityId !== 'all') {
    const uids = String(req.query.universityId).split(',').map(u => u.trim()).filter(Boolean);
    if (uids.length > 0) {
      andConditions.push({
        OR: [
          { program: { universityId: { in: uids } } },
          { enrollments: { some: { program: { universityId: { in: uids } } } } }
        ]
      });
    }
  }
  if (req.query.programId && req.query.programId !== 'all') {
    const pids = String(req.query.programId).split(',').map(p => p.trim()).filter(Boolean);
    if (pids.length === 1) {
      where.programId = pids[0];
    } else if (pids.length > 1) {
      where.programId = { in: pids };
    }
  }
  if (req.query.sessionId && req.query.sessionId !== 'all') {
    const sids = String(req.query.sessionId).split(',').map(s => s.trim()).filter(Boolean);
    if (sids.length > 0) {
      andConditions.push({
        OR: [
          { sessionId: { in: sids } },
          { enrollments: { some: { sessionId: { in: sids } } } }
        ]
      });
    }
  }
  if (req.query.search) {
    const search = req.query.search as string;
    andConditions.push({
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { enrollmentNo: { contains: search, mode: 'insensitive' } }
      ]
    });
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  // Batched status counts via groupBy (replaces 6 separate count queries) + paginated list
  const countWhere = { ...where };
  delete countWhere.status;

  const { page, limit, skip, take } = parsePagination(req.query as Record<string, unknown>);

  const [canonicalCounts, filteredTotal, students, allBranchesScope] = await Promise.all([
    getCanonicalStudentCounts(prisma, countWhere),
    prisma.student.count({ where }),
    prisma.student.findMany({
      where,
      skip,
      take,
      include: { 
        enrollments: {
          include: {
            session: {
              select: {
                id: true,
                name: true,
                startDate: true,
                endDate: true,
                university: { select: { id: true, name: true, code: true } }
              }
            },
            studentFeeReceipts: {
              orderBy: { receiptDate: 'desc' }
            },
            payment: true,
            program: {
              include: {
                programFeeStructure: true,
                feeStructure: true,
                university: true,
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
            enrollmentDocuments: {
              include: { requirement: { select: { id: true, name: true } } },
            },
          }
        },
        universityFeePayments: true,
        invoices: true,
        center: true,
        program: { include: { university: true, feeStructure: true, programFeeStructure: true } }
      },
      orderBy: { createdAt: 'desc' }
    }),
    getAllBranchesScope(req.user.organizationId)
  ]);

  const {
    total: totalCount,
    active: activeCount,
    pending: pendingCount,
    hold: holdCount,
    dropout: dropoutCount,
    rejected: rejectedCount,
  } = canonicalCounts;

  // Map center/program to centerId/programId for frontend object checks compatibility + attach branch info & university rejection/transfer metadata
  const mappedStudents = students.map((s) => {
    const cid = s.center?.id || s.centerId || s.enrollments?.[0]?.studyCenterId || '';
    const resolvedBranch = (cid && allBranchesScope.centerBranchMap[cid]) || null;
    const branchName = resolvedBranch?.branchName || s.center?.branchName || null;
    const branchId = resolvedBranch?.branchId || null;
    const enrichedCenter = s.center ? { ...s.center, branchName: s.center.branchName || branchName, branchId } : s.center;
    const reregObj = (typeof s.reregStatus === 'object' && s.reregStatus !== null) ? (s.reregStatus as any) : {};
    const universityRejection = reregObj.universityRejection || null;
    const universityChangeRequest = reregObj.universityChangeRequest || null;
    const unifiedEnrollments = Array.isArray(s.enrollments)
      ? s.enrollments.map((enr: any) => ({
          ...enr,
          documents: buildUnifiedEnrollmentDocuments(enr),
        }))
      : s.enrollments;
    return {
      ...s,
      enrollments: unifiedEnrollments,
      branchId,
      branchName,
      center: enrichedCenter,
      centerId: enrichedCenter,
      programId: s.program,
      universityRejection,
      universityChangeRequest,
      universityRejectionReason: universityRejection?.reason || null
    };
  });

  const pagination = buildPaginationMeta(filteredTotal, page, limit);
  res.status(200).json({ 
    success: true, 
    count: mappedStudents.length,
    ...pagination,
    pagination,
    counts: {
      total: totalCount,
      active: activeCount,
      pending: pendingCount,
      hold: holdCount,
      dropout: dropoutCount,
      rejected: rejectedCount
    },
    data: mappedStudents 
  });
});

export const getStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: { 
      enrollments: {
        include: {
          session: {
            select: { id: true, name: true, university: { select: { id: true, name: true, code: true } } }
          },
          studentFeeReceipts: {
            orderBy: { receiptDate: 'desc' }
          },
          program: {
            include: {
              programFeeStructure: true,
              university: true,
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
          enrollmentDocuments: {
            include: { requirement: { select: { id: true, name: true } } },
          },
        }
      },
      center: true,
      program: { include: { university: true } }
    }
  });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'students'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const stuDetailScope = await resolveEffectiveBranchScope(req.user);
  if (stuDetailScope) {
    const scope = stuDetailScope;
    const inBranch = scope.centerIds.includes(student.centerId) ||
      student.enrollments?.some((e: any) => scope.centerIds.includes(e.studyCenterId));
    if (!inBranch) {
      res.status(403).json({ success: false, message: 'Access denied: student not in your branch' });
      return;
    }
  }

  const reregObj = (typeof student.reregStatus === 'object' && student.reregStatus !== null) ? (student.reregStatus as any) : {};
  const unifiedEnrollments = Array.isArray(student.enrollments)
    ? student.enrollments.map((enr: any) => ({
        ...enr,
        documents: buildUnifiedEnrollmentDocuments(enr),
      }))
    : student.enrollments;
  const mappedStudent = {
    ...student,
    enrollments: unifiedEnrollments,
    centerId: student.center,
    programId: student.program,
    universityRejection: reregObj.universityRejection || null,
    universityChangeRequest: reregObj.universityChangeRequest || null,
    universityRejectionReason: reregObj.universityRejection?.reason || null
  };

  res.status(200).json({ success: true, data: mappedStudent });
});

export const createStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { firstName, lastName, name, enrollmentNo, centerId, email, programId } = req.body;
  const finalName = name || `${firstName || ''} ${lastName || ''}`.trim() || 'Unknown Student';
  const finalEnrollmentNo = enrollmentNo || `ENR-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  let finalCenterId = centerId;
  if (!finalCenterId || finalCenterId === 'null') {
    const center = await prisma.studyCenter.findFirst({ where: { organizationId: req.user.organizationId } });
    if (center) {
      finalCenterId = center.id;
    }
  }

  if (!email) {
    res.status(400).json({ success: false, message: 'Email is required' });
    return;
  }

  // Create User if not exists
  const normalizedEmail = email.trim().toLowerCase();
  let user = await prisma.user.findFirst({
    where: { email: { equals: normalizedEmail, mode: 'insensitive' } }
  });
  if (!user) {
    const rawPassword = 'password123';
    const hashedPassword = await bcrypt.hash(rawPassword, 10);
    const userId = `STD-${Date.now()}`;
    try {
      user = await prisma.user.create({
        data: {
          userId,
          email: normalizedEmail,
          password: hashedPassword,
          name: finalName,
          role: 'student',
          organizationId: req.user.organizationId,
          status: 'active'
        }
      });
    } catch {
      user = await prisma.user.findFirst({
        where: { email: { equals: normalizedEmail, mode: 'insensitive' } }
      });
    }
  }

  // Check if Student already exists
  const existingStudent = await prisma.student.findUnique({ where: { email } });
  if (existingStudent) {
    res.status(400).json({ success: false, message: 'A student with this email already exists' });
    return;
  }

  let finalProgramId = programId;
  if (!finalProgramId || finalProgramId === 'null') {
    const firstProg = await prisma.program.findFirst({ where: { organizationId: req.user.organizationId } });
    if (firstProg) finalProgramId = firstProg.id;
  }

  const allowedFields = ['sessionId', 'status', 'joinDate', 'enrolledAt', 'reregStatus', 'referredBy', 'phone', 'address', 'gender', 'dob', 'religion', 'caste', 'maritalStatus', 'currentlyWorking'];
  const dbData: any = {
    name: finalName,
    enrollmentNo: finalEnrollmentNo,
    organization: { connect: { id: req.user.organizationId } },
    center: { connect: { id: finalCenterId } },
    user: { connect: { email: email } }
  };

  if (finalProgramId) {
    dbData.program = { connect: { id: finalProgramId } };
  }

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) dbData[field] = req.body[field];
  }

  const student = await prisma.student.create({
    data: dbData
  });
  res.status(201).json({ success: true, data: { ...student, _id: student.id } });
});

export const updateStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  const studentExists = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: { enrollments: { select: { id: true } } }
  });
  if (!studentExists) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    if (!scope.centerIds.includes(studentExists.centerId)) {
      res.status(403).json({ success: false, message: 'Access denied: student not in your branch' });
      return;
    }
  }

  const body = req.body || {};
  const toUpperOrNull = (val: any) => {
    if (val === undefined) return undefined;
    const s = String(val ?? '').trim();
    return s ? s.toUpperCase() : null;
  };
  const toTrimOrNull = (val: any) => {
    if (val === undefined) return undefined;
    const s = String(val ?? '').trim();
    return s ? s : null;
  };

  // Validate Aadhaar if provided and non-empty
  if (body.aadhaarNumber !== undefined && String(body.aadhaarNumber ?? '').trim() !== '') {
    const cleanedAadhaar = String(body.aadhaarNumber).replace(/\D/g, '');
    if (!/^\d{12}$/.test(cleanedAadhaar)) {
      res.status(400).json({ success: false, message: 'Aadhaar Number must be exactly 12 digits' });
      return;
    }
    body.aadhaarNumber = cleanedAadhaar;
  }

  // Validate Admission Session belongs to the student's effective program's university
  const requestedSessionId = body.sessionId !== undefined ? toTrimOrNull(body.sessionId) : undefined;
  if (requestedSessionId) {
    const sessionRecord = await prisma.admissionSession.findUnique({
      where: { id: requestedSessionId },
      select: {
        id: true,
        universityId: true,
        program: { select: { universityId: true } },
      },
    });
    if (!sessionRecord) {
      res.status(400).json({ success: false, message: 'Admission session not found' });
      return;
    }
    const effectiveProgramId =
      body.programId !== undefined && String(body.programId).trim()
        ? String(body.programId).trim()
        : studentExists.programId;
    const programRecord = effectiveProgramId
      ? await prisma.program.findUnique({
          where: { id: effectiveProgramId },
          select: { universityId: true },
        })
      : null;
    const sessionUniversityId = sessionRecord.universityId || sessionRecord.program?.universityId || null;
    const programUniversityId = programRecord?.universityId || null;
    if (sessionUniversityId && programUniversityId && sessionUniversityId !== programUniversityId) {
      res.status(400).json({
        success: false,
        message: "Selected session does not belong to the student's university",
      });
      return;
    }
  }

  const studentData: any = {};
  const enrollmentData: any = {};

  if (body.name !== undefined) {
    const cleanName = String(body.name ?? '').trim().toUpperCase();
    if (cleanName) {
      studentData.name = cleanName;
      enrollmentData.studentName = cleanName;
    }
  }
  if (body.phone !== undefined) {
    const cleanPhone = String(body.phone ?? '').trim();
    if (cleanPhone) {
      studentData.phone = cleanPhone;
      enrollmentData.studentPhone = cleanPhone;
    }
  }
  if (body.address !== undefined) {
    const cleanAddr = String(body.address ?? '').trim().toUpperCase();
    studentData.address = cleanAddr;
    enrollmentData.studentAddress = cleanAddr;
  }
  if (body.enrollmentNo !== undefined) {
    const cleanEnr = String(body.enrollmentNo ?? '').trim().toUpperCase();
    if (cleanEnr) {
      studentData.enrollmentNo = cleanEnr;
    }
  }
  if (body.uniEnrollmentNumber !== undefined) {
    const val = toUpperOrNull(body.uniEnrollmentNumber);
    studentData.uniEnrollmentNumber = val;
    enrollmentData.uniEnrollmentNumber = val;
  }
  if (body.programId !== undefined && String(body.programId).trim()) {
    studentData.programId = String(body.programId).trim();
    enrollmentData.programId = String(body.programId).trim();
  }
  if (body.centerId !== undefined && String(body.centerId).trim()) {
    studentData.centerId = String(body.centerId).trim();
    enrollmentData.studyCenterId = String(body.centerId).trim();
  }
  if (body.sessionId !== undefined) {
    const val = toTrimOrNull(body.sessionId);
    studentData.sessionId = val;
    if (val) enrollmentData.sessionId = val;
  }
  if (body.specialisation !== undefined) {
    const val = toUpperOrNull(body.specialisation);
    studentData.specialisation = val;
    enrollmentData.specialisation = val;
  }
  if (body.abcId !== undefined) {
    const val = toUpperOrNull(body.abcId);
    studentData.abcId = val;
    enrollmentData.abcId = val;
  }
  if (body.debId !== undefined) {
    const val = toUpperOrNull(body.debId);
    studentData.debId = val;
    enrollmentData.debId = val;
  }
  if (body.aadhaarNumber !== undefined) {
    const val = toTrimOrNull(body.aadhaarNumber);
    studentData.aadhaarNumber = val;
    enrollmentData.aadhaarNumber = val;
  }
  if (body.dob !== undefined) {
    const val = toTrimOrNull(body.dob);
    studentData.dob = val;
    enrollmentData.dob = val;
  }
  if (body.gender !== undefined) {
    const val = toTrimOrNull(body.gender);
    studentData.gender = val;
    enrollmentData.gender = val;
  }
  if (body.religion !== undefined) {
    const val = toUpperOrNull(body.religion);
    studentData.religion = val;
    enrollmentData.religion = val;
  }
  if (body.caste !== undefined) {
    const val = toUpperOrNull(body.caste);
    studentData.caste = val;
    enrollmentData.caste = val;
  }
  if (body.fatherName !== undefined) {
    const val = toUpperOrNull(body.fatherName);
    studentData.fatherName = val;
    enrollmentData.fatherName = val;
  }
  if (body.motherName !== undefined) {
    const val = toUpperOrNull(body.motherName);
    studentData.motherName = val;
    enrollmentData.motherName = val;
  }
  if (body.parentMobile !== undefined) {
    const val = toTrimOrNull(body.parentMobile);
    studentData.parentMobile = val;
    enrollmentData.parentMobile = val;
  }
  if (body.pincode !== undefined) {
    const val = toTrimOrNull(body.pincode);
    studentData.pincode = val;
    enrollmentData.pincode = val;
  }
  if (body.alternativePhone !== undefined) {
    const val = toTrimOrNull(body.alternativePhone);
    studentData.alternativePhone = val;
    enrollmentData.alternativePhone = val;
  }
  if (body.maritalStatus !== undefined) {
    const val = toTrimOrNull(body.maritalStatus);
    studentData.maritalStatus = val;
    enrollmentData.maritalStatus = val;
  }
  if (body.currentlyWorking !== undefined) {
    const val = toTrimOrNull(body.currentlyWorking);
    studentData.currentlyWorking = val;
    enrollmentData.currentlyWorking = val;
  }
  if (body.status !== undefined && String(body.status).trim()) {
    studentData.status = String(body.status).trim();
  }

  // Handle email change safely (Student.email references User.email)
  let newEmail: string | undefined;
  if (body.email !== undefined) {
    const cleanedEmail = String(body.email ?? '').trim().toLowerCase();
    if (cleanedEmail && cleanedEmail !== studentExists.email.toLowerCase()) {
      const existingUser = await prisma.user.findUnique({ where: { email: cleanedEmail } });
      if (existingUser) {
        res.status(400).json({ success: false, message: 'Email is already in use by another user account' });
        return;
      }
      const existingStudent = await prisma.student.findUnique({ where: { email: cleanedEmail } });
      if (existingStudent && existingStudent.id !== studentExists.id) {
        res.status(400).json({ success: false, message: 'Email is already in use by another student' });
        return;
      }
      newEmail = cleanedEmail;
      enrollmentData.studentEmail = cleanedEmail;
    }
  }

  const student = await prisma.$transaction(async (tx) => {
    // Sync linked User record (email change cascades to Student.email via FK ON UPDATE CASCADE)
    const userUpdates: any = {};
    if (newEmail) userUpdates.email = newEmail;
    if (studentData.name) userUpdates.name = studentData.name;
    if (studentData.phone) userUpdates.phone = studentData.phone;

    if (Object.keys(userUpdates).length > 0) {
      const linkedUser = await tx.user.findUnique({ where: { email: studentExists.email } });
      if (linkedUser) {
        await tx.user.update({
          where: { id: linkedUser.id },
          data: userUpdates
        });
      } else if (newEmail) {
        studentData.email = newEmail;
      }
    }

    const updated = await tx.student.update({
      where: { id: req.params.id },
      data: studentData
    });

    // Sync matching fields to linked Enrollment record(s)
    if (Object.keys(enrollmentData).length > 0) {
      await tx.enrollment.updateMany({
        where: { studentId: req.params.id },
        data: enrollmentData
      });
    }

    // If enrollmentNo changed and student has a single enrollment, sync enrollmentNumber if unique
    if (studentData.enrollmentNo && studentData.enrollmentNo !== studentExists.enrollmentNo && studentExists.enrollments.length === 1) {
      const conflict = await tx.enrollment.findUnique({ where: { enrollmentNumber: studentData.enrollmentNo } });
      if (!conflict) {
        await tx.enrollment.update({
          where: { id: studentExists.enrollments[0].id },
          data: { enrollmentNumber: studentData.enrollmentNo }
        });
      }
    }

    return updated;
  });

  res.status(200).json({ success: true, data: student });
});

export const deleteStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  const studentExists = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      enrollments: { select: { id: true } },
      invoices: { select: { id: true } }
    }
  });

  if (!studentExists) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  const enrollmentIds = studentExists.enrollments.map(e => e.id);
  const invoiceIds = studentExists.invoices.map(i => i.id);

  await prisma.$transaction(async (tx) => {
    // 1. Delete university fee payments
    await tx.universityFeePayment.deleteMany({
      where: {
        OR: [
          { studentId: req.params.id },
          ...(enrollmentIds.length > 0 ? [{ enrollmentId: { in: enrollmentIds } }] : [])
        ]
      }
    });

    // 2. Delete student status requests & marks & exam submissions
    await tx.studentStatusRequest.deleteMany({ where: { studentId: req.params.id } });
    await tx.internalMark.deleteMany({ where: { studentId: req.params.id } });
    await tx.examSubmission.deleteMany({ where: { studentId: req.params.id } });

    // 3. Delete invoices and payments
    if (invoiceIds.length > 0) {
      await tx.paymentEntry.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
      await tx.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    }

    // 4. Delete enrollments and their child records
    if (enrollmentIds.length > 0) {
      await tx.commissionIn.deleteMany({ where: { enrollmentId: { in: enrollmentIds } } });
      await tx.studentFeeReceipt.deleteMany({ where: { enrollmentId: { in: enrollmentIds } } });
      await tx.enrollmentPayment.deleteMany({ where: { enrollmentId: { in: enrollmentIds } } });
      await tx.enrollment.deleteMany({ where: { id: { in: enrollmentIds } } });
    }

    // 5. Delete the student
    await tx.student.delete({ where: { id: req.params.id } });

    // 6. Delete user account if it is a student role
    if (studentExists.email) {
      const user = await tx.user.findUnique({ where: { email: studentExists.email } });
      if (user && (user.role === 'student' || user.role === 'STUDENT')) {
        await tx.user.delete({ where: { id: user.id } });
      }
    }
  });

  res.status(200).json({ success: true, data: {} });
});

export const approveStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  const studentExists = await prisma.student.findUnique({ where: { id: req.params.id } });
  if (!studentExists) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const student = await prisma.student.update({
    where: { id: req.params.id },
    data: { status: 'active' as any }
  });
  res.status(200).json({ success: true, data: student });
});

export const bulkImportStudents = asyncHandler(async (req: AuthRequest, res: Response) => {
  res.status(200).json({ success: true, message: 'Bulk import logic not implemented' });
});

export const getInternalMarks = asyncHandler(async (req: AuthRequest, res: Response) => {
  const marks = await prisma.internalMark.findMany({
    where: { organizationId: req.user.organizationId },
    include: { student: { select: { name: true } } },
    orderBy: { createdAt: 'desc' }
  });
  res.status(200).json({ success: true, data: marks });
});

export const getInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const mark = await prisma.internalMark.findUnique({
    where: { id: req.params.id },
    include: { student: { select: { name: true } } }
  });
  if (!mark) {
    res.status(404).json({ success: false, message: 'Internal mark not found' });
    return;
  }
  res.status(200).json({ success: true, data: mark });
});

export const createInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const mark = await prisma.internalMark.create({
    data: {
      ...req.body,
      organizationId: req.user.organizationId,
      enteredBy: req.user.id
    }
  });
  res.status(201).json({ success: true, data: mark });
});

export const updateInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const markExists = await prisma.internalMark.findUnique({ where: { id: req.params.id } });
  if (!markExists) {
    res.status(404).json({ success: false, message: 'Internal mark not found' });
    return;
  }
  const mark = await prisma.internalMark.update({
    where: { id: req.params.id },
    data: req.body
  });
  res.status(200).json({ success: true, data: mark });
});

export const deleteInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const markExists = await prisma.internalMark.findUnique({ where: { id: req.params.id } });
  if (!markExists) {
    res.status(404).json({ success: false, message: 'Internal mark not found' });
    return;
  }
  await prisma.internalMark.delete({ where: { id: req.params.id } });
  res.status(200).json({ success: true, data: {} });
});

export const getStudentInstallments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      program: true,
      invoices: true,
      enrollments: true
    }
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (req.user.role !== 'superadmin' && student.organizationId !== req.user.organizationId) {
    res.status(403).json({ success: false, message: 'Access denied: student belongs to another organization' });
    return;
  }

  if (req.user.role === 'center_admin' && req.user.studyCenterId) {
    const inCenter =
      student.centerId === req.user.studyCenterId ||
      (student.enrollments || []).some((e: any) => e.studyCenterId === req.user.studyCenterId);
    if (!inCenter) {
      res.status(403).json({ success: false, message: 'Access denied: student is outside your study center' });
      return;
    }
  } else {
    if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'students'))) {
      res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
      return;
    }
    const instScope = await resolveEffectiveBranchScope(req.user);
    if (instScope) {
      const scope = instScope;
      const inBranch =
        scope.centerIds.includes(student.centerId) ||
        (student.enrollments || []).some((e: any) => scope.centerIds.includes(e.studyCenterId));
      if (!inBranch) {
        res.status(403).json({ success: false, message: 'Access denied: student is outside your branch' });
        return;
      }
    }
  }

  // Fallback to enrollment sessionId if student sessionId is null
  const sessionId = student.sessionId || student.enrollments?.[0]?.sessionId || null;

  // Find all candidate fee structures matching program or university
  const candidates = await prisma.programFeeStructure.findMany({
    where: {
      organizationId: req.user.organizationId,
      OR: [
        { programId: student.programId },
        { universityId: student.program.universityId, level: 'university' }
      ]
    }
  });

  // Rank candidate fee structures in memory:
  // 1. Program-level and exact session match -> 100
  // 2. Program-level and standard/null session match -> 80
  // 3. Program-level and any other session match -> 60
  // 4. University-level and exact session match -> 40
  // 5. University-level and standard/null session match -> 20
  // 6. University-level and other session match -> 10
  const sorted = candidates.map(c => {
    let score = 0;
    if (c.level === 'program' && c.programId === student.programId) {
      if (c.admissionSessionId === sessionId) score = 100;
      else if (c.admissionSessionId === null) score = 80;
      else score = 60;
    } else if (c.level === 'university' && c.universityId === student.program.universityId) {
      if (c.admissionSessionId === sessionId) score = 40;
      else if (c.admissionSessionId === null) score = 20;
      else score = 10;
    }
    return { c, score };
  }).sort((a, b) => b.score - a.score);

  const feeStructure = sorted[0]?.c;

  if (!feeStructure) {
    res.status(200).json({ success: true, installments: [] });
    return;
  }

  const billingCycle = feeStructure.billingCycle;
  const durationInMonths = student.program.duration || 12;

  let totalCycles = 1;
  let cycleLabel = 'Installment';

  if (billingCycle === 'per_semester') {
    totalCycles = Math.ceil(durationInMonths / 6);
    cycleLabel = 'Semester';
  } else if (billingCycle === 'per_year' || billingCycle === 'yearly') {
    totalCycles = Math.ceil(durationInMonths / 12);
    cycleLabel = 'Year';
  }

  const installments = [];
  const invoices = student.invoices || [];

  const addFees = Array.isArray(feeStructure.additionalFees) ? feeStructure.additionalFees : [];
  const nonGstFees = addFees.filter((f: any) => f.label !== 'GST');
  const additionalFeesTotal = nonGstFees.reduce((s: number, f: any) => s + f.amount, 0);

  const enrollment = student.enrollments?.[0];
  const isFullPayment = enrollment?.paymentMethod === 'full_payment';

  if (isFullPayment) {
    const name = 'Full Payment (One-Time)';
    const matchingInvoice = invoices.find((inv: any) => {
      const items = Array.isArray(inv.items) ? inv.items : JSON.parse(typeof inv.items === 'string' ? inv.items : '[]');
      return items.some((item: any) => item.description?.toLowerCase().includes(name.toLowerCase()));
    });

    let status = 'upcoming';
    let paidAt = null;
    let dueDate = new Date(student.enrolledAt || student.createdAt);

    if (matchingInvoice) {
      if (matchingInvoice.status === 'paid') {
        status = 'paid';
        paidAt = matchingInvoice.paidAt || matchingInvoice.updatedAt;
      } else {
        status = 'unpaid';
        dueDate = matchingInvoice.dueDate || dueDate;
      }
    } else if (student.enrolledAt) {
      status = 'paid';
      paidAt = student.enrolledAt;
    }

    let fullAmount = enrollment.totalFee || Number((feeStructure as any).fullProgramFee || 0);

    installments.push({
      name,
      amount: fullAmount,
      status,
      dueDate,
      paidAt,
      invoiceId: matchingInvoice?.id
    });

    res.status(200).json({ success: true, installments });
    return;
  }

  // Parse feeBreakdown from fee structure
  let breakdownArray: any[] = [];
  if (feeStructure.feeBreakdown) {
    if (typeof feeStructure.feeBreakdown === 'string') {
      try { breakdownArray = JSON.parse(feeStructure.feeBreakdown); } catch (e) {}
    } else if (Array.isArray(feeStructure.feeBreakdown)) {
      breakdownArray = feeStructure.feeBreakdown;
    }
  }

  const enrollmentMethod = enrollment?.paymentMethod || 'installment';
  if (enrollmentMethod === 'semester') {
    const semBlocks = breakdownArray.filter(b => b.installmentType === 'semester');
    if (semBlocks.length > 0) breakdownArray = semBlocks;
    cycleLabel = 'Semester';
  } else {
    // 'yearly' or 'installment'
    const yearBlocks = breakdownArray.filter(b => b.installmentType === 'year');
    if (yearBlocks.length > 0) breakdownArray = yearBlocks;
    if (billingCycle === 'per_semester' && yearBlocks.length === 0) {
      cycleLabel = 'Semester';
    } else {
      cycleLabel = 'Year';
    }
  }

  // If breakdown is properly configured, use it
  if (breakdownArray.length > 0) {
    totalCycles = breakdownArray.length;
    for (let i = 0; i < totalCycles; i++) {
      const b = breakdownArray[i];
      const name = `${cycleLabel} ${b.year || i + 1}`;
      
      const matchingInvoice = invoices.find((inv: any) => {
        const items = Array.isArray(inv.items) ? inv.items : JSON.parse(typeof inv.items === 'string' ? inv.items : '[]');
        return items.some((item: any) => item.description?.toLowerCase().includes(name.toLowerCase()));
      });

      let status = 'upcoming';
      let paidAt = null;
      let dueDate = new Date(student.createdAt);
      
      if (b.dueDate) {
        dueDate = new Date(b.dueDate);
      } else {
        if (i === 0) dueDate = new Date(student.enrolledAt || student.createdAt);
        else {
          if (cycleLabel === 'Semester') dueDate.setMonth(dueDate.getMonth() + i * 6);
          else dueDate.setFullYear(dueDate.getFullYear() + i);
        }
      }

      if (matchingInvoice) {
        if (matchingInvoice.status === 'paid') {
          status = 'paid';
          paidAt = matchingInvoice.paidAt || matchingInvoice.updatedAt;
        } else {
          status = 'unpaid';
          dueDate = matchingInvoice.dueDate || dueDate;
        }
      } else if (i === 0 && student.enrolledAt) {
        status = 'paid';
        paidAt = student.enrolledAt;
      }

      if (student.status === 'dropout' && status !== 'paid') {
        continue;
      }

      // University fee is a sub-component of tuition (internal only). Student pays baseFee + examFee.
      let totalAmount = Number(b.baseFee || 0) + Number(b.examFee || 0);
      
      if (Array.isArray(b.additionalFees)) {
        totalAmount += b.additionalFees.reduce((s: number, f: any) => s + (Number(f.amount) || 0), 0);
      }

      const gstEntry = addFees.find((f: any) => f.label === 'GST');
      if (gstEntry) {
        totalAmount += Math.round((totalAmount * gstEntry.amount) / 100);
      }

      installments.push({
        name,
        amount: totalAmount,
        status,
        dueDate,
        paidAt,
        invoiceId: matchingInvoice?.id
      });
    }
  } else {
    // Fallback if no breakdown configured
    const baseFee = feeStructure.baseFee;
    // University fee is internal only — student pays baseFee only
    let fallbackAmount = baseFee + additionalFeesTotal;
    const gstEntry = addFees.find((f: any) => f.label === 'GST');
    if (gstEntry) {
      fallbackAmount += Math.round((fallbackAmount * gstEntry.amount) / 100);
    }

    installments.push({
      name: `${cycleLabel} 1`,
      amount: fallbackAmount,
      status: 'paid',
      dueDate: student.enrolledAt || student.createdAt,
      paidAt: student.enrolledAt || student.createdAt
    });

    for (let i = 2; i <= totalCycles; i++) {
      const name = `${cycleLabel} ${i}`;
      const matchingInvoice = invoices.find((inv: any) => {
        const items = Array.isArray(inv.items) ? inv.items : JSON.parse(typeof inv.items === 'string' ? inv.items : '[]');
        return items.some((item: any) => item.description?.toLowerCase().includes(name.toLowerCase()));
      });

      let status = 'upcoming';
      let paidAt = null;
      let dueDate = new Date(student.createdAt);

      if (cycleLabel === 'Semester') {
        dueDate.setMonth(dueDate.getMonth() + (i - 1) * 6);
      } else {
        dueDate.setFullYear(dueDate.getFullYear() + (i - 1));
      }

      if (matchingInvoice) {
        if (matchingInvoice.status === 'paid') {
          status = 'paid';
          paidAt = matchingInvoice.paidAt || matchingInvoice.updatedAt;
        } else {
          status = 'unpaid';
          dueDate = matchingInvoice.dueDate || dueDate;
        }
      }

      if (student.status === 'dropout' && status !== 'paid') {
        continue;
      }

      let fallbackAmount = baseFee;
      if (gstEntry) {
        fallbackAmount += Math.round((fallbackAmount * gstEntry.amount) / 100);
      }

      installments.push({
        name,
        amount: fallbackAmount,
        status,
        dueDate,
        paidAt,
        invoiceId: matchingInvoice?.id
      });
    }
  }

  res.status(200).json({ success: true, installments });
});

export const payStudentInstallment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { installmentName, amount } = req.body;
  const numAmount = Number(amount);
  if (!numAmount || numAmount <= 0) {
    res.status(400).json({ success: false, message: 'Invalid payment amount' });
    return;
  }

  const student = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      program: { include: { university: true, programFeeStructure: true } },
      enrollments: true,
      center: true
    }
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  // Resolve study center
  const centerId = req.user.studyCenterId || (req.user as any).centerId || req.user.studyCenter?.id || student.centerId;
  if (!centerId) {
    res.status(400).json({ success: false, message: 'Study center could not be identified' });
    return;
  }

  const uniCategory = (student.program?.university as any)?.category;
  // NO_WALLET_CATEGORIES: ONLY 'team_lease' is direct-to-university without wallet deduction.
  // 'direct_iits', 'premium', or universities without a category are WALLET universities.
  const isNoWallet = uniCategory === 'team_lease';

  // Find or initialize center wallet
  let wallet = await prisma.studyCenterWallet.findUnique({
    where: { studyCenterId: centerId }
  });
  if (!wallet && !isNoWallet) {
    wallet = await prisma.studyCenterWallet.create({
      data: {
        organizationId: req.user.organizationId,
        studyCenterId: centerId,
        balance: 0
      }
    });
  }

  if (!isNoWallet) {
    if (!wallet || wallet.balance < numAmount) {
      res.status(400).json({
        success: false,
        message: `Insufficient wallet balance. Required: ₹${numAmount.toLocaleString('en-IN')}, Available: ₹${(wallet?.balance || 0).toLocaleString('en-IN')}. Please top up your wallet first.`
      });
      return;
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    // 1. Deduct wallet for wallet universities
    if (!isNoWallet && wallet) {
      await tx.studyCenterWallet.update({
        where: { id: wallet.id },
        data: { balance: { decrement: numAmount } }
      });
    }

    // 2. Create Invoice for the center/student
    const invoiceNo = `INV-ADV-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const invoice = await tx.invoice.create({
      data: {
        organizationId: req.user.organizationId,
        centerId: centerId,
        studentId: student.id,
        invoiceNo,
        amount: numAmount,
        tax: 0,
        total: numAmount,
        status: 'paid',
        dueDate: new Date(),
        paidAt: new Date(),
        items: [{
          description: `Advance Fee for ${installmentName} (${student.program?.name || 'Program'})`,
          quantity: 1,
          rate: numAmount,
          amount: numAmount
        }]
      }
    });

    // 3. Create PaymentEntry
    await tx.paymentEntry.create({
      data: {
        organizationId: req.user.organizationId,
        invoiceId: invoice.id,
        amount: numAmount,
        method: isNoWallet ? 'direct_to_university' : 'wallet_debit',
        receivedBy: req.user.id,
        notes: isNoWallet
          ? `Student paid directly to the university - ${installmentName}`
          : `Advance paid by study center from wallet for student ${student.name} - ${installmentName}`
      }
    });

    // 4. Create StudentFeeReceipt so it reflects in the Student Payment Log and statement
    const enrollment = student.enrollments && student.enrollments.length > 0 ? student.enrollments[0] : null;
    if (enrollment) {
      await tx.studentFeeReceipt.create({
        data: {
          organizationId: req.user.organizationId,
          enrollmentId: enrollment.id,
          amount: numAmount,
          receiptDate: new Date(),
          paymentMode: isNoWallet ? 'Direct to University' : 'Wallet',
          remarks: `Installment Paid: ${installmentName}`,
          referenceNo: invoiceNo,
          recordedBy: req.user.id
        }
      });

      // 5. Reach Finance for approval: Unlock or create UniversityFeePayment with status: 'pending'
      let uniFeeAmount = numAmount;
      if (student.program?.programFeeStructure) {
        const pfs = student.program.programFeeStructure as any[];
        const feeStructure = pfs.find((f: any) => f.admissionSessionId === enrollment.sessionId && f.specialisation === enrollment.specialisation) ||
               pfs.find((f: any) => !f.admissionSessionId && f.specialisation === enrollment.specialisation) ||
               pfs.find((f: any) => f.admissionSessionId === enrollment.sessionId && !f.specialisation) ||
               pfs.find((f: any) => !f.admissionSessionId && !f.specialisation) ||
               pfs[0];

        if (feeStructure && feeStructure.feeBreakdown) {
          const rawBreakdown = typeof feeStructure.feeBreakdown === 'string'
            ? (() => { try { return JSON.parse(feeStructure.feeBreakdown); } catch { return []; } })()
            : (feeStructure.feeBreakdown as any[]);
          const invoiceMethod = /semester|sem\b/i.test(installmentName)
            ? 'semester'
            : (/year/i.test(installmentName) ? 'yearly' : enrollment.paymentMethod);
          const breakdown = filterBreakdownsForMethod(rawBreakdown, invoiceMethod, feeStructure.billingCycle).blocks;
          const match = installmentName.match(/\d+/);
          if (match && breakdown.length > 0) {
            const index = parseInt(match[0], 10) - 1;
            if (index >= 0 && index < breakdown.length) {
              const b = breakdown[index];
              if (b.universityFee) uniFeeAmount = Number(b.universityFee);
            }
          }
        }
      }

      const existingUniPayment = await tx.universityFeePayment.findFirst({
        where: {
          studentId: student.id,
          enrollmentId: enrollment.id,
          semesterOrYear: { contains: installmentName, mode: 'insensitive' }
        }
      });

      if (existingUniPayment) {
        await tx.universityFeePayment.update({
          where: { id: existingUniPayment.id },
          data: {
            status: 'pending',
            amount: uniFeeAmount > 0 ? uniFeeAmount : existingUniPayment.amount
          }
        });
      } else {
        await tx.universityFeePayment.create({
          data: {
            organizationId: req.user.organizationId,
            studentId: student.id,
            enrollmentId: enrollment.id,
            semesterOrYear: installmentName,
            amount: uniFeeAmount,
            status: 'pending'
          }
        });
      }

      // Notify Finance admins about the advance payment awaiting verification/approval
      const financeAdmins = await tx.user.findMany({
        where: {
          organizationId: req.user.organizationId,
          role: { in: ['finance_admin', 'finance_sub_admin', 'finance'] as any }
        }
      });

      if (financeAdmins.length > 0) {
        await tx.notification.createMany({
          data: financeAdmins.map(admin => ({
            organizationId: req.user.organizationId,
            userId: admin.id,
            title: '💳 University Fee Advance Paid',
            message: `Study center has paid ₹${numAmount.toLocaleString('en-IN')} in advance for ${student.name} (${installmentName}). University fee is awaiting finance review/approval.`,
            type: 'general' as any,
            priority: 'high' as any,
            link: 'university_fees'
          }))
        });
      }

      // 5. Update CommissionIn if applicable
      let commToAdd = 0;
      if (student.program.programFeeStructure) {
        const pfs = student.program.programFeeStructure as any[];
        const feeStructure = pfs.find((f: any) => f.admissionSessionId === enrollment.sessionId && f.specialisation === enrollment.specialisation) ||
               pfs.find((f: any) => !f.admissionSessionId && f.specialisation === enrollment.specialisation) ||
               pfs.find((f: any) => f.admissionSessionId === enrollment.sessionId && !f.specialisation) ||
               pfs.find((f: any) => !f.admissionSessionId && !f.specialisation) ||
               pfs[0];

        if (feeStructure && feeStructure.feeBreakdown) {
          const rawBreakdown = typeof feeStructure.feeBreakdown === 'string'
            ? (() => { try { return JSON.parse(feeStructure.feeBreakdown); } catch { return []; } })()
            : (feeStructure.feeBreakdown as any[]);
          const invoiceMethod = /semester|sem\b/i.test(installmentName)
            ? 'semester'
            : (/year/i.test(installmentName) ? 'yearly' : enrollment.paymentMethod);
          const breakdown = filterBreakdownsForMethod(rawBreakdown, invoiceMethod, feeStructure.billingCycle).blocks;
          const match = installmentName.match(/\d+/);
          if (match && breakdown.length > 0) {
            const index = parseInt(match[0], 10) - 1;
            if (index >= 0 && index < breakdown.length) {
              const b = breakdown[index];
              const bCommRate = Number(b.commissionRate || feeStructure.commissionRate || 0);
              const bUni = Number(b.universityFee || 0);
              if (bCommRate > 0) {
                commToAdd = (bUni * bCommRate) / 100;
              }
            }
          }
        }
      }

      if (commToAdd > 0) {
        // Check if this installment's commission was already generated to avoid duplicates
        const existingComm = await tx.commissionIn.findFirst({
          where: { enrollmentId: enrollment.id, title: installmentName }
        });
        
        if (!existingComm) {
          await tx.commissionIn.create({
            data: {
              organizationId: req.user.organizationId,
              enrollmentId: enrollment.id,
              title: installmentName,
              expectedAmount: commToAdd,
              status: 'pending'
            }
          });
        }
      }
    }

    return invoice;
  });

  res.status(200).json({ success: true, data: result });
});

export const submitStatusChangeRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { requestedStatus, reason } = req.body;
  const student = await prisma.student.findUnique({
    where: { id: req.params.id }
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (req.user.role === 'center_admin' && student.centerId !== req.user.studyCenterId) {
    res.status(403).json({ success: false, message: 'Unauthorized access to student' });
    return;
  }

  if (!['hold', 'dropout'].includes(requestedStatus)) {
    res.status(400).json({ success: false, message: 'Invalid status requested. Must be hold or dropout.' });
    return;
  }

  const statusRequest = await prisma.studentStatusRequest.create({
    data: {
      studentId: student.id,
      organizationId: req.user.organizationId,
      requestedStatus,
      reason,
      status: 'pending_operations',
      createdBy: req.user.id
    }
  });

  // Notify Operations users and the sales chain owning this student's study center
  try {
    const [opsUsers, salesChainIds] = await Promise.all([
      prisma.user.findMany({
        where: {
          organizationId: req.user.organizationId,
          status: 'active',
          OR: [
            { role: { in: ['ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager'] as any } },
            { department: { type: 'operations' } }
          ]
        },
        select: { id: true }
      }),
      getSalesChainForCenterOrEnrollment(req.user.organizationId, { studyCenterId: student.centerId })
    ]);
    const recipients = Array.from(new Set([...opsUsers.map(u => u.id), ...salesChainIds]));
    if (recipients.length > 0) {
      await prisma.notification.createMany({
        data: recipients.map(userId => ({
          organizationId: req.user.organizationId,
          userId,
          type: 'system' as any,
          title: 'New Status Change Request',
          message: `A request has been submitted to mark student ${student.name} as ${requestedStatus.toUpperCase()}.`,
          read: false
        }))
      });
    }
  } catch (_e) {}

  res.status(201).json({ success: true, data: statusRequest });
});

export const getStatusChangeRequests = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { requestedStatus, status, branchId } = req.query;
  const where: any = { organizationId: req.user.organizationId };

  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'students'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const srScope = req.user.role !== 'center_admin' ? await resolveEffectiveBranchScope(req.user) : null;
  if (req.user.role === 'center_admin') {
    where.student = { centerId: req.user.studyCenterId || '' };
  } else if (srScope) {
    where.student = { centerId: { in: srScope.centerIds } };
  } else if (branchId && branchId !== 'all') {
    const scope = await getBranchScopeByBranchId(req.user.organizationId, String(branchId));
    where.student = { centerId: { in: scope.centerIds } };
  }

  if (requestedStatus) {
    where.requestedStatus = requestedStatus as string;
  }

  if (status) {
    where.status = status as string;
  }

  const [requests, allBranchesScope] = await Promise.all([
    prisma.studentStatusRequest.findMany({
      where,
      include: {
        student: {
          include: {
            program: true,
            center: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    }),
    getAllBranchesScope(req.user.organizationId)
  ]);

  const mapped = requests.map((r: any) => {
    const cid = r.student?.center?.id || r.student?.centerId || '';
    const resolvedBranch = (cid && allBranchesScope.centerBranchMap[cid]) || null;
    const branchName = resolvedBranch?.branchName || r.student?.center?.branchName || null;
    return {
      ...r,
      branchId: resolvedBranch?.branchId || null,
      branchName,
      student: r.student ? {
        ...r.student,
        branchName,
        center: r.student.center ? { ...r.student.center, branchName: r.student.center.branchName || branchName } : r.student.center
      } : r.student
    };
  });

  res.status(200).json({ success: true, count: mapped.length, data: mapped });
});

export const verifyStatusChangeRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { action, remarks } = req.body; // action: "verify" or "reject"
  const request = await prisma.studentStatusRequest.findUnique({
    where: { id: req.params.requestId },
    include: { student: true }
  });

  if (!request) {
    res.status(404).json({ success: false, message: 'Status change request not found' });
    return;
  }

  if (request.status !== 'pending_operations') {
    res.status(400).json({ success: false, message: 'Request is not pending operations review' });
    return;
  }

  let nextStatus = 'rejected';
  if (action === 'verify') {
    nextStatus = 'pending_finance';
  }

  const updated = await prisma.studentStatusRequest.update({
    where: { id: request.id },
    data: {
      status: nextStatus,
      operationsRemarks: remarks
    }
  });

  // Notify next parties
  try {
    const salesChainIds = await getSalesChainForCenterOrEnrollment(request.organizationId, {
      studyCenterId: request.student?.centerId
    });
    if (action === 'verify') {
      const financeUsers = await prisma.user.findMany({
        where: {
          organizationId: request.organizationId,
          status: 'active',
          OR: [
            { role: { in: ['finance_admin', 'finance_sub_admin', 'finance'] as any } },
            { department: { type: 'finance' } }
          ]
        },
        select: { id: true }
      });
      const recipients = Array.from(new Set([...financeUsers.map(u => u.id), ...salesChainIds]));
      if (recipients.length > 0) {
        await prisma.notification.createMany({
          data: recipients.map(userId => ({
            organizationId: request.organizationId,
            userId,
            type: 'system' as any,
            title: 'Status Change Request Verified',
            message: `Operations verified a request to mark student ${request.student?.name} as ${request.requestedStatus.toUpperCase()}. Pending finance confirmation.`,
            read: false
          }))
        });
      }
    } else {
      const recipients = Array.from(new Set([request.createdBy, ...salesChainIds].filter(Boolean)));
      if (recipients.length > 0) {
        await prisma.notification.createMany({
          data: recipients.map(userId => ({
            organizationId: request.organizationId,
            userId,
            type: 'system' as any,
            title: 'Status Request Rejected',
            message: `Operations rejected the status change request for student ${request.student?.name}.`,
            read: false
          }))
        });
      }
    }
  } catch (_e) {}

  res.status(200).json({ success: true, data: updated });
});

export const confirmStatusChangeRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { action, remarks } = req.body; // action: "confirm" or "reject"
  const request = await prisma.studentStatusRequest.findUnique({
    where: { id: req.params.requestId },
    include: { student: true }
  });

  if (!request) {
    res.status(404).json({ success: false, message: 'Status change request not found' });
    return;
  }

  if (request.status !== 'pending_finance') {
    res.status(400).json({ success: false, message: 'Request is not pending finance confirmation' });
    return;
  }

  let nextStatus = 'rejected';
  if (action === 'confirm') {
    nextStatus = 'approved';
  }

  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.studentStatusRequest.update({
      where: { id: request.id },
      data: {
        status: nextStatus,
        financeRemarks: remarks
      }
    });

    if (action === 'confirm') {
      await tx.student.update({
        where: { id: request.studentId },
        data: { status: request.requestedStatus }
      });
    }

    return updated;
  });

  // Notify the requester and sales chain
  try {
    const salesChainIds = await getSalesChainForCenterOrEnrollment(request.organizationId, {
      studyCenterId: request.student?.centerId
    });
    const recipients = Array.from(new Set([request.createdBy, ...salesChainIds].filter(Boolean)));
    const title = action === 'confirm' ? 'Status Request Approved' : 'Status Request Rejected';
    const message =
      action === 'confirm'
        ? `Finance confirmed the status change request for student ${request.student?.name}. The student status has been updated to ${request.requestedStatus.toUpperCase()}.`
        : `Finance rejected the status change request for student ${request.student?.name}.`;
    if (recipients.length > 0) {
      await prisma.notification.createMany({
        data: recipients.map(userId => ({
          organizationId: request.organizationId,
          userId,
          type: 'system' as any,
          title,
          message,
          read: false
        }))
      });
    }
  } catch (_e) {}

  res.status(200).json({ success: true, data: result });
});

export const rejectStudentByUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { reason } = req.body;
  if (!reason || !String(reason).trim()) {
    res.status(400).json({ success: false, message: 'Rejection reason / university remarks are required' });
    return;
  }

  const student = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      center: true,
      program: { include: { university: true } },
      enrollments: { include: { session: true } }
    }
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  const currentUni = student.program?.university?.name || student.enrollments?.[0]?.program?.university?.name || 'Assigned University';
  const currentProg = student.program?.name || 'Assigned Program';
  const currentSession = student.enrollments?.[0]?.session?.name || 'Assigned Session';

  const existingRereg = (typeof student.reregStatus === 'object' && student.reregStatus !== null) ? (student.reregStatus as any) : {};
  const updatedRereg = {
    ...existingRereg,
    universityRejection: {
      reason: String(reason).trim(),
      rejectedBy: req.user.id,
      rejectedByName: req.user.name,
      rejectedAt: new Date().toISOString(),
      previousUniversity: currentUni,
      previousProgram: currentProg,
      previousSession: currentSession
    }
  };

  const updatedStudent = await prisma.student.update({
    where: { id: student.id },
    data: {
      status: 'rejected',
      reregStatus: updatedRereg
    },
    include: {
      center: true,
      program: { include: { university: true } }
    }
  });

  // Update active enrollments for this student
  await prisma.enrollment.updateMany({
    where: { studentId: student.id, status: { not: 'rejected' } },
    data: {
      status: 'rejected',
      departmentRemarks: `Rejected by University (${currentUni}): ${String(reason).trim()}`
    }
  });

  // Notify Study Center Admin
  try {
    const centerAdmins = await prisma.user.findMany({
      where: { organizationId: req.user.organizationId, studyCenterId: student.centerId, role: 'center_admin' },
      select: { id: true }
    });
    for (const ca of centerAdmins) {
      await createNotification(
        req.user.organizationId,
        ca.id,
        'system',
        '⚠️ Student Rejected by University',
        `Student ${student.name} was marked as rejected by ${currentUni}. Reason: ${String(reason).trim()}`
      );
    }
  } catch (err) {
    console.error('Failed to notify study center of university rejection:', err);
  }

  res.status(200).json({
    success: true,
    message: `Student ${student.name} marked as rejected by university`,
    data: {
      ...updatedStudent,
      universityRejection: updatedRereg.universityRejection,
      universityRejectionReason: updatedRereg.universityRejection.reason
    }
  });
});

export const requestUniversityChange = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { newUniversityId, newProgramId, newSessionId, specialisation, remarks } = req.body;

  if (!newProgramId) {
    res.status(400).json({ success: false, message: 'New program is required' });
    return;
  }

  const student = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      center: true,
      program: { include: { university: true } }
    }
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  const newProgram = await prisma.program.findFirst({
    where: { id: newProgramId, organizationId: req.user.organizationId },
    include: { university: true }
  });

  if (!newProgram) {
    res.status(400).json({ success: false, message: 'Selected program not found' });
    return;
  }

  let sessionName = 'Default Session';
  let targetSessionId = newSessionId || student.sessionId;
  if (targetSessionId) {
    const session = await prisma.admissionSession.findFirst({
      where: { id: targetSessionId, organizationId: req.user.organizationId }
    });
    if (session) {
      sessionName = session.name;
      targetSessionId = session.id;
    }
  }

  const newUniName = newProgram.university?.name || 'Selected University';
  const newUniCode = newProgram.university?.code || '';

  const existingRereg = (typeof student.reregStatus === 'object' && student.reregStatus !== null) ? (student.reregStatus as any) : {};
  const changeRequest = {
    status: 'pending_center_approval',
    newUniversityId: newProgram.universityId || newUniversityId,
    newUniversityName: newUniName,
    newUniversityCode: newUniCode,
    newProgramId: newProgram.id,
    newProgramName: newProgram.name,
    newProgramCode: newProgram.code || '',
    newSessionId: targetSessionId,
    newSessionName: sessionName,
    specialisation: specialisation || null,
    remarks: remarks || '',
    requestedBy: req.user.id,
    requestedByName: req.user.name,
    requestedAt: new Date().toISOString()
  };

  const updatedRereg = {
    ...existingRereg,
    universityChangeRequest: changeRequest
  };

  const updatedStudent = await prisma.student.update({
    where: { id: student.id },
    data: {
      reregStatus: updatedRereg
    },
    include: {
      center: true,
      program: { include: { university: true } }
    }
  });

  // Create StudentStatusRequest record for tracking
  try {
    await prisma.studentStatusRequest.create({
      data: {
        studentId: student.id,
        organizationId: req.user.organizationId,
        requestedStatus: 'university_change',
        reason: `Change university to ${newUniName} (${newProgram.name}). ${remarks || ''}`.trim(),
        status: 'pending_center',
        operationsRemarks: remarks || '',
        createdBy: req.user.id
      }
    });
  } catch (err) {
    console.error('Failed to log student status request for uni change:', err);
  }

  // Notify Study Center Admin
  try {
    const centerAdmins = await prisma.user.findMany({
      where: { organizationId: req.user.organizationId, studyCenterId: student.centerId, role: 'center_admin' },
      select: { id: true }
    });
    for (const ca of centerAdmins) {
      await createNotification(
        req.user.organizationId,
        ca.id,
        'system',
        '🎓 University Change Approval Needed',
        `Operations proposed moving student ${student.name} to ${newUniName} (${newProgram.name}). Please review and approve.`
      );
    }
  } catch (err) {
    console.error('Failed to notify study center admin:', err);
  }

  res.status(200).json({
    success: true,
    message: `University change request submitted to ${student.center?.name || 'Study Center'} for approval`,
    data: {
      ...updatedStudent,
      universityChangeRequest: changeRequest
    }
  });
});

export const approveUniversityChange = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      center: true,
      program: { include: { university: true } }
    }
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (req.user.role === 'center_admin' && student.centerId !== req.user.studyCenterId) {
    res.status(403).json({ success: false, message: 'Access denied: student does not belong to your study center' });
    return;
  }

  const existingRereg = (typeof student.reregStatus === 'object' && student.reregStatus !== null) ? (student.reregStatus as any) : {};
  const changeRequest = existingRereg.universityChangeRequest;

  if (!changeRequest || changeRequest.status !== 'pending_center_approval') {
    res.status(400).json({ success: false, message: 'No pending university change request found for this student' });
    return;
  }

  const { centerRemarks } = req.body;
  const approvedChangeRequest = {
    ...changeRequest,
    status: 'approved',
    approvedBy: req.user.id,
    approvedByName: req.user.name,
    approvedAt: new Date().toISOString(),
    centerRemarks: centerRemarks || 'Approved by Study Center'
  };

  const updatedRereg = {
    ...existingRereg,
    universityChangeRequest: approvedChangeRequest
  };

  const updatedStudent = await prisma.student.update({
    where: { id: student.id },
    data: {
      programId: changeRequest.newProgramId,
      sessionId: changeRequest.newSessionId,
      specialisation: changeRequest.specialisation || student.specialisation,
      status: 'active',
      reregStatus: updatedRereg
    },
    include: {
      center: true,
      program: { include: { university: true } }
    }
  });

  // Update or create active enrollment for new university
  try {
    const primaryEnrollment = await prisma.enrollment.findFirst({
      where: { studentId: student.id },
      orderBy: { createdAt: 'desc' }
    });

    if (primaryEnrollment) {
      const history = Array.isArray(primaryEnrollment.statusHistory) ? (primaryEnrollment.statusHistory as any[]) : [];
      history.push({
        status: 'university_change_approved',
        newUniversity: changeRequest.newUniversityName,
        newProgram: changeRequest.newProgramName,
        newSession: changeRequest.newSessionName,
        approvedByCenter: req.user.name,
        at: new Date().toISOString(),
        remarks: centerRemarks || ''
      });

      await prisma.enrollment.update({
        where: { id: primaryEnrollment.id },
        data: {
          programId: changeRequest.newProgramId,
          sessionId: changeRequest.newSessionId,
          specialisation: changeRequest.specialisation || primaryEnrollment.specialisation,
          status: 'enrolled',
          departmentRemarks: `Transferred to ${changeRequest.newUniversityName} (${changeRequest.newProgramName}) with center approval. ${centerRemarks || ''}`.trim(),
          statusHistory: history
        }
      });
    }
  } catch (err) {
    console.error('Failed to sync enrollment on university change approval:', err);
  }

  // Update StudentStatusRequest record if any
  try {
    await prisma.studentStatusRequest.updateMany({
      where: { studentId: student.id, requestedStatus: 'university_change', status: 'pending_center' },
      data: { status: 'approved', financeRemarks: centerRemarks || 'Approved by Study Center' }
    });
  } catch (err) {
    console.error('Failed to update studentStatusRequest:', err);
  }

  // Broadcast to operations roles
  try {
    await broadcastNotification(
      req.user.organizationId,
      'system',
      '✅ University Change Approved by Center',
      `Study Center ${student.center?.name || ''} approved university change for ${student.name} to ${changeRequest.newUniversityName} (${changeRequest.newProgramName}). Student is now active.`,
      ['ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager', 'org_admin', 'superadmin']
    );
  } catch (err) {
    console.error('Failed to broadcast uni change approval:', err);
  }

  res.status(200).json({
    success: true,
    message: `University change approved. Student ${student.name} is now enrolled in ${changeRequest.newUniversityName}`,
    data: {
      ...updatedStudent,
      universityChangeRequest: approvedChangeRequest
    }
  });
});

export const rejectUniversityChange = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      center: true
    }
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (req.user.role === 'center_admin' && student.centerId !== req.user.studyCenterId) {
    res.status(403).json({ success: false, message: 'Access denied: student does not belong to your study center' });
    return;
  }

  const existingRereg = (typeof student.reregStatus === 'object' && student.reregStatus !== null) ? (student.reregStatus as any) : {};
  const changeRequest = existingRereg.universityChangeRequest;

  if (!changeRequest || changeRequest.status !== 'pending_center_approval') {
    res.status(400).json({ success: false, message: 'No pending university change request found for this student' });
    return;
  }

  const { centerRemarks } = req.body;
  const rejectedChangeRequest = {
    ...changeRequest,
    status: 'rejected_by_center',
    rejectedBy: req.user.id,
    rejectedByName: req.user.name,
    rejectedAt: new Date().toISOString(),
    centerRemarks: centerRemarks || 'Declined by Study Center'
  };

  const updatedRereg = {
    ...existingRereg,
    universityChangeRequest: rejectedChangeRequest
  };

  const updatedStudent = await prisma.student.update({
    where: { id: student.id },
    data: {
      status: 'rejected',
      reregStatus: updatedRereg
    },
    include: {
      center: true,
      program: { include: { university: true } }
    }
  });

  // Update StudentStatusRequest record if any
  try {
    await prisma.studentStatusRequest.updateMany({
      where: { studentId: student.id, requestedStatus: 'university_change', status: 'pending_center' },
      data: { status: 'rejected', financeRemarks: centerRemarks || 'Declined by Study Center' }
    });
  } catch (err) {
    console.error('Failed to update studentStatusRequest:', err);
  }

  // Broadcast to operations roles
  try {
    await broadcastNotification(
      req.user.organizationId,
      'system',
      '❌ University Change Declined by Center',
      `Study Center ${student.center?.name || ''} declined university change for ${student.name} to ${changeRequest.newUniversityName}. Reason: ${centerRemarks || 'Declined'}`,
      ['ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager']
    );
  } catch (err) {
    console.error('Failed to broadcast uni change rejection:', err);
  }

  res.status(200).json({
    success: true,
    message: 'University change request declined',
    data: {
      ...updatedStudent,
      universityChangeRequest: rejectedChangeRequest
    }
  });
});

// ============================================================
// ACADEMIC ANSWERS EDIT & MISSING DETAILS REPORT
// ============================================================

const ACADEMIC_ANSWERS_STAFF_ROLES = new Set([
  'org_admin',
  'superadmin',
  'ops_admin',
  'ops_sub_admin',
]);

/**
 * PATCH /api/v1/students/:id/academic-answers
 * Writes ONLY Enrollment.academicAnswers. Does not touch any other field of Student or Enrollment.
 * Allowed: org_admin, superadmin, ops_admin, ops_sub_admin, and the owning center_admin.
 */
export const updateStudentAcademicAnswers = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const studentId = req.params.id;
  const role = req.user.role;

  const isAllowedStaff = ACADEMIC_ANSWERS_STAFF_ROLES.has(role);
  const isCenterAdmin = role === 'center_admin' && Boolean(req.user.studyCenterId);
  if (!isAllowedStaff && !isCenterAdmin) {
    res.status(403).json({
      success: false,
      message: 'You are not authorized to edit student academic answers',
    });
    return;
  }

  const rawAnswers = req.body?.academicAnswers ?? req.body?.answers;
  if (!Array.isArray(rawAnswers)) {
    res.status(400).json({
      success: false,
      message: 'academicAnswers must be an array',
    });
    return;
  }

  const student = await prisma.student.findFirst({
    where: { id: studentId, organizationId },
    select: {
      id: true,
      centerId: true,
      enrollments: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          studyCenterId: true,
          academicAnswers: true,
          program: {
            select: {
              id: true,
              categoryId: true,
              category: {
                select: {
                  id: true,
                  academicQuestions: {
                    where: { isActive: true },
                    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (isCenterAdmin) {
    const ownsStudent =
      student.centerId === req.user.studyCenterId ||
      student.enrollments.some((e) => e.studyCenterId === req.user.studyCenterId);
    if (!ownsStudent) {
      res.status(403).json({
        success: false,
        message: 'You can only edit academic answers for students in your own study center',
      });
      return;
    }
  }

  const targetEnrollment =
    student.enrollments.find(
      (e) => !['rejected', 'department_rejected', 'ops_rejected', 'university_rejected', 'cancelled', 'refunded'].includes(e.status)
    ) || student.enrollments[0];

  if (!targetEnrollment) {
    res.status(404).json({ success: false, message: 'No enrollment found for this student' });
    return;
  }

  const questions = targetEnrollment.program?.category?.academicQuestions || [];
  const normalized = normalizeAcademicAnswers(questions, rawAnswers);

  // Write ONLY Enrollment.academicAnswers
  await prisma.enrollment.update({
    where: { id: targetEnrollment.id },
    data: { academicAnswers: normalized as any },
  });

  res.status(200).json({
    success: true,
    data: {
      studentId: student.id,
      enrollmentId: targetEnrollment.id,
      academicAnswers: normalized,
    },
  });
});

/**
 * GET /api/v1/students/academic-answers-missing?centerId=&sessionId=
 * Returns students whose program category has at least one unanswered required academic question.
 * Reuses the same scoping as Documents Pending (branch scope for branch_manager, center scope for center_admin).
 */
export const getAcademicAnswersMissing = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { centerId, sessionId } = req.query as any;

  const where: any = {
    organizationId,
    status: {
      notIn: ['rejected', 'department_rejected', 'ops_rejected', 'university_rejected', 'cancelled', 'dropout', 'refunded'],
    },
    program: {
      categoryId: { not: null },
    },
  };

  if (req.user.role === 'center_admin' && req.user.studyCenterId) {
    where.studyCenterId = req.user.studyCenterId;
  } else if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    const allowedCenterIds = centerId && centerId !== 'all'
      ? intersectAllowedIds(String(centerId), scope.centerIds)
      : scope.centerIds;
    where.studyCenterId = { in: allowedCenterIds };
  } else if (centerId && centerId !== 'all') {
    where.studyCenterId = String(centerId);
  }

  if (sessionId && sessionId !== 'all') {
    where.sessionId = String(sessionId);
  }

  const enrollments = await prisma.enrollment.findMany({
    where,
    select: {
      id: true,
      studentId: true,
      studentName: true,
      studentEmail: true,
      studentPhone: true,
      enrollmentNumber: true,
      status: true,
      academicAnswers: true,
      createdAt: true,
      student: { select: { id: true, enrollmentNo: true } },
      studyCenter: { select: { id: true, name: true, code: true } },
      session: { select: { id: true, name: true } },
      program: {
        select: {
          id: true,
          name: true,
          code: true,
          category: {
            select: {
              id: true,
              name: true,
              code: true,
              academicQuestions: {
                where: { isActive: true },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              },
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  });

  const rows: any[] = [];
  for (const e of enrollments) {
    const questions = e.program?.category?.academicQuestions || [];
    const requiredQuestions = questions.filter((q: any) => q.isActive !== false && Boolean(q.isRequired));
    if (requiredQuestions.length === 0) continue;

    const missing = findMissingAcademicQuestions(questions, e.academicAnswers);
    if (missing.length > 0) {
      rows.push({
        studentId: e.studentId || e.student?.id || null,
        enrollmentId: e.id,
        admissionNumber: e.student?.enrollmentNo || e.enrollmentNumber || null,
        studentName: e.studentName,
        studentEmail: e.studentEmail,
        studentPhone: e.studentPhone,
        enrollmentStatus: e.status,
        studyCenter: e.studyCenter,
        session: e.session,
        program: {
          id: e.program.id,
          name: e.program.name,
          code: e.program.code,
          categoryId: e.program.category?.id || null,
        },
        category: {
          id: e.program.category.id,
          name: e.program.category.name,
          code: e.program.category.code,
        },
        academicAnswers: Array.isArray(e.academicAnswers) ? e.academicAnswers : [],
        questions,
        totalRequired: requiredQuestions.length,
        missingCount: missing.length,
        missingQuestions: missing,
        createdAt: e.createdAt,
      });
    }
  }

  res.json({ success: true, count: rows.length, data: rows });
});
