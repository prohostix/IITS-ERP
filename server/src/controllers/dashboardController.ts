// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import { excludeTestAccounts } from '../utils/testAccounts.js';
import {
  getCanonicalStudentCounts,
  getCanonicalHeadcount,
  getCanonicalAttendanceToday,
  computeGrowthPct,
  EXCLUDED_STAFF_ROLES,
} from '../utils/metricsCounter.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getBranchScope, getBranchScopeByBranchId, getAllBranchesScope, isBranchScopedUser, BranchScope } from '../utils/branchScope.js';
import { resolveEffectiveBranchScope } from '../utils/teamPermissions.js';

export const getDashboardMetrics = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const role = req.user.role;
  const sessionId = req.query.sessionId as string | undefined;
  const branchId = req.query.branchId as string | undefined;

  const metrics: any = {};

  if (role === 'superadmin') {
    metrics.totalOrganizations = await prisma.organization.count();
    metrics.activeOrganizations = await prisma.organization.count({ where: { status: 'active' as any } });

    const superStudentWhere: any = {};
    if (sessionId && sessionId !== 'all') {
      superStudentWhere.OR = [
        { sessionId: sessionId },
        { enrollments: { some: { sessionId: sessionId } } }
      ];
    }
    const [sTotal, sActive, sPending, sHold, sDropout, sRejected] = await Promise.all([
      prisma.student.count({ where: superStudentWhere }),
      prisma.student.count({ where: { ...superStudentWhere, status: 'active' } }),
      prisma.student.count({ where: { ...superStudentWhere, status: 'pending' } }),
      prisma.student.count({ where: { ...superStudentWhere, status: 'hold' } }),
      prisma.student.count({ where: { ...superStudentWhere, status: 'dropout' } }),
      prisma.student.count({ where: { ...superStudentWhere, status: { in: ['rejected', 'rejected_by_university'] } } })
    ]);
    metrics.totalStudents = sTotal;
    metrics.studentsActive = sActive;
    metrics.studentsPending = sPending;
    metrics.studentsHold = sHold;
    metrics.studentsDropout = sDropout;
    metrics.studentsRejected = sRejected;
    metrics.studentCounts = {
      total: sTotal,
      active: sActive,
      pending: sPending,
      hold: sHold,
      dropout: sDropout,
      rejected: sRejected
    };

    const [cTotal, cActive, cPending, cDeactive] = await Promise.all([
      prisma.studyCenter.count(),
      prisma.studyCenter.count({ where: { status: 'active' as any } }),
      prisma.studyCenter.count({ where: { status: { in: ['pending_verification', 'pending', 'pending_payment'] } as any } }),
      prisma.studyCenter.count({ where: { status: { in: ['inactive', 'suspended', 'deactive', 'rejected'] } as any } })
    ]);
    metrics.totalCenters = cTotal;
    metrics.activeCenters = cActive;
    metrics.centersActive = cActive;
    metrics.pendingCenters = cPending;
    metrics.centersPending = cPending;
    metrics.deactiveCenters = cDeactive;
    metrics.centersDeactive = cDeactive;
    metrics.centerCounts = {
      total: cTotal,
      active: cActive,
      pending: cPending,
      deactive: cDeactive
    };
  }

  let canonicalEmployeeIds: string[] = [];
  let activeBranchScope: BranchScope | null = null;
  if (role !== 'superadmin') {
    const effectiveScope = await resolveEffectiveBranchScope(req.user);
    const isCallerBranchScoped = isBranchScopedUser(req.user) || Boolean(effectiveScope);
    if (effectiveScope) {
      activeBranchScope = effectiveScope;
    } else if (branchId && branchId !== 'all') {
      activeBranchScope = await getBranchScopeByBranchId(organizationId, branchId);
    }

    const headcount = await getCanonicalHeadcount(prisma, organizationId);
    if (activeBranchScope) {
      const branchStaffSet = new Set(activeBranchScope.staffIds);
      canonicalEmployeeIds = headcount.employeeIds.filter((id) => branchStaffSet.has(id));
      metrics.totalEmployees = canonicalEmployeeIds.length;
    } else {
      metrics.totalEmployees = headcount.totalEmployees;
      canonicalEmployeeIds = headcount.employeeIds;
    }

    // Compute real 30-day period-over-period employee growth (null if no prior data)
    const empNowMs = Date.now();
    const empCurStart = new Date(empNowMs - 30 * 24 * 60 * 60 * 1000);
    const empPrevStart = new Date(empNowMs - 60 * 24 * 60 * 60 * 1000);
    const empBranchFilter = activeBranchScope ? { id: { in: activeBranchScope.staffIds } } : {};
    const [curNewStaff, prevNewStaff] = await Promise.all([
      prisma.user.findMany({
        where: { organizationId, status: 'active', role: { notIn: EXCLUDED_STAFF_ROLES }, createdAt: { gte: empCurStart }, ...empBranchFilter },
        select: { id: true, name: true, email: true, userId: true },
      }),
      prisma.user.findMany({
        where: { organizationId, status: 'active', role: { notIn: EXCLUDED_STAFF_ROLES }, createdAt: { gte: empPrevStart, lt: empCurStart }, ...empBranchFilter },
        select: { id: true, name: true, email: true, userId: true },
      }),
    ]);
    metrics.employeeGrowthPct = computeGrowthPct(
      excludeTestAccounts(curNewStaff).length,
      excludeTestAccounts(prevNewStaff).length
    );

    const studentWhere: any = { organizationId: organizationId };
    const enrollmentWhere: any = { organizationId: organizationId };
    const centerWhere: any = { organizationId: organizationId };
    const studentAnd: any[] = [];

    if (sessionId && sessionId !== 'all') {
      studentAnd.push({
        OR: [
          { sessionId: sessionId },
          { enrollments: { some: { sessionId: sessionId } } }
        ]
      });
      enrollmentWhere.sessionId = sessionId;
    }

    if (activeBranchScope) {
      studentAnd.push({
        OR: [
          { centerId: { in: activeBranchScope.centerIds } },
          { enrollments: { some: { studyCenterId: { in: activeBranchScope.centerIds } } } }
        ]
      });
      enrollmentWhere.studyCenterId = { in: activeBranchScope.centerIds };
      centerWhere.id = { in: activeBranchScope.centerIds };
    }

    if (studentAnd.length > 0) {
      studentWhere.AND = studentAnd;
    }

    const studentCounts = await getCanonicalStudentCounts(prisma, studentWhere);
    metrics.totalStudents = studentCounts.total;
    metrics.studentsActive = studentCounts.active;
    metrics.studentsPending = studentCounts.pending;
    metrics.studentsHold = studentCounts.hold;
    metrics.studentsDropout = studentCounts.dropout;
    metrics.studentsRejected = studentCounts.rejected;
    metrics.studentCounts = studentCounts;

    // Compute real 30-day period-over-period student growth (null if no prior data)
    const nowMs = Date.now();
    const curStart = new Date(nowMs - 30 * 24 * 60 * 60 * 1000);
    const prevStart = new Date(nowMs - 60 * 24 * 60 * 60 * 1000);
    const [curStudents, prevStudents] = await Promise.all([
      getCanonicalStudentCounts(prisma, { ...studentWhere, createdAt: { gte: curStart } }),
      getCanonicalStudentCounts(prisma, { ...studentWhere, createdAt: { gte: prevStart, lt: curStart } }),
    ]);
    metrics.studentGrowthPct = computeGrowthPct(curStudents.total, prevStudents.total);

    const [totalCenters, centersActive, centersPending, centersDeactive] = await Promise.all([
      prisma.studyCenter.count({ where: centerWhere }),
      prisma.studyCenter.count({ where: { ...centerWhere, status: 'active' as any } }),
      prisma.studyCenter.count({ where: { ...centerWhere, status: { in: ['pending_verification', 'pending', 'pending_payment'] } as any } }),
      prisma.studyCenter.count({ where: { ...centerWhere, status: { in: ['inactive', 'suspended', 'deactive', 'rejected'] } as any } })
    ]);
    metrics.totalCenters = totalCenters;
    metrics.activeCenters = centersActive;
    metrics.centersActive = centersActive;
    metrics.pendingCenters = centersPending;
    metrics.centersPending = centersPending;
    metrics.deactiveCenters = centersDeactive;
    metrics.centersDeactive = centersDeactive;
    metrics.centerCounts = {
      total: totalCenters,
      active: centersActive,
      pending: centersPending,
      deactive: centersDeactive
    };

    metrics.totalDepartments = await prisma.department.count({ where: { organizationId: organizationId } });
    metrics.totalPrograms = await prisma.program.count({ where: { organizationId: organizationId } });
    metrics.totalOrganizations = await prisma.university.count({ where: { organizationId: organizationId } });
    
    // Pipeline stats with accurate enrollment statuses in the system
    const leadScopeFilter = activeBranchScope ? { referredBy: { in: activeBranchScope.staffIds } } : {};
    metrics.totalLeads = await prisma.lead.count({ where: { organizationId: organizationId, ...leadScopeFilter } });
    metrics.pendingApplications = await prisma.enrollment.count({ 
      where: { ...enrollmentWhere, status: { in: ['pending_doc_review', 'document_review', 'submitted'] } as any } 
    });
    metrics.verifiedApplications = await prisma.enrollment.count({ 
      where: { ...enrollmentWhere, status: { in: ['pending_finance_review', 'finance_review', 'approved', 'verified'] } as any } 
    });
    metrics.enrolledStudents = await prisma.enrollment.count({ 
      where: { ...enrollmentWhere, status: { in: ['enrolled', 'confirmed'] } as any } 
    });
    metrics.rejectedApplications = await prisma.enrollment.count({
      where: { ...enrollmentWhere, status: 'rejected' as any }
    });

    // Compute per-branch breakdown for global Project Manager / Operations Admin / CEO (not branch-scoped staff)
    if (!isCallerBranchScoped && ['general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'ceo', 'org_admin'].includes(role)) {
      const allBranches = await getAllBranchesScope(organizationId);
      const branchBreakdown = await Promise.all(allBranches.branches.map(async (b: any) => {
        const bScope = allBranches.branchScopes[b.id];
        const cIds = bScope?.centerIds || [];
        const bStudentAnd: any[] = [{
          OR: [
            { centerId: { in: cIds } },
            { enrollments: { some: { studyCenterId: { in: cIds } } } }
          ]
        }];
        const bEnrollmentWhere: any = { organizationId, studyCenterId: { in: cIds } };
        if (sessionId && sessionId !== 'all') {
          bStudentAnd.push({
            OR: [
              { sessionId },
              { enrollments: { some: { sessionId } } }
            ]
          });
          bEnrollmentWhere.sessionId = sessionId;
        }
        const bStudentWhere = { organizationId, AND: bStudentAnd };
        const bCenterWhere = { organizationId, id: { in: cIds } };

        const [bTotalStudents, bActiveStudents, bPendingStudents, bHoldStudents, bDropoutStudents, bRejectedStudents, bTotalCenters, bActiveCenters, bPendingCenters, bPendingReviews, bEnrolled] = await Promise.all([
          prisma.student.count({ where: bStudentWhere }),
          prisma.student.count({ where: { ...bStudentWhere, status: 'active' } }),
          prisma.student.count({ where: { ...bStudentWhere, status: 'pending' } }),
          prisma.student.count({ where: { ...bStudentWhere, status: 'hold' } }),
          prisma.student.count({ where: { ...bStudentWhere, status: 'dropout' } }),
          prisma.student.count({ where: { ...bStudentWhere, status: { in: ['rejected', 'rejected_by_university'] } } }),
          prisma.studyCenter.count({ where: bCenterWhere }),
          prisma.studyCenter.count({ where: { ...bCenterWhere, status: 'active' as any } }),
          prisma.studyCenter.count({ where: { ...bCenterWhere, status: { in: ['pending_verification', 'pending', 'pending_payment'] } as any } }),
          prisma.enrollment.count({ where: { ...bEnrollmentWhere, status: { in: ['pending_doc_review', 'document_review', 'submitted'] } as any } }),
          prisma.enrollment.count({ where: { ...bEnrollmentWhere, status: { in: ['enrolled', 'confirmed'] } as any } })
        ]);

        return {
          branchId: b.id,
          branchName: b.name,
          branchCode: b.code,
          totalStudents: bTotalStudents,
          activeStudents: bActiveStudents,
          pendingStudents: bPendingStudents,
          holdStudents: bHoldStudents,
          dropoutStudents: bDropoutStudents,
          rejectedStudents: bRejectedStudents,
          totalCenters: bTotalCenters,
          activeCenters: bActiveCenters,
          pendingCenters: bPendingCenters,
          pendingReviews: bPendingReviews,
          enrolledStudents: bEnrolled
        };
      }));
      metrics.branchBreakdown = branchBreakdown;
    }

    // Urgent actions for Operations and Admins
    const urgentActions = [];
    if (metrics.pendingApplications > 0) {
      urgentActions.push({
        type: 'warning',
        title: 'Pending Enrollments Review',
        desc: `${metrics.pendingApplications} student enrollment(s) are pending document verification.`,
        btnText: 'Review Now',
        tab: 'enrollment_review'
      });
    }
    if (metrics.pendingCenters > 0) {
      urgentActions.push({
        type: 'error',
        title: 'Study Center Verifications',
        desc: `${metrics.pendingCenters} center affiliation request(s) awaiting verification.`,
        btnText: 'Verify Centers',
        tab: 'pending_verification'
      });
    }
    metrics.urgentActions = urgentActions;
  }

  if (['hr_admin', 'hr_sub_admin', 'ceo', 'org_admin'].includes(role)) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const endOfDay = new Date(today);
    endOfDay.setHours(23, 59, 59, 999);

    const attToday = await getCanonicalAttendanceToday(
      prisma,
      organizationId,
      canonicalEmployeeIds,
      today,
      endOfDay
    );
    metrics.presentToday = attToday.presentToday;
    metrics.onLeave = attToday.onLeave;
    metrics.absentToday = attToday.absentToday;

    metrics.pendingLeaves = await prisma.leaveRequest.count({
      where: {
        organizationId: organizationId,
        status: 'pending' as any,
        ...(activeBranchScope ? { userId: { in: activeBranchScope.staffIds } } : {})
      }
    });
    metrics.pendingHRTada = await prisma.expenseClaim.count({
      where: {
        organizationId: organizationId,
        status: 'pending' as any,
        ...(activeBranchScope ? { employeeId: { in: activeBranchScope.staffIds } } : {})
      }
    });
    metrics.totalVacancies = await prisma.vacancy.count({
      where: {
        organizationId: organizationId,
        status: 'open' as any,
        ...(activeBranchScope ? { departmentId: { in: activeBranchScope.deptIds } } : {})
      }
    });
  }

  if (['finance_admin', 'finance', 'ceo', 'org_admin'].includes(role)) {
    const finEnrollmentFilter = activeBranchScope ? { studyCenterId: { in: activeBranchScope.centerIds } } : {};
    const finInvoiceFilter = activeBranchScope ? { centerId: { in: activeBranchScope.centerIds } } : {};
    const finExpenseFilter = activeBranchScope ? { employeeId: { in: activeBranchScope.staffIds } } : {};
    const finCenterFilter = activeBranchScope ? { id: { in: activeBranchScope.centerIds } } : {};

    const enrollments = await prisma.enrollment.findMany({
      where: { organizationId: organizationId, ...finEnrollmentFilter },
      select: { totalFee: true, payment: { select: { amount: true } }, status: true, createdAt: true }
    });
    const totalEnrollmentFee = enrollments.reduce((sum, e) => sum + (e.totalFee || 0), 0);
    const totalEnrollmentCollected = enrollments.reduce((sum, e) => sum + (e.payment?.amount || (e.status === 'enrolled' ? (e.totalFee || 0) : 0)), 0);

    const invoices = await prisma.invoice.findMany({ where: { organizationId: organizationId, status: 'paid' as any, ...finInvoiceFilter }, select: { total: true, createdAt: true } });
    const invoiceRevenue = invoices.reduce((sum, inv) => sum + inv.total, 0);

    metrics.totalRevenue = totalEnrollmentCollected + invoiceRevenue;

    // Compute real 30-day period-over-period revenue growth (null if no prior data)
    const nowMs = Date.now();
    const curStart = new Date(nowMs - 30 * 24 * 60 * 60 * 1000);
    const prevStart = new Date(nowMs - 60 * 24 * 60 * 60 * 1000);
    const sumPeriod = (start: Date, end: Date) => {
      const enrSum = enrollments
        .filter((e) => e.createdAt >= start && e.createdAt < end)
        .reduce((s, e) => s + (e.payment?.amount || (e.status === 'enrolled' ? (e.totalFee || 0) : 0)), 0);
      const invSum = invoices
        .filter((i) => i.createdAt >= start && i.createdAt < end)
        .reduce((s, i) => s + i.total, 0);
      return enrSum + invSum;
    };
    const curRev = sumPeriod(curStart, new Date(nowMs + 1000));
    const prevRev = sumPeriod(prevStart, curStart);
    metrics.revenueGrowthPct = computeGrowthPct(curRev, prevRev);
    metrics.totalReceivables = totalEnrollmentFee;
    metrics.pendingInvoices = await prisma.invoice.count({ where: { organizationId: organizationId, status: { in: ['draft', 'sent'] }, ...finInvoiceFilter } });
    metrics.totalPayments = enrollments.filter(e => e.payment?.amount || e.status === 'enrolled').length;
    metrics.pendingExpenses = await prisma.expenseClaim.count({ where: { organizationId: organizationId, status: 'hr_approved' as any, ...finExpenseFilter } });
    metrics.pendingWalletTopUps = await prisma.walletTopUp.count({ where: { organizationId: organizationId, status: 'pending' as any, ...finEnrollmentFilter } });
    metrics.pendingEnrollments = await prisma.enrollment.count({ where: { organizationId: organizationId, status: { in: ['pending_doc_review', 'document_review', 'pending_finance_review', 'payment_pending'] }, ...finEnrollmentFilter } });
    metrics.pendingCenters = await prisma.studyCenter.count({ where: { organizationId: organizationId, status: 'pending_payment' as any, ...finCenterFilter } });
  }

  if (['sales_admin', 'sales_sub_admin', 'ceo'].includes(role)) {
    const salesLeadFilter = activeBranchScope ? { referredBy: { in: activeBranchScope.staffIds } } : {};
    metrics.totalLeads = await prisma.lead.count({ where: { organizationId: organizationId, ...salesLeadFilter } });
    metrics.convertedLeads = await prisma.lead.count({ where: { organizationId: organizationId, status: 'converted' as any, ...salesLeadFilter } });
  }

  if (role !== 'superadmin') {
    const taskWhere: any = { organizationId: organizationId };
    if (role === 'employee') {
      taskWhere.assignedTo = req.user.id;
    } else if (activeBranchScope) {
      taskWhere.OR = [
        { assignedTo: { in: activeBranchScope.staffIds } },
        { createdBy: { in: activeBranchScope.staffIds } }
      ];
    }

    metrics.pendingTasks = await prisma.task.count({ where: { ...taskWhere, status: 'pending' as any } });
    metrics.completedTasks = await prisma.task.count({ where: { ...taskWhere, status: 'completed' as any } });
  }

  if (role === 'ceo') {
    metrics.activeEscalations = await prisma.escalation.count({ where: { organizationId: organizationId, status: 'active' as any } });
  }

  res.status(200).json({ success: true, data: metrics });
});
