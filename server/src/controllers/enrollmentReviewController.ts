// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  getBranchScope,
  getBranchScopeByBranchId,
  getAllBranchesScope,
  getUnassignedBranchCenterIds,
  isBranchScopedUser,
} from '../utils/branchScope.js';
import {
  getOpsReviewAssignment,
  buildOpsAssignmentWhereClause,
  normalizeJsonStringList,
} from '../utils/teamPermissions.js';
import { getSalesChainForCenterOrEnrollment } from './notificationController.js';
import {
  buildUnifiedEnrollmentDocuments,
  documentMatchesRequirement,
  normalizeDocumentCanonicalKey,
} from '../utils/academicQuestionsHelper.js';

const MAIN_OFFICE_UNASSIGNED_REVIEW_ROLES = new Set(['ops_admin', 'org_admin', 'superadmin']);

async function resolvePendingReviewCenterIds(
  user: any,
  allBranchesScope: Awaited<ReturnType<typeof getAllBranchesScope>>
): Promise<string[]> {
  const scope = await getBranchScope(user);
  if (!MAIN_OFFICE_UNASSIGNED_REVIEW_ROLES.has(user?.role)) {
    return scope.centerIds;
  }
  const unassignedCenterIds = await getUnassignedBranchCenterIds(
    user.organizationId,
    allBranchesScope
  );
  return Array.from(new Set([...scope.centerIds, ...unassignedCenterIds]));
}

export const getPendingReviews = asyncHandler(async (req: AuthRequest, res: Response) => {
  const isHistory = req.query.history === 'true';
  const where: any = {
    organizationId: req.user.organizationId
  };

  const allBranchesScope = await getAllBranchesScope(req.user.organizationId);

  if (isBranchScopedUser(req.user)) {
    const allowedCenterIds = await resolvePendingReviewCenterIds(req.user, allBranchesScope);
    where.studyCenterId = { in: allowedCenterIds };
  } else if (req.query.branchId && req.query.branchId !== 'all') {
    const scope = await getBranchScopeByBranchId(req.user.organizationId, String(req.query.branchId));
    where.studyCenterId = { in: scope.centerIds };
  }

  if (req.user.role === 'ops_sub_admin') {
    const assignment = await getOpsReviewAssignment(req.user);
    const opsClause = buildOpsAssignmentWhereClause(assignment);
    if (opsClause) {
      where.AND = [...(where.AND || []), opsClause];
    }
  }

  if (isHistory) {
    where.status = { in: ['pending_finance_review', 'payment_pending', 'enrolled', 'rejected'] } as any;
  } else {
    where.status = 'pending_doc_review';
  }

  const enrollments = await prisma.enrollment.findMany({
    where,
    include: {
      program: {
        include: {
          university: true,
          category: {
            include: {
              requirements: {
                where: { isActive: true },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              },
            },
          },
        },
      },
      studyCenter: true,
      session: true,
      enrollmentDocuments: {
        include: { requirement: { select: { id: true, name: true } } },
      },
    }
  });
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

export const getDeptReviewEnrollments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId, status: 'pending_doc_review' };
  const allBranchesScope = await getAllBranchesScope(req.user.organizationId);
  if (isBranchScopedUser(req.user)) {
    const allowedCenterIds = await resolvePendingReviewCenterIds(req.user, allBranchesScope);
    where.studyCenterId = { in: allowedCenterIds };
  } else if (req.query.branchId && req.query.branchId !== 'all') {
    const scope = await getBranchScopeByBranchId(req.user.organizationId, String(req.query.branchId));
    where.studyCenterId = { in: scope.centerIds };
  }
  if (req.user.role === 'ops_sub_admin') {
    const assignment = await getOpsReviewAssignment(req.user);
    const opsClause = buildOpsAssignmentWhereClause(assignment);
    if (opsClause) {
      where.AND = [...(where.AND || []), opsClause];
    }
  }
  const enrollments = await prisma.enrollment.findMany({
    where,
    include: {
      program: {
        include: {
          university: true,
          category: {
            include: {
              requirements: {
                where: { isActive: true },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              },
            },
          },
        },
      },
      studyCenter: true,
      session: true,
      enrollmentDocuments: {
        include: { requirement: { select: { id: true, name: true } } },
      },
    }
  });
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

/**
 * GET /api/v1/enrollment/review/unassigned-count
 * Ops Admin read-only endpoint: returns count of pending documents whose university AND
 * referring sales user (StudyCenter.referredBy) are not assigned to any ops_sub_admin queue.
 */
export const getUnassignedPendingReviewCount = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;

  const [opsPerms, pendingDocs] = await Promise.all([
    prisma.teamPermission.findMany({
      where: {
        orgId,
        subAdminUser: { role: 'ops_sub_admin' as any, status: 'active' },
      },
      select: {
        allowedUniversityIds: true,
        allowedSalesUserIds: true,
      },
    }),
    prisma.enrollment.findMany({
      where: {
        organizationId: orgId,
        status: 'pending_doc_review',
      },
      select: {
        id: true,
        program: { select: { universityId: true } },
        studyCenter: { select: { referredBy: true } },
      },
    }),
  ]);

  const assignedUniIds = new Set<string>();
  const assignedSalesUserIds = new Set<string>();
  let anySubAdminHasAssignment = false;

  for (const row of opsPerms as any[]) {
    const unis = normalizeJsonStringList(row.allowedUniversityIds);
    const sales = normalizeJsonStringList(row.allowedSalesUserIds);
    if (unis !== null || sales !== null) {
      anySubAdminHasAssignment = true;
      for (const id of unis || []) assignedUniIds.add(id);
      for (const id of sales || []) assignedSalesUserIds.add(id);
    }
  }

  if (!anySubAdminHasAssignment) {
    res.json({ success: true, data: { count: 0 } });
    return;
  }

  let unassignedCount = 0;
  for (const doc of pendingDocs as any[]) {
    const uniId = doc.program?.universityId || null;
    const refId = doc.studyCenter?.referredBy || null;
    const coveredByUni = Boolean(uniId && assignedUniIds.has(uniId));
    const coveredBySales = Boolean(refId && assignedSalesUserIds.has(refId));
    if (!coveredByUni && !coveredBySales) {
      unassignedCount++;
    }
  }

  res.json({ success: true, data: { count: unassignedCount } });
});

export const updateDocumentStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { docName, requirementId, status, remarks } = req.body;
  if ((!docName && !requirementId) || !status) {
    res.status(400).json({ success: false, message: 'Document name or requirementId and status are required' });
    return;
  }

  const enrollment = await prisma.enrollment.findUnique({
    where: { id: req.params.id },
    include: {
      enrollmentDocuments: {
        include: { requirement: { select: { id: true, name: true } } },
      },
    },
  });
  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  // Also check enrollment_documents rows so reviewing checklist-backed docs stays in sync
  const checklistDocs = Array.isArray((enrollment as any).enrollmentDocuments)
    ? (enrollment as any).enrollmentDocuments
    : [];
  let matchedChecklistDoc = null;
  if (requirementId) {
    matchedChecklistDoc = checklistDocs.find((d: any) => d.requirementId === String(requirementId)) || null;
  }
  if (!matchedChecklistDoc && docName) {
    matchedChecklistDoc =
      checklistDocs.find(
        (d: any) => d.fileName === docName || d.requirement?.name === docName
      ) || null;
  }
  if (!matchedChecklistDoc && docName) {
    const targetKey = normalizeDocumentCanonicalKey(docName);
    if (targetKey) {
      matchedChecklistDoc =
        checklistDocs.find(
          (d: any) => normalizeDocumentCanonicalKey(d.requirement?.name || d.fileName) === targetKey
        ) || null;
    }
  }

  const documents = Array.isArray(enrollment.documents) ? [...enrollment.documents] : [];
  let docIndex = -1;
  if (requirementId) {
    docIndex = documents.findIndex((d: any) =>
      documentMatchesRequirement(d, { id: String(requirementId), name: String(docName || '') })
    );
  }
  if (docIndex === -1 && docName) {
    docIndex = documents.findIndex((d: any) => d?.name === docName || d?.reqName === docName);
  }
  if (docIndex === -1 && docName) {
    const targetKey = normalizeDocumentCanonicalKey(docName);
    if (targetKey) {
      docIndex = documents.findIndex(
        (d: any) => normalizeDocumentCanonicalKey(d?.reqName || d?.name) === targetKey
      );
    }
  }

  if (docIndex === -1 && !matchedChecklistDoc) {
    res.status(404).json({ success: false, message: 'Document not found' });
    return;
  }

  if (matchedChecklistDoc && prisma.enrollmentDocument?.update) {
    const checklistStatus =
      status === 'approved' ? 'verified' : status === 'rejected' ? 'rejected' : String(status).toLowerCase();
    await prisma.enrollmentDocument.update({
      where: { id: matchedChecklistDoc.id },
      data: {
        status: checklistStatus,
        note: remarks || null,
        verifiedBy: req.user?.id || null,
        verifiedAt: new Date(),
      },
    });
  }

  let updatedEnrollment: any = enrollment;
  if (docIndex !== -1) {
    documents[docIndex] = { ...documents[docIndex], status, remarks: remarks || null };
    updatedEnrollment = await prisma.enrollment.update({
      where: { id: req.params.id },
      data: { documents: documents as any },
    });
  }

  res.json({ success: true, data: updatedEnrollment });
});

export async function advanceAfterDocumentReview(
  enrollmentId: string,
  actorUserId: string,
  organizationId?: string
): Promise<
  | { ok: true; enrollment: any; nextStatus: 'pending_finance_review' | 'payment_pending' }
  | { ok: false; status: number; message: string }
> {
  const currentEnrollment = await prisma.enrollment.findUnique({
    where: { id: enrollmentId },
    include: { program: { include: { university: true } } }
  });

  if (
    !currentEnrollment ||
    (organizationId && currentEnrollment.organizationId !== organizationId) ||
    !currentEnrollment.program?.university
  ) {
    return { ok: false, status: 404, message: 'Enrollment or University not found' };
  }

  const category = (currentEnrollment.program.university as any).category || 'team_lease';
  const isDirectToUni = currentEnrollment.paymentType === 'direct_to_university';
  const nextStatus: 'pending_finance_review' | 'payment_pending' =
    (category === 'team_lease' || category === 'direct_iits' || isDirectToUni)
      ? 'pending_finance_review'
      : 'payment_pending';

  const enrollment = await prisma.enrollment.update({
    where: { id: enrollmentId },
    data: {
      status: nextStatus,
      departmentReviewer: { connect: { id: actorUserId } },
      departmentReviewedAt: new Date()
    },
    include: { program: true }
  });

  // Notify Finance Admins - batch insert instead of N+1
  const notifOrgId = organizationId || currentEnrollment.organizationId;
  try {
    const financeAdmins = await prisma.user.findMany({
      where: { organizationId: notifOrgId, role: 'finance_admin' as any }
    });
    if (financeAdmins.length > 0) {
      await prisma.notification.createMany({
        data: financeAdmins.map(admin => ({
          organizationId: notifOrgId,
          userId: admin.id,
          title: '📄 Enrollment Pending Fee Verification',
          message: `${enrollment.studentName} has been approved by Operations and is pending fee verification for ${enrollment.program.name}.`,
          type: 'general' as any,
          priority: 'medium' as any,
          link: 'enrollments_finance'
        }))
      });
    }
  } catch (notifErr) { console.error('Notification dispatch failed:', notifErr); }

  return { ok: true, enrollment, nextStatus };
}

export const approveDeptEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const result = await advanceAfterDocumentReview(
    req.params.id,
    req.user.id,
    req.user.organizationId
  );

  if (!result.ok) {
    res.status(result.status).json({ success: false, message: result.message });
    return;
  }

  res.json({ success: true, data: result.enrollment });
});

export const advanceEnrollmentDocumentReview = asyncHandler(async (req: AuthRequest, res: Response) => {
  const existing = await prisma.enrollment.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    select: { id: true, status: true },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  if (existing.status !== 'pending_doc_review') {
    res.status(400).json({
      success: false,
      message: `Enrollment is already in "${existing.status}" stage and cannot be advanced from document review`,
    });
    return;
  }

  const result = await advanceAfterDocumentReview(
    existing.id,
    req.user.id,
    req.user.organizationId
  );

  if (!result.ok) {
    res.status(result.status).json({ success: false, message: result.message });
    return;
  }

  res.json({
    success: true,
    data: result.enrollment,
    enrollmentStatus: result.nextStatus,
  });
});

export const rejectDeptEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const existing = await prisma.enrollment.findUnique({ where: { id: req.params.id } });
  if (existing) {
    await prisma.$transaction(async (tx) => {
      const payments = await tx.enrollmentPayment.findMany({
        where: { enrollmentId: existing.id }
      });
      if (payments.length > 0) {
        const totalRefund = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
        if (totalRefund > 0) {
          await tx.studyCenterWallet.update({
            where: { studyCenterId: existing.studyCenterId },
            data: { balance: { increment: totalRefund } }
          });
        }
        await tx.enrollmentPayment.deleteMany({
          where: { enrollmentId: existing.id }
        });
      }
    });
  }

  const enrollment = await prisma.enrollment.update({
    where: { id: req.params.id },
    data: { status: 'rejected' as any, departmentReviewer: { connect: { id: req.user.id } }, departmentReviewedAt: new Date(), departmentRemarks: req.body.remarks },
    include: { program: true }
  });

  // Notify Study Center and Sales Chain - batch insert instead of N+1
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
          title: '❌ Enrollment Rejected by Operations',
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

