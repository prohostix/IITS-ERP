// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { mapPrismaToFrontendCourseType } from '../utils/courseTypeHelper.js';
import { getBranchScope, getBranchScopeByBranchId, getAllBranchesScope, isBranchScopedUser } from '../utils/branchScope.js';
import { calculateAndSyncTargets, filterTargets } from '../utils/targetHelper.js';

// Leads
export const getLeads = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  if (req.user.role === 'branch_manager') {
    const scope = await getBranchScope(req.user);
    where.OR = [
      { referredBy: { in: scope.staffIds } },
      ...(scope.centerIds.length > 0 ? [{
        centerName: {
          in: (await prisma.studyCenter.findMany({
            where: { id: { in: scope.centerIds } },
            select: { name: true }
          })).map(c => c.name)
        }
      }] : [])
    ];
  }
  const leads = await prisma.lead.findMany({ where, orderBy: { createdAt: 'desc' } });
  res.json({ success: true, count: leads.length, data: leads });
});
export const getLead = asyncHandler(async (req: AuthRequest, res: Response) => {
  const lead = await prisma.lead.findUnique({ where: { id: req.params.id } });
  res.json({ success: true, data: lead });
});
export const createLead = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { name, contactName, centerName, address } = req.body;
  const finalContactName = contactName || name || 'Unknown Contact';
  const finalCenterName = centerName || 'General Center';
  const finalAddress = address || 'Not Provided';

  const allowedFields = ['email', 'phone', 'source', 'referredBy', 'status', 'notes', 'convertedAt'];
  const dbData: any = {
    contactName: finalContactName,
    centerName: finalCenterName,
    address: finalAddress,
    referredBy: req.user.role === 'branch_manager' ? req.user.id : undefined,
    organizationId: req.user.organizationId
  };

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) dbData[field] = req.body[field];
  }

  const lead = await prisma.lead.create({
    data: dbData
  });
  res.status(201).json({ success: true, data: { ...lead, _id: lead.id } });
});
export const updateLead = asyncHandler(async (req: AuthRequest, res: Response) => {
  const lead = await prisma.lead.update({ where: { id: req.params.id }, data: req.body });
  res.json({ success: true, data: { ...lead, _id: lead.id } });
});
export const deleteLead = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.lead.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});
export const convertLead = asyncHandler(async (req: AuthRequest, res: Response) => {
  const lead = await prisma.lead.update({ where: { id: req.params.id }, data: { status: 'converted' as any, convertedAt: new Date() } });
  res.json({ success: true, data: lead });
});

// Targets
export const getTargets = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { status, sessionId, year, month, userId, universityId } = req.query as any;

  const GLOBAL_TARGET_ROLES = ['superadmin', 'org_admin', 'ceo', 'finance_admin', 'finance_sub_admin', 'ops_admin'];
  const where: any = { organizationId: req.user.organizationId };
  if (req.user.role === 'branch_manager' || Boolean((req.user as any).managedBranch)) {
    const scope = await getBranchScope(req.user);
    where.OR = [
      { employeeId: { in: scope.staffIds } },
      ...(scope.centerIds.length > 0 ? [{ centerId: { in: scope.centerIds } }] : []),
      ...(scope.deptIds.length > 0 ? [{ departmentId: { in: scope.deptIds } }] : [])
    ];
  } else if (!GLOBAL_TARGET_ROLES.includes(req.user.role)) {
    const teamUsers = await resolveSalesTeamUsers(req.user, req.user.organizationId);
    const allowedEmpIds = Array.from(new Set([req.user.id, ...teamUsers.map(u => u.id)]));
    where.OR = [
      { employeeId: { in: allowedEmpIds } },
      ...(req.user.departmentId ? [{ departmentId: req.user.departmentId, employeeId: null }] : []),
      { employeeId: null, departmentId: null, centerId: null }
    ];
  }
  const targets = await prisma.target.findMany({
    where,
    include: {
      employee: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true
        }
      },
      department: {
        select: {
          id: true,
          name: true
        }
      },
      center: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      university: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      session: {
        select: {
          id: true,
          name: true
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  const syncedTargets = await calculateAndSyncTargets(targets, req.user.organizationId);
  const filtered = filterTargets(syncedTargets, { status, sessionId, year, month, userId, universityId });

  const mapped = filtered.map(t => ({
    ...t,
    employeeId: t.employee || t.employeeId,
    departmentId: t.department || t.departmentId
  }));

  res.json({ success: true, count: mapped.length, data: mapped });
});

export const getTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const target = await prisma.target.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    include: {
      employee: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true
        }
      },
      department: {
        select: {
          id: true,
          name: true
        }
      },
      center: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      university: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      session: {
        select: {
          id: true,
          name: true
        }
      }
    }
  });

  if (!target) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }

  const [synced] = await calculateAndSyncTargets([target], req.user.organizationId);

  const mapped = {
    ...synced,
    employeeId: synced.employee || synced.employeeId,
    departmentId: synced.department || synced.departmentId
  };

  res.json({ success: true, data: mapped });
});

export const createTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { employeeId, departmentId, centerId, universityId, sessionId, type, period, target, achieved, incentive, deadline } = req.body;

  if (!type || target === undefined || target === null || target === '') {
    res.status(400).json({ success: false, message: 'Target type and target value are required' });
    return;
  }

  const cleanTarget = parseFloat(target);
  if (isNaN(cleanTarget) || cleanTarget < 0) {
    res.status(400).json({ success: false, message: 'Target must be a valid non-negative number' });
    return;
  }

  const cleanAchieved = (achieved !== undefined && achieved !== '' && !isNaN(parseFloat(achieved)))
    ? parseFloat(achieved)
    : 0;

  const cleanIncentive = (incentive !== undefined && incentive !== '' && !isNaN(parseFloat(incentive)))
    ? parseFloat(incentive)
    : null;

  let cleanEmpId = (employeeId && employeeId !== 'none' && employeeId !== 'null') ? employeeId : null;
  let cleanDeptId = (departmentId && departmentId !== 'none' && departmentId !== 'null') ? departmentId : null;
  const cleanCenterId = (centerId && centerId !== 'none' && centerId !== 'null') ? centerId : null;
  const cleanUniId = (universityId && universityId !== 'none' && universityId !== 'null' && universityId !== 'all') ? universityId : null;
  const cleanSessionId = (sessionId && sessionId !== 'none' && sessionId !== 'null' && sessionId !== 'all') ? sessionId : null;

  // Branch Manager scoping & validation
  if (req.user.role === 'branch_manager') {
    const { branch, users: branchSalesStaff } = await getBranchSalesUsersHelper(req.user);
    const branchStaffIds = branchSalesStaff.map(u => u.id);

    // If an employee is targeted, ensure they belong to this branch's sales staff
    if (cleanEmpId && !branchStaffIds.includes(cleanEmpId)) {
      res.status(403).json({ success: false, message: 'Selected employee is not a sales user in your branch' });
      return;
    }

    // Auto-fill branch sales dept if not provided
    if (!cleanDeptId && branch?.salesDeptId) {
      cleanDeptId = branch.salesDeptId;
    }
  } else if (req.user.role === 'sales_admin') {
    if (!cleanEmpId) {
      res.status(403).json({
        success: false,
        message: 'Please select someone on your team for this target'
      });
      return;
    }
    const targetableUsers = await resolveTargetableUsers(req.user, req.user.organizationId);
    const allowedEmpIds = new Set<string>(targetableUsers.map(u => u.id));
    if (!allowedEmpIds.has(cleanEmpId)) {
      res.status(403).json({ success: false, message: 'Selected employee is not in your team' });
      return;
    }
    if (!cleanDeptId) {
      const emp = await prisma.user.findUnique({ where: { id: cleanEmpId }, select: { departmentId: true } });
      if (emp?.departmentId) {
        cleanDeptId = emp.departmentId;
      }
    }
  } else if (cleanEmpId && !cleanDeptId) {
    const emp = await prisma.user.findUnique({ where: { id: cleanEmpId }, select: { departmentId: true } });
    if (emp?.departmentId) {
      cleanDeptId = emp.departmentId;
    }
  }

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
      status: cleanAchieved >= cleanTarget && cleanTarget > 0 ? 'completed' : 'pending'
    },
    include: {
      employee: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true
        }
      },
      department: {
        select: {
          id: true,
          name: true
        }
      },
      center: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      university: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      session: {
        select: {
          id: true,
          name: true
        }
      }
    }
  });

  const [synced] = await calculateAndSyncTargets([newTarget], req.user.organizationId);

  const mapped = {
    ...synced,
    employeeId: synced.employee || synced.employeeId,
    departmentId: synced.department || synced.departmentId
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

  const { employeeId, departmentId, centerId, universityId, sessionId, type, period, target, achieved, incentive, deadline, status } = req.body;
  const data: any = {};

  if (employeeId !== undefined) {
    data.employeeId = (employeeId && employeeId !== 'none' && employeeId !== 'null') ? employeeId : null;
  }
  if (departmentId !== undefined) {
    data.departmentId = (departmentId && departmentId !== 'none' && departmentId !== 'null') ? departmentId : null;
  }

  if (req.user.role === 'sales_admin' && data.employeeId !== undefined && data.employeeId !== exists.employeeId) {
    if (!data.employeeId) {
      res.status(403).json({
        success: false,
        message: 'Please select someone on your team for this target'
      });
      return;
    }
    const targetableUsers = await resolveTargetableUsers(req.user, req.user.organizationId);
    const allowedEmpIds = new Set<string>(targetableUsers.map(u => u.id));
    if (!allowedEmpIds.has(data.employeeId)) {
      res.status(403).json({ success: false, message: 'Selected employee is not in your team' });
      return;
    }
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
  if (incentive !== undefined) {
    data.incentive = (incentive !== '' && incentive !== null && !isNaN(parseFloat(incentive)))
      ? parseFloat(incentive)
      : null;
  }
  if (deadline !== undefined) {
    data.deadline = deadline ? new Date(deadline) : null;
  }
  if (status !== undefined) {
    data.status = status;
  } else if (data.target !== undefined || data.achieved !== undefined) {
    const finalTarget = data.target !== undefined ? data.target : exists.target;
    const finalAchieved = data.achieved !== undefined ? data.achieved : exists.achieved;
    data.status = finalAchieved >= finalTarget && finalTarget > 0 ? 'completed' : 'pending';
  }

  const updated = await prisma.target.update({
    where: { id: req.params.id },
    data,
    include: {
      employee: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true
        }
      },
      department: {
        select: {
          id: true,
          name: true
        }
      },
      center: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      university: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      session: {
        select: {
          id: true,
          name: true
        }
      }
    }
  });

  const [synced] = await calculateAndSyncTargets([updated], req.user.organizationId);

  const mapped = {
    ...synced,
    employeeId: synced.employee || synced.employeeId,
    departmentId: synced.department || synced.departmentId
  };

  res.json({ success: true, data: mapped });
});

export const deleteTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.target.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId }
  });

  if (!exists) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }

  await prisma.target.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Invites
export const listMyInvites = asyncHandler(async (req: AuthRequest, res: Response) => {
  const invites = await prisma.studyCenterInvite.findMany({
    where: { referredBy: req.user.id },
    include: {
      referrer: { select: { id: true, name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const allUniIds = Array.from(
    new Set(invites.flatMap((inv: any) => (Array.isArray(inv.universityIds) ? inv.universityIds : [])))
  );
  const allProgIds = Array.from(
    new Set(invites.flatMap((inv: any) => (Array.isArray(inv.programIds) ? inv.programIds : [])))
  );
  const usedTokens = Array.from(
    new Set(invites.filter((inv: any) => inv.status === 'used' && inv.token).map((inv: any) => inv.token))
  );

  const [universities, programs, registeredCenters] = await Promise.all([
    allUniIds.length > 0
      ? prisma.university.findMany({
          where: { id: { in: allUniIds }, organizationId: req.user.organizationId },
          select: { id: true, name: true, code: true }
        })
      : Promise.resolve([]),
    allProgIds.length > 0
      ? prisma.program.findMany({
          where: { id: { in: allProgIds }, organizationId: req.user.organizationId },
          select: { id: true, name: true, code: true, universityId: true, courseType: true }
        })
      : Promise.resolve([]),
    usedTokens.length > 0
      ? prisma.studyCenter.findMany({
          where: { inviteToken: { in: usedTokens }, organizationId: req.user.organizationId },
          select: { inviteToken: true, name: true, code: true }
        })
      : Promise.resolve([])
  ]);

  const uniMap = new Map(universities.map(u => [u.id, u]));
  const progMap = new Map(programs.map(p => [p.id, p]));
  const centerByToken = new Map(registeredCenters.map(c => [c.inviteToken, c]));
  const now = new Date();

  const hydratedInvites = invites.map((inv: any) => {
    const uIds: string[] = Array.isArray(inv.universityIds) ? inv.universityIds : [];
    const pIds: string[] = Array.isArray(inv.programIds) ? inv.programIds : [];
    const storedStatus = inv.status;
    const isExpired = storedStatus === 'pending' && inv.expiresAt && new Date(inv.expiresAt) < now;
    const status = isExpired ? 'expired' : storedStatus;
    const matchedCenter = storedStatus === 'used' && inv.token ? centerByToken.get(inv.token) : null;

    return {
      ...inv,
      universityIds: uIds.map(id => uniMap.get(id)).filter(Boolean),
      programIds: pIds.map(id => progMap.get(id)).filter(Boolean),
      status,
      storedStatus,
      centerName: matchedCenter?.name ?? null,
      centerCode: matchedCenter?.code ?? null
    };
  });

  res.json({ success: true, count: hydratedInvites.length, data: hydratedInvites });
});
export const generateInvite = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityIds, programIds, branchId, expiresAt } = req.body;
  const expiryDate = expiresAt 
    ? new Date(expiresAt) 
    : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // Default 7 days expiry

  const token = Math.random().toString(36).substring(2, 8).toUpperCase();

  const invite = await prisma.studyCenterInvite.create({
    data: {
      organizationId: req.user.organizationId,
      referredBy: req.user.id,
      universityIds: Array.isArray(universityIds) ? universityIds : [],
      programIds: Array.isArray(programIds) ? programIds : [],
      branchId: branchId || req.user.branchId || null,
      token,
      expiresAt: expiryDate,
      status: 'pending'
    }
  });
  res.status(201).json({ success: true, data: invite });
});
export const regenerateInvite = asyncHandler(async (req: AuthRequest, res: Response) => {
  const expiryDate = req.body?.expiresAt 
    ? new Date(req.body.expiresAt) 
    : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const token = Math.random().toString(36).substring(2, 8).toUpperCase();

  const invite = await prisma.studyCenterInvite.update({
    where: { id: req.params.id },
    data: {
      token,
      status: 'pending',
      expiresAt: expiryDate,
      usedAt: null
    }
  });
  res.json({ success: true, data: invite });
});

// Helper to resolve sales team members for the caller based on role & hierarchy
async function resolveSalesTeamUsers(user: any, organizationId: string) {
  const isGlobal = ['superadmin', 'org_admin', 'ceo', 'general_manager', 'project_manager'].includes(user.role);

  if (isGlobal) {
    return prisma.user.findMany({
      where: {
        organizationId,
        status: { not: 'deleted' },
        id: { not: user.id },
        OR: [
          { role: { in: ['sales', 'sales_admin', 'sales_sub_admin', 'bde', 'bda', 'team_leader', 'counselor'] } },
          { department: { type: 'sales' } },
          { subDepartment: { parentDept: { type: 'sales' } } },
          { designationRef: { department: { type: 'sales' } } },
          { designationRef: { subDepartment: { parentDept: { type: 'sales' } } } }
        ]
      },
      select: {
        id: true,
        name: true,
        status: true,
        designation: true,
        role: true,
        branchId: true,
        reportingTo: true,
        designationRef: { select: { title: true } }
      },
      orderBy: { name: 'asc' }
    });
  }

  // Branch Manager
  if (user.role === 'branch_manager' || user.managedBranch?.id) {
    const scope = await getBranchScope(user);
    const branchStaff = await prisma.user.findMany({
      where: {
        id: { in: scope.staffIds.filter((id: string) => id !== user.id) },
        status: { not: 'deleted' },
        organizationId
      },
      select: {
        id: true,
        name: true,
        status: true,
        designation: true,
        role: true,
        branchId: true,
        reportingTo: true,
        department: { select: { type: true } },
        subDepartment: { select: { parentDept: { select: { type: true } } } },
        designationRef: {
          select: {
            title: true,
            department: { select: { type: true } },
            subDepartment: { select: { parentDept: { select: { type: true } } } }
          }
        }
      },
      orderBy: { name: 'asc' }
    });

    // Filter to sales department or sales roles, fallback to all branch staff if none specific
    const salesStaff = branchStaff.filter(
      u =>
        ['sales', 'sales_admin', 'sales_sub_admin', 'bde', 'bda', 'team_leader', 'counselor'].includes(u.role) ||
        u.department?.type === 'sales' ||
        u.subDepartment?.parentDept?.type === 'sales' ||
        u.designationRef?.department?.type === 'sales' ||
        u.designationRef?.subDepartment?.parentDept?.type === 'sales'
    );
    return salesStaff.length > 0 ? salesStaff : branchStaff;
  }

  // Hierarchy downline resolution for Sales Admins, Managers, TLs, etc.
  const [allUsers, allDesignations] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId, status: { not: 'deleted' } },
      select: {
        id: true,
        name: true,
        status: true,
        reportingTo: true,
        designationId: true,
        departmentId: true,
        branchId: true,
        role: true,
        designation: true,
        department: { select: { type: true } },
        designationRef: { select: { title: true } }
      }
    }),
    prisma.designation.findMany({
      where: { organizationId, status: { not: 'deleted' } },
      select: { id: true, parentDesignationId: true }
    })
  ]);

  const subordinateIds = new Set<string>();

  // 1. Direct & recursive reportingTo
  const queue = [user.id];
  const visited = new Set<string>([user.id]);
  while (queue.length > 0) {
    const currId = queue.shift()!;
    for (const u of allUsers) {
      if (u.reportingTo === currId && !visited.has(u.id)) {
        visited.add(u.id);
        subordinateIds.add(u.id);
        queue.push(u.id);
      }
    }
  }

  // 2. Designation hierarchy downline
  if (user.designationId) {
    const childDesigIds = new Set<string>();
    const desigQueue = [user.designationId];
    while (desigQueue.length > 0) {
      const currDesigId = desigQueue.shift()!;
      for (const d of allDesignations) {
        if (d.parentDesignationId === currDesigId && !childDesigIds.has(d.id)) {
          childDesigIds.add(d.id);
          desigQueue.push(d.id);
        }
      }
    }
    for (const u of allUsers) {
      if (u.designationId && childDesigIds.has(u.designationId) && u.id !== user.id) {
        if (!user.branchId || !u.branchId || u.branchId === user.branchId) {
          subordinateIds.add(u.id);
        }
      }
    }
  }

  // 3. Fallback for branch sales admin with no designation hierarchy resolved
  // Only the sales_admin role uses the department fallback. Sub admins and everyone else see only their real downline, never peers or upline.
  if (subordinateIds.size === 0 && user.departmentId && user.role === 'sales_admin') {
    for (const u of allUsers) {
      if (u.departmentId === user.departmentId && u.id !== user.id) {
        if (!user.branchId || !u.branchId || u.branchId === user.branchId) {
          subordinateIds.add(u.id);
        }
      }
    }
  }

  return allUsers.filter(u => subordinateIds.has(u.id) && u.status !== 'deleted');
}

// Statuses excluded from active people rosters and individual target lists
export const INACTIVE_STAFF_STATUSES = ['resigned', 'terminated', 'deleted'];

// Active people roster: resolveSalesTeamUsers filtered to staff who are not resigned,
// terminated, or deleted. Active and suspended staff stay in.
export async function resolveActiveTeam(user: any, organizationId: string) {
  const teamUsers = await resolveSalesTeamUsers(user, organizationId);
  return teamUsers.filter(u => !INACTIVE_STAFF_STATUSES.includes((u.status || '').toLowerCase()));
}

// Roles that can never be assigned an individual sales target
export const NEVER_TARGETABLE_ROLES = [
  'branch_manager',
  'hr_admin',
  'hr_sub_admin',
  'ops_admin',
  'ops_sub_admin',
  'finance_admin',
  'finance_sub_admin',
  'student',
  'center_admin'
];

// Shared resolver for individual sales target eligibility:
// active My Team set (resolveActiveTeam) plus self, minus NEVER_TARGETABLE_ROLES and inactive statuses.
export async function resolveTargetableUsers(user: any, organizationId: string) {
  const teamUsers = await resolveActiveTeam(user, organizationId);
  const candidateIds = Array.from(new Set([user.id, ...teamUsers.map(u => u.id)]));

  const users = await prisma.user.findMany({
    where: {
      organizationId,
      id: { in: candidateIds }
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      designation: true,
      departmentId: true,
      branchId: true,
      department: {
        select: {
          id: true,
          name: true,
          type: true
        }
      }
    },
    orderBy: { name: 'asc' }
  });

  return users.filter(
    u =>
      !INACTIVE_STAFF_STATUSES.includes((u.status || '').toLowerCase()) &&
      !NEVER_TARGETABLE_ROLES.includes(u.role || '')
  );
}

// Performance
export const getTeamPerformance = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const teamUsers = await resolveActiveTeam(req.user, orgId);

  if (teamUsers.length === 0) {
    res.json({ success: true, count: 0, data: [] });
    return;
  }

  const userIds = teamUsers.map(u => u.id);
  const nameById = new Map<string, string>(teamUsers.map(u => [u.id, u.name]));
  nameById.set(req.user.id, req.user.name);

  const [leads, rawTargets, centers] = await Promise.all([
    prisma.lead.findMany({
      where: { organizationId: orgId, referredBy: { in: userIds } },
      select: { referredBy: true, status: true }
    }),
    prisma.target.findMany({
      where: { organizationId: orgId, employeeId: { in: userIds } }
    }),
    prisma.studyCenter.findMany({
      where: { organizationId: orgId, referredBy: { in: userIds } },
      select: { id: true, referredBy: true }
    })
  ]);
  const targets = await calculateAndSyncTargets(rawTargets, orgId);

  // Admissions credited to each team member (via centers they referred, or students assigned directly)
  const centerOwner = new Map<string, string>();
  centers.forEach(c => { if (c.referredBy) centerOwner.set(c.id, c.referredBy); });

  const enrollments = await prisma.enrollment.findMany({
    where: {
      organizationId: orgId,
      OR: [
        { studyCenterId: { in: Array.from(centerOwner.keys()) } },
        { salesUserId: { in: userIds } }
      ]
    },
    select: {
      id: true,
      studentName: true,
      studentPhone: true,
      enrollmentNumber: true,
      status: true,
      totalFee: true,
      admissionDate: true,
      createdAt: true,
      studyCenterId: true,
      salesUserId: true,
      studyCenter: { select: { name: true, code: true } },
      program: { select: { name: true, university: { select: { name: true } } } },
      session: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const admissionsByUser = new Map<string, any[]>();
  for (const e of enrollments) {
    const ownerId = (e.salesUserId && userIds.includes(e.salesUserId))
      ? e.salesUserId
      : centerOwner.get(e.studyCenterId);
    if (!ownerId) continue;
    if (!admissionsByUser.has(ownerId)) admissionsByUser.set(ownerId, []);
    admissionsByUser.get(ownerId)!.push({
      id: e.id,
      studentName: e.studentName,
      studentPhone: e.studentPhone,
      enrollmentNumber: e.enrollmentNumber,
      status: e.status,
      totalFee: Number(e.totalFee) || 0,
      admissionDate: e.admissionDate || e.createdAt,
      centerName: e.studyCenter?.name || '-',
      centerCode: e.studyCenter?.code || '',
      programName: e.program?.name || '-',
      universityName: e.program?.university?.name || '-',
      sessionName: e.session?.name || '-'
    });
  }

  const REJECTED = ['rejected', 'department_rejected', 'cancelled', 'dropout', 'refunded'];

  const teamMembers = teamUsers.map(u => {
    const admissions = admissionsByUser.get(u.id) || [];
    const validAdmissions = admissions.filter(a => !REJECTED.includes(a.status));
    const userLeads = leads.filter(l => l.referredBy === u.id);
    const leadCount = userLeads.length;
    const convertedCount = userLeads.filter(l => l.status === 'converted').length;
    const conversionRate = leadCount > 0 ? Math.round((convertedCount / leadCount) * 100) : 0;

    const userTargets = targets.filter(t => t.employeeId === u.id);
    const targetCount = userTargets.length;
    // Average progress across targets so mixed units (admissions + revenue + centers) never skew progress
    const targetProgress = targetCount > 0
      ? Math.round(
          userTargets.reduce((sum, t) => {
            const pct = Number(t.target) > 0 ? Math.min(100, (Number(t.achieved || 0) / Number(t.target)) * 100) : 0;
            return sum + pct;
          }, 0) / targetCount
        )
      : 0;
    const ownTargetProgress = targetCount > 0
      ? Math.round(
          userTargets.reduce((sum, t) => {
            const ownVal = t.ownAchieved !== undefined ? Number(t.ownAchieved) : Number(t.achieved || 0);
            const pct = Number(t.target) > 0 ? Math.min(100, (ownVal / Number(t.target)) * 100) : 0;
            return sum + pct;
          }, 0) / targetCount
        )
      : 0;
    const admissionTargets = userTargets.filter(t => /student|admission/i.test(t.type || ''));
    const revenueTargets = userTargets.filter(t => /revenue|fee|amount|sales/i.test(t.type || ''));
    const centerTargets = userTargets.filter(t => /center/i.test(t.type || ''));
    const targetTotal = admissionTargets.reduce((sum, t) => sum + (Number(t.target) || 0), 0);
    const targetAchieved = admissionTargets.reduce((sum, t) => sum + (Number(t.achieved) || 0), 0);
    const ownTargetAchieved = admissionTargets.reduce(
      (sum, t) => sum + (t.ownAchieved !== undefined ? Number(t.ownAchieved) : Number(t.achieved || 0)),
      0
    );

    let score = 0;
    if (targetCount > 0) {
      score = Math.round(targetProgress * 0.6 + conversionRate * 0.4);
    } else if (leadCount > 0) {
      score = conversionRate;
    }
    score = Math.min(100, Math.max(0, score));

    let ownScore = 0;
    if (targetCount > 0) {
      ownScore = Math.round(ownTargetProgress * 0.6 + conversionRate * 0.4);
    } else if (leadCount > 0) {
      ownScore = conversionRate;
    }
    ownScore = Math.min(100, Math.max(0, ownScore));

    const desigTitle = u.designation || u.designationRef?.title || (u.role ? u.role.replace(/_/g, ' ') : 'Team Member');

    return {
      id: u.id,
      name: u.name,
      designation: desigTitle,
      status: u.status || 'active',
      leads: leadCount,
      converted: convertedCount,
      conversionRate,
      targetCount,
      targetAchieved,
      ownTargetAchieved,
      targetTotal,
      revenueTargetTotal: revenueTargets.reduce((s, t) => s + (Number(t.target) || 0), 0),
      revenueTargetAchieved: revenueTargets.reduce((s, t) => s + (Number(t.achieved) || 0), 0),
      centerTargetTotal: centerTargets.reduce((s, t) => s + (Number(t.target) || 0), 0),
      centerTargetAchieved: centerTargets.reduce((s, t) => s + (Number(t.achieved) || 0), 0),
      targetProgress,
      ownTargetProgress,
      score,
      ownScore,
      reportingTo: u.reportingTo || null,
      reportingToName: u.reportingTo ? (nameById.get(u.reportingTo) || null) : null,
      isDirectReport: u.reportingTo === req.user.id,
      centersCount: centers.filter(c => c.referredBy === u.id).length,
      admissionsTotal: validAdmissions.length,
      admissionsEnrolled: admissions.filter(a => a.status === 'enrolled').length,
      admissionsPending: validAdmissions.filter(a => a.status !== 'enrolled').length,
      admissionsRejected: admissions.length - validAdmissions.length,
      admissionsRevenue: validAdmissions.reduce((s, a) => s + a.totalFee, 0),
      admissions
    };
  });

  // Sort by score desc, then converted desc, then leads desc, then name asc
  teamMembers.sort((a, b) => b.score - a.score || b.converted - a.converted || b.leads - a.leads || a.name.localeCompare(b.name));

  res.json({ success: true, count: teamMembers.length, data: teamMembers });
});

// Recursive helper to get all subordinate user IDs
async function getAllSubordinateIds(managerId: string): Promise<string[]> {
  const subordinates = await prisma.user.findMany({
    where: { reportingTo: managerId },
    select: { id: true }
  });
  const ids = subordinates.map(s => s.id);
  if (ids.length === 0) return [];
  const subPromises = ids.map(id => getAllSubordinateIds(id));
  const subIds = await Promise.all(subPromises);
  return [...ids, ...subIds.flat()];
}

function mergeUniqueById<T extends { id: string }>(...lists: T[][]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (item && item.id && !seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
  }
  return out;
}

// Study Centers
export const getMyCenters = asyncHandler(async (req: AuthRequest, res: Response) => {
  const isAuth = ['superadmin', 'org_admin', 'ceo'].includes(req.user.role);
  let whereClause: any = { organizationId: req.user.organizationId };
  
  if (req.user.role === 'branch_manager' || Boolean((req.user as any).managedBranch)) {
    const scope = await getBranchScope(req.user);
    whereClause.id = { in: scope.centerIds };
  } else if (!isAuth) {
    const [subordinateIds, teamUsers] = await Promise.all([
      getAllSubordinateIds(req.user.id),
      resolveSalesTeamUsers(req.user, req.user.organizationId)
    ]);
    const visibleUserIds = Array.from(new Set([req.user.id, ...subordinateIds, ...teamUsers.map(u => u.id)]));
    whereClause.referredBy = { in: visibleUserIds };
  }

  const centers = await prisma.studyCenter.findMany({
    where: whereClause,
    include: {
      referrer: {
        select: { id: true, name: true, email: true, role: true }
      },
      associatedUniversities: {
        select: { id: true, name: true, code: true }
      },
      allowedPrograms: {
        select: { id: true, name: true, code: true, duration: true }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  const centerIds = centers.map((c: any) => c.id);
  const allUniIds = Array.from(
    new Set(centers.flatMap((c: any) => (Array.isArray(c.universityIds) ? c.universityIds : [])))
  );
  const allProgIds = Array.from(
    new Set(centers.flatMap((c: any) => (Array.isArray(c.programIds) ? c.programIds : [])))
  );
  const [universities, programs, uniAllocations, progAllocations] = await Promise.all([
    allUniIds.length > 0
      ? prisma.university.findMany({
          where: { id: { in: allUniIds }, organizationId: req.user.organizationId },
          select: { id: true, name: true, code: true }
        })
      : Promise.resolve([]),
    allProgIds.length > 0
      ? prisma.program.findMany({
          where: { id: { in: allProgIds }, organizationId: req.user.organizationId },
          select: { id: true, name: true, code: true, duration: true }
        })
      : Promise.resolve([]),
    centerIds.length > 0
      ? prisma.universityAllocation.findMany({
          where: { organizationId: req.user.organizationId, centerId: { in: centerIds }, isActive: true },
          include: { university: { select: { id: true, name: true, code: true } } },
          orderBy: { allocatedAt: 'asc' }
        })
      : Promise.resolve([]),
    centerIds.length > 0
      ? prisma.programAllocation.findMany({
          where: { organizationId: req.user.organizationId, centerId: { in: centerIds }, isActive: true },
          include: { program: { select: { id: true, name: true, code: true, duration: true } } },
          orderBy: { allocatedAt: 'asc' }
        })
      : Promise.resolve([])
  ]);
  const uniMap = new Map(universities.map(u => [u.id, u]));
  const progMap = new Map(programs.map(p => [p.id, p]));
  const allocUnisByCenter = new Map<string, any[]>();
  for (const a of uniAllocations as any[]) {
    if (!a.university) continue;
    if (!allocUnisByCenter.has(a.centerId)) allocUnisByCenter.set(a.centerId, []);
    allocUnisByCenter.get(a.centerId)!.push(a.university);
  }
  const allocProgsByCenter = new Map<string, any[]>();
  for (const a of progAllocations as any[]) {
    if (!a.program) continue;
    if (!allocProgsByCenter.has(a.centerId)) allocProgsByCenter.set(a.centerId, []);
    allocProgsByCenter.get(a.centerId)!.push(a.program);
  }

  const hydratedCenters = centers.map((c: any) => {
    const uniIds: string[] = Array.isArray(c.universityIds) ? c.universityIds : [];
    const progIds: string[] = Array.isArray(c.programIds) ? c.programIds : [];
    const storedUnis = uniIds.map(id => uniMap.get(id)).filter(Boolean) as any[];
    const storedProgs = progIds.map(id => progMap.get(id)).filter(Boolean) as any[];
    const allocUnis = allocUnisByCenter.get(c.id) || [];
    const allocProgs = allocProgsByCenter.get(c.id) || [];
    const joinUnis = Array.isArray(c.associatedUniversities) ? c.associatedUniversities : [];
    const joinProgs = Array.isArray(c.allowedPrograms) ? c.allowedPrograms : [];
    const mergedUnis = mergeUniqueById(storedUnis, allocUnis, joinUnis);
    const mergedProgs = mergeUniqueById(storedProgs, allocProgs, joinProgs);
    return {
      ...c,
      universities: mergedUnis,
      programs: mergedProgs,
      associatedUniversities: mergedUnis,
      associatedUniversityIds: mergedUnis,
      allowedProgramIds: mergedProgs
    };
  });

  res.json({ success: true, data: hydratedCenters });
});

export const getMyCenterAdmissions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const isAuth = ['superadmin', 'org_admin', 'ceo'].includes(req.user.role);
  let whereCenterClause: any = { organizationId: req.user.organizationId };
  
  if (req.user.role === 'branch_manager' || Boolean((req.user as any).managedBranch)) {
    const scope = await getBranchScope(req.user);
    whereCenterClause.id = { in: scope.centerIds };
  } else if (!isAuth) {
    const [subordinateIds, teamUsers] = await Promise.all([
      getAllSubordinateIds(req.user.id),
      resolveSalesTeamUsers(req.user, req.user.organizationId)
    ]);
    const visibleUserIds = Array.from(new Set([req.user.id, ...subordinateIds, ...teamUsers.map(u => u.id)]));
    whereCenterClause.referredBy = { in: visibleUserIds };
  }

  const visibleCenters = await prisma.studyCenter.findMany({
    where: whereCenterClause,
    select: { id: true }
  });

  const centerIds = visibleCenters.map(c => c.id);

  const admissions = await prisma.enrollment.findMany({
    where: {
      studyCenterId: { in: centerIds }
    },
    include: {
      program: { select: { name: true } },
      studyCenter: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, data: admissions });
});

export const getMyCenterDetail = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.findUnique({
    where: { id: req.params.studyCenterId },
    include: {
      referrer: { select: { id: true, name: true, email: true, role: true } },
      associatedUniversities: { select: { id: true, name: true, code: true } },
      allowedPrograms: { select: { id: true, name: true, code: true, duration: true } }
    }
  });

  if (!center) {
    res.status(404).json({ success: false, message: 'Study center not found' });
    return;
  }

  const isAuth = ['superadmin', 'org_admin', 'ceo'].includes(req.user.role);
  if (req.user.role === 'branch_manager' || Boolean((req.user as any).managedBranch)) {
    const scope = await getBranchScope(req.user);
    if (!scope.centerIds.includes(center.id)) {
      res.status(403).json({ success: false, message: 'Access denied' });
      return;
    }
  } else if (!isAuth) {
    const [subordinateIds, teamUsers] = await Promise.all([
      getAllSubordinateIds(req.user.id),
      resolveSalesTeamUsers(req.user, req.user.organizationId)
    ]);
    const visibleUserIds = Array.from(new Set([req.user.id, ...subordinateIds, ...teamUsers.map(u => u.id)]));
    if (!center.referredBy || !visibleUserIds.includes(center.referredBy)) {
      res.status(403).json({ success: false, message: 'Access denied' });
      return;
    }
  }

  const enrollments = await prisma.enrollment.findMany({
    where: { studyCenterId: center.id },
    include: { program: true },
    orderBy: { createdAt: 'desc' }
  });

  // Group by program
  const byProgramMap = new Map<string, { program: any, students: any[] }>();
  for (const e of enrollments) {
    const progId = e.programId;
    if (!byProgramMap.has(progId)) {
      byProgramMap.set(progId, {
        program: e.program,
        students: []
      });
    }
    byProgramMap.get(progId)!.students.push({
      id: e.id,
      studentName: e.studentName,
      studentEmail: e.studentEmail,
      enrollmentNumber: e.enrollmentNumber || 'N/A',
      status: e.status
    });
  }
  const byProgram = Array.from(byProgramMap.values());

  const REJECTED_SET = new Set(['rejected', 'department_rejected', 'ops_rejected', 'university_rejected', 'cancelled', 'dropout', 'refunded']);
  const stats = {
    totalStudents: enrollments.length,
    enrolled: enrollments.filter(e => e.status === 'enrolled').length,
    pending: enrollments.filter(e => !REJECTED_SET.has(e.status) && e.status !== 'enrolled').length,
    rejected: enrollments.filter(e => REJECTED_SET.has(e.status)).length
  };

  const uniIds = Array.isArray(center.universityIds) ? center.universityIds : [];
  const progIds = Array.isArray(center.programIds) ? center.programIds : [];
  const [universities, programs, uniAllocations, progAllocations] = await Promise.all([
    uniIds.length > 0
      ? prisma.university.findMany({
          where: { id: { in: uniIds }, organizationId: center.organizationId },
          select: { id: true, name: true, code: true }
        })
      : Promise.resolve([]),
    progIds.length > 0
      ? prisma.program.findMany({
          where: { id: { in: progIds }, organizationId: center.organizationId },
          select: { id: true, name: true, code: true, duration: true }
        })
      : Promise.resolve([]),
    prisma.universityAllocation.findMany({
      where: { organizationId: center.organizationId, centerId: center.id, isActive: true },
      include: { university: { select: { id: true, name: true, code: true } } },
      orderBy: { allocatedAt: 'asc' }
    }),
    prisma.programAllocation.findMany({
      where: { organizationId: center.organizationId, centerId: center.id, isActive: true },
      include: { program: { select: { id: true, name: true, code: true, duration: true } } },
      orderBy: { allocatedAt: 'asc' }
    })
  ]);
  const uniMap = new Map(universities.map(u => [u.id, u]));
  const progMap = new Map(programs.map(p => [p.id, p]));
  const storedUniversities = uniIds.map(id => uniMap.get(id)).filter(Boolean) as any[];
  const storedPrograms = progIds.map(id => progMap.get(id)).filter(Boolean) as any[];
  const allocUniversities = (uniAllocations as any[]).map(a => a.university).filter(Boolean);
  const allocPrograms = (progAllocations as any[]).map(a => a.program).filter(Boolean);
  const joinUniversities = Array.isArray((center as any).associatedUniversities) ? (center as any).associatedUniversities : [];
  const joinPrograms = Array.isArray((center as any).allowedPrograms) ? (center as any).allowedPrograms : [];
  const mergedUniversities = mergeUniqueById(storedUniversities, allocUniversities, joinUniversities);
  const mergedPrograms = mergeUniqueById(storedPrograms, allocPrograms, joinPrograms);

  res.json({
    success: true,
    data: {
      center: {
        ...center,
        universities: mergedUniversities,
        programs: mergedPrograms,
        associatedUniversities: mergedUniversities,
        associatedUniversityIds: mergedUniversities,
        allowedProgramIds: mergedPrograms
      },
      enrollments,
      byProgram,
      stats
    }
  });
});

// Helper to resolve sales users for a branch manager
export async function getBranchSalesUsersHelper(user: any) {
  let branch = null;
  if (user.branchId) {
    branch = await prisma.branch.findUnique({
      where: { id: user.branchId },
      include: { salesDept: true, operationsDept: true }
    });
  }
  if (!branch) {
    branch = await prisma.branch.findFirst({
      where: { branchManagerId: user.id },
      include: { salesDept: true, operationsDept: true }
    });
  }

  if (!branch) return { branch: null, users: [] };

  const salesDeptId = branch.salesDeptId;
  const opsDeptId = branch.operationsDeptId;

  const users = await prisma.user.findMany({
    where: {
      organizationId: user.organizationId,
      status: { notIn: ['resigned', 'terminated'] },
      role: { notIn: ['student', 'center_admin', 'ops_admin', 'ops_sub_admin', 'finance_admin', 'finance_sub_admin', 'hr_admin'] },
      AND: [
        opsDeptId ? { departmentId: { not: opsDeptId } } : {},
        {
          OR: [
            ...(salesDeptId ? [
              { departmentId: salesDeptId },
              { subDepartment: { parentDeptId: salesDeptId } }
            ] : []),
            {
              branchId: branch.id,
              OR: [
                { department: { type: 'sales' } },
                { department: { name: { contains: 'Sales', mode: 'insensitive' } } },
                { role: { in: ['sales_admin', 'sales_sub_admin', 'bde', 'counselor', 'telecaller', 'employee'] } }
              ]
            }
          ]
        }
      ]
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      designation: true,
      departmentId: true,
      branchId: true,
      department: {
        select: {
          id: true,
          name: true,
          type: true
        }
      }
    },
    orderBy: { name: 'asc' }
  });

  return { branch, users };
}

// Sales users list for target assignment and management
export const getSalesUsers = asyncHandler(async (req: AuthRequest, res: Response) => {
  const isGlobalAuth = ['superadmin', 'org_admin', 'ceo', 'general_manager', 'project_manager'].includes(req.user.role);

  if (req.user.role === 'branch_manager') {
    const { branch, users } = await getBranchSalesUsersHelper(req.user);
    res.json({
      success: true,
      count: users.length,
      data: users,
      branch: branch ? { id: branch.id, name: branch.name, salesDeptId: branch.salesDeptId } : null
    });
    return;
  }

  if (isGlobalAuth) {
    const users = await prisma.user.findMany({
      where: {
        organizationId: req.user.organizationId,
        status: { notIn: ['resigned', 'terminated'] },
        role: { notIn: ['student', 'center_admin', 'ops_admin', 'ops_sub_admin', 'finance_admin', 'finance_sub_admin', 'hr_admin'] },
        OR: [
          { department: { type: 'sales' } },
          { department: { name: { contains: 'Sales', mode: 'insensitive' } } },
          { role: { in: ['sales_admin', 'sales_sub_admin', 'bde', 'counselor', 'telecaller'] } }
        ]
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        designation: true,
        departmentId: true,
        branchId: true,
        department: {
          select: {
            id: true,
            name: true,
            type: true
          }
        }
      },
      orderBy: { name: 'asc' }
    });

    res.json({ success: true, count: users.length, data: users });
    return;
  }

  // Other sales roles: exact My Team set plus self, minus never-targetable roles
  const users = await resolveTargetableUsers(req.user, req.user.organizationId);

  res.json({ success: true, count: users.length, data: users });
});

export const getTeamMembers = asyncHandler(async (req: AuthRequest, res: Response) => {
  const isAuth = ['superadmin', 'org_admin', 'ceo'].includes(req.user.role);
  let users;
  if (req.user.role === 'branch_manager') {
    const { users: branchSalesStaff } = await getBranchSalesUsersHelper(req.user);
    users = branchSalesStaff;
  } else if (isAuth) {
    users = await prisma.user.findMany({
      where: {
        organizationId: req.user.organizationId,
        status: { notIn: ['resigned', 'terminated'] },
        role: { in: ['sales_admin', 'sales_sub_admin', 'bde', 'counselor', 'employee'] },
        OR: [
          { department: { type: 'sales' } },
          { department: { name: { contains: 'Sales', mode: 'insensitive' } } }
        ]
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        designation: true,
        departmentId: true,
        department: { select: { id: true, name: true, type: true } }
      },
      orderBy: { name: 'asc' }
    });
  } else {
    const subordinateIds = await getAllSubordinateIds(req.user.id);
    users = await prisma.user.findMany({
      where: {
        id: { in: subordinateIds },
        status: { notIn: ['resigned', 'terminated'] }
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        designation: true,
        departmentId: true,
        department: { select: { id: true, name: true, type: true } }
      },
      orderBy: { name: 'asc' }
    });
  }
  res.json({ success: true, count: users.length, data: users });
});

export const reassignCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { studyCenterId } = req.params;
  const { newSalesUserId } = req.body;

  if (!newSalesUserId) {
    res.status(400).json({ success: false, message: 'New sales user ID is required' });
    return;
  }

  const center = await prisma.studyCenter.findUnique({
    where: { id: studyCenterId }
  });

  if (!center) {
    res.status(404).json({ success: false, message: 'Study center not found' });
    return;
  }

  const isAuth = ['superadmin', 'org_admin', 'ceo'].includes(req.user.role);
  if (req.user.role === 'branch_manager') {
    const scope = await getBranchScope(req.user);
    if (!scope.centerIds.includes(studyCenterId)) {
      res.status(403).json({ success: false, message: 'This center is not in your branch' });
      return;
    }
    if (!scope.staffIds.includes(newSalesUserId)) {
      res.status(403).json({ success: false, message: 'Target user is not in your branch' });
      return;
    }
  } else if (!isAuth) {
    const subordinateIds = await getAllSubordinateIds(req.user.id);
    if (!subordinateIds.includes(newSalesUserId)) {
      res.status(403).json({ success: false, message: 'You can only reassign to sales users on your team' });
      return;
    }
  } else {
    const targetUser = await prisma.user.findUnique({
      where: { id: newSalesUserId }
    });
    if (!targetUser || targetUser.organizationId !== req.user.organizationId) {
      res.status(400).json({ success: false, message: 'Invalid target user' });
      return;
    }
  }

  const updatedCenter = await prisma.studyCenter.update({
    where: { id: studyCenterId },
    data: { referredBy: newSalesUserId },
    include: {
      referrer: { select: { id: true, name: true, email: true, role: true } }
    }
  });

  res.json({ success: true, data: updatedCenter });
});

// Programs
export const getProgramsByUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const programs = await prisma.program.findMany({ where: { universityId: req.query.universityId as string } });
  const mapped = programs.map(p => ({
    ...p,
    courseType: mapPrismaToFrontendCourseType(p.courseType)
  }));
  res.json({ success: true, data: mapped });
});

// Sales Staff Admission Report
export const getSalesStaffAdmissionReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const isGlobalAuth = ['superadmin', 'org_admin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin'].includes(req.user.role);

  const selectedYear = req.query.year ? (req.query.year === 'all' ? 'all' : parseInt(req.query.year as string, 10)) : new Date().getFullYear();
  const selectedMonth = req.query.month ? (req.query.month === 'all' ? 'all' : parseInt(req.query.month as string, 10)) : 'all';
  const staffIdFilter = req.query.staffId && req.query.staffId !== 'all' ? (req.query.staffId as string) : null;
  const branchIdFilter = req.query.branchId && req.query.branchId !== 'all' ? (req.query.branchId as string) : null;
  const statusFilter = req.query.status && req.query.status !== 'all' ? (req.query.status as string) : null;
  const sessionIdFilter = req.query.sessionId && req.query.sessionId !== 'all' ? (req.query.sessionId as string) : null;
  const universityIdFilter = req.query.universityId && req.query.universityId !== 'all' ? (req.query.universityId as string) : null;
  const startDateFilter = req.query.startDate ? (req.query.startDate as string).trim() : '';
  const endDateFilter = req.query.endDate ? (req.query.endDate as string).trim() : '';
  const search = req.query.search ? (req.query.search as string).trim().toLowerCase() : '';

  const startDateObj = startDateFilter ? new Date(`${startDateFilter}T00:00:00.000Z`) : null;
  const endDateObj = endDateFilter ? new Date(`${endDateFilter}T23:59:59.999Z`) : null;
  const hasDateRange = Boolean(startDateObj || endDateObj);

  // Determine allowed active sales staff IDs (exclude resigned/terminated staff from rows & filter;
  // downline traversal below still walks resigned managers so historical admissions roll up to seniors)
  let staffWhere: any = {
    organizationId,
    status: { notIn: ['deleted', 'resigned', 'terminated'] as any },
    OR: [
      { role: { in: ['sales', 'sales_admin', 'sales_sub_admin', 'bde', 'bda', 'branch_manager', 'team_leader', 'counselor'] } },
      { department: { type: 'sales' } },
      { subDepartment: { parentDept: { type: 'sales' } } },
      { designationRef: { department: { type: 'sales' } } },
      { designationRef: { subDepartment: { parentDept: { type: 'sales' } } } }
    ]
  };

  let allowedStaffIds: string[] | null = null;
  if (req.user.role === 'branch_manager' || (isGlobalAuth && isBranchScopedUser(req.user))) {
    const scope = await getBranchScope(req.user);
    allowedStaffIds = scope.staffIds;
  } else if (!isGlobalAuth) {
    const teamUsers = await resolveSalesTeamUsers(req.user, organizationId);
    allowedStaffIds = Array.from(new Set([req.user.id, ...teamUsers.map(u => u.id)]));
  } else if (branchIdFilter) {
    const scope = await getBranchScopeByBranchId(organizationId, branchIdFilter);
    allowedStaffIds = scope.staffIds;
  }

  if (allowedStaffIds !== null) {
    staffWhere.id = { in: allowedStaffIds };
  }

  const [rawSalesStaff, allBranchesScope, allOrgUsers, allOrgDesignations] = await Promise.all([
    prisma.user.findMany({
      where: staffWhere,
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
        branch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        designationRef: {
          select: {
            id: true,
            title: true,
            branchId: true,
            branch: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } }
          }
        }
      },
      orderBy: { name: 'asc' }
    }),
    getAllBranchesScope(organizationId),
    prisma.user.findMany({
      where: { organizationId, status: { not: 'deleted' } },
      select: { id: true, reportingTo: true, designationId: true, branchId: true, designationRef: { select: { branchId: true } } }
    }),
    prisma.designation.findMany({
      where: { organizationId, status: { not: 'deleted' } },
      select: { id: true, parentDesignationId: true, branchId: true }
    })
  ]);

  const salesStaff = rawSalesStaff.map(({ designationRef, ...s }) => {
    const resolvedBranch = allBranchesScope.staffBranchMap[s.id];
    return {
      ...s,
      designationRef,
      designation: s.designation || designationRef?.title || null,
      branch: s.branch || designationRef?.branch || (resolvedBranch ? { id: resolvedBranch.branchId, name: resolvedBranch.branchName } : null),
      department: s.department || designationRef?.department || null
    };
  });

  // Build effective downline team staff IDs for each sales staff / leader (TL, Asst BDM, BDM, Branch Manager)
  const downlineByStaffId = new Map<string, Set<string>>();
  for (const s of salesStaff) {
    const teamSet = new Set<string>([s.id]);
    const sBranchId = s.branchId || s.designationRef?.branchId || s.branch?.id || null;
    const isBM =
      s.role === 'branch_manager' ||
      /branch\s*manager/i.test(s.designation || '') ||
      allBranchesScope.branches.some((b: any) => b.branchManagerId === s.id);

    if (isBM) {
      const mb =
        allBranchesScope.branches.find((b: any) => b.branchManagerId === s.id) ||
        (sBranchId ? allBranchesScope.branches.find((b: any) => b.id === sBranchId) : null);
      if (mb && allBranchesScope.branchScopes[mb.id]) {
        allBranchesScope.branchScopes[mb.id].staffIds.forEach((id: string) => teamSet.add(id));
      }
    }

    const rq = [s.id];
    while (rq.length > 0) {
      const curr = rq.shift()!;
      for (const u of allOrgUsers) {
        if (u.reportingTo === curr && !teamSet.has(u.id)) {
          teamSet.add(u.id);
          rq.push(u.id);
        }
      }
    }

    if (s.designationId) {
      const childDesigIds = new Set<string>();
      const dq = [s.designationId];
      while (dq.length > 0) {
        const cd = dq.shift()!;
        for (const d of allOrgDesignations) {
          if (d.parentDesignationId === cd && !childDesigIds.has(d.id)) {
            childDesigIds.add(d.id);
            dq.push(d.id);
          }
        }
      }
      for (const u of allOrgUsers) {
        if (u.designationId && childDesigIds.has(u.designationId)) {
          const uBranch = u.branchId || u.designationRef?.branchId || allBranchesScope.staffBranchMap[u.id]?.branchId || null;
          if (!sBranchId || !uBranch || uBranch === sBranchId) {
            teamSet.add(u.id);
          }
        }
      }
    }

    const rq2 = Array.from(teamSet);
    while (rq2.length > 0) {
      const curr = rq2.shift()!;
      for (const u of allOrgUsers) {
        if (u.reportingTo === curr && !teamSet.has(u.id)) {
          teamSet.add(u.id);
          rq2.push(u.id);
        }
      }
    }

    downlineByStaffId.set(s.id, teamSet);
  }

  // If staffIdFilter is selected, include that staff member and their downline in the active view
  const activeViewStaffIds = staffIdFilter
    ? (downlineByStaffId.get(staffIdFilter) || new Set<string>([staffIdFilter]))
    : null;

  const staffIds = Array.from(
    new Set(
      salesStaff.flatMap(s => Array.from(downlineByStaffId.get(s.id) || [s.id]))
    )
  );

  // Fetch all study centers referred by these sales staff members
  const studyCenters = await prisma.studyCenter.findMany({
    where: {
      organizationId,
      referredBy: { in: staffIds }
    },
    select: {
      id: true,
      name: true,
      code: true,
      referredBy: true
    }
  });

  const centerToStaffMap = new Map<string, string>();
  const staffToCenterCountMap = new Map<string, number>();
  for (const c of studyCenters) {
    if (c.referredBy) {
      centerToStaffMap.set(c.id, c.referredBy);
      staffToCenterCountMap.set(c.referredBy, (staffToCenterCountMap.get(c.referredBy) || 0) + 1);
    }
  }

  const allReferredCenterIds = Array.from(centerToStaffMap.keys());

  // Fetch enrollments tied to sales staff (via salesUserId, studyCenter.referredBy, or student.referredBy)
  const enrollmentWhere: any = {
    organizationId,
    OR: [
      { salesUserId: { in: staffIds } },
      ...(allReferredCenterIds.length > 0 ? [{ studyCenterId: { in: allReferredCenterIds } }] : []),
      { student: { referredBy: { in: staffIds } } }
    ]
  };

  if (statusFilter) {
    enrollmentWhere.status = statusFilter;
  }

  const [allEnrollments, availableSessions, availableUniversities] = await Promise.all([
    prisma.enrollment.findMany({
      where: enrollmentWhere,
      include: {
        program: {
          select: {
            id: true,
            name: true,
            code: true,
            universityId: true,
            university: { select: { id: true, name: true, code: true } }
          }
        },
        studyCenter: {
          select: {
            id: true,
            name: true,
            code: true,
            referredBy: true
          }
        },
        session: { select: { id: true, name: true } },
        salesUser: { select: { id: true, name: true, email: true } },
        student: { select: { id: true, name: true, email: true, referredBy: true } }
      },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.admissionSession.findMany({
      where: {
        organizationId,
        ...(isBranchScopedUser(req.user) && (req.user.managedBranch?.id || req.user.branchId || req.user.designationRef?.branchId)
          ? {
              university: {
                OR: [
                  { allowedBranches: { some: { id: req.user.managedBranch?.id || req.user.branchId || req.user.designationRef?.branchId } } },
                  { allowedBranches: { none: {} } }
                ]
              }
            }
          : {})
      },
      select: { id: true, name: true, universityId: true },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.university.findMany({
      where: {
        organizationId,
        ...(isBranchScopedUser(req.user) && (req.user.managedBranch?.id || req.user.branchId || req.user.designationRef?.branchId)
          ? {
              OR: [
                { allowedBranches: { some: { id: req.user.managedBranch?.id || req.user.branchId || req.user.designationRef?.branchId } } },
                { allowedBranches: { none: {} } }
              ]
            }
          : {})
      },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' }
    })
  ]);

  // Calculate year bounds for availableYears
  const yearsSet = new Set<number>();
  yearsSet.add(new Date().getFullYear());
  for (const e of allEnrollments) {
    const d = e.admissionDate || e.enrolledAt || e.createdAt;
    if (d) yearsSet.add(new Date(d).getFullYear());
  }
  const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

  // Group enrollments per sales staff (rolling up downline team members into TLs, Asst BDMs, BDMs, and Branch Managers)
  const staffMetricsMap = new Map<string, {
    totalAdmissions: number;
    enrolledCount: number;
    pendingCount: number;
    rejectedCount: number;
    totalRevenue: number;
    monthlyTrend: number[];
    admissions: any[];
  }>();

  for (const s of salesStaff) {
    staffMetricsMap.set(s.id, {
      totalAdmissions: 0,
      enrolledCount: 0,
      pendingCount: 0,
      rejectedCount: 0,
      totalRevenue: 0,
      monthlyTrend: Array(12).fill(0),
      admissions: []
    });
  }

  // Compute rolled-up study centers count per staff (own + downline team)
  const rolledUpCenterCountMap = new Map<string, number>();
  for (const s of salesStaff) {
    const teamIds = downlineByStaffId.get(s.id) || new Set([s.id]);
    let count = 0;
    for (const tid of teamIds) {
      count += staffToCenterCountMap.get(tid) || 0;
    }
    rolledUpCenterCountMap.set(s.id, count);
  }

  const filteredAdmissionsList: any[] = [];
  let dedupTotalAdmissions = 0;
  let dedupEnrolled = 0;
  let dedupPending = 0;
  let dedupRejected = 0;
  let dedupRevenue = 0;

  for (const e of allEnrollments) {
    // Determine which leaf staff member this enrollment belongs to
    let leafStaffId = e.salesUserId;
    if (!leafStaffId && e.studyCenterId) {
      leafStaffId = centerToStaffMap.get(e.studyCenterId) || null;
    }
    if (!leafStaffId && e.student?.referredBy) {
      leafStaffId = e.student.referredBy;
    }

    if (!leafStaffId) continue;

    // If filtered by a specific staff member (or manager/TL/BM), check if leafStaffId is in their team
    if (activeViewStaffIds && !activeViewStaffIds.has(leafStaffId)) {
      continue;
    }

    // Find all salesStaff entries whose teamSet contains leafStaffId
    const matchingStaffIds: string[] = [];
    for (const s of salesStaff) {
      if (staffIdFilter && s.id !== staffIdFilter && !activeViewStaffIds?.has(s.id)) continue;
      const teamIds = downlineByStaffId.get(s.id);
      if (teamIds && teamIds.has(leafStaffId)) {
        matchingStaffIds.push(s.id);
      }
    }

    if (matchingStaffIds.length === 0) continue;

    // Apply Session filter
    if (sessionIdFilter) {
      const eSessionId = e.sessionId || e.session?.id || '';
      if (eSessionId !== sessionIdFilter) continue;
    }

    // Apply University filter
    if (universityIdFilter) {
      const eUniversityId = e.program?.universityId || e.program?.university?.id || '';
      if (eUniversityId !== universityIdFilter) continue;
    }

    const dateVal = e.admissionDate || e.enrolledAt || e.createdAt;
    const admissionDate = new Date(dateVal);
    const admissionYear = admissionDate.getFullYear();
    const admissionMonth = admissionDate.getMonth() + 1; // 1-12

    // Apply Date Range (From / To) or Year & Month filters
    let matchesDate = true;
    if (hasDateRange) {
      if (startDateObj && admissionDate < startDateObj) matchesDate = false;
      if (endDateObj && admissionDate > endDateObj) matchesDate = false;
    } else {
      const matchesYear = selectedYear === 'all' || admissionYear === selectedYear;
      const matchesMonth = selectedMonth === 'all' || admissionMonth === selectedMonth;
      matchesDate = matchesYear && matchesMonth;
    }

    const REJECTED_STATUSES = ['rejected', 'department_rejected', 'ops_rejected', 'university_rejected', 'cancelled', 'dropout', 'refunded'];
    const isRejectedStatus = REJECTED_STATUSES.includes(String(e.status || '').toLowerCase());
    const includeRejectedInTotals = Boolean(statusFilter && REJECTED_STATUSES.includes(statusFilter.toLowerCase()));

    // Monthly trend is tracked for the selected year (or current year if 'all')
    const trendYear = selectedYear === 'all' ? new Date().getFullYear() : selectedYear;
    if (admissionYear === trendYear && (!isRejectedStatus || includeRejectedInTotals)) {
      for (const mStaffId of matchingStaffIds) {
        const metrics = staffMetricsMap.get(mStaffId);
        if (metrics) metrics.monthlyTrend[admissionMonth - 1] += 1;
      }
    }

    if (matchesDate) {
      const fee = Number(e.totalFee) || 0;
      const leafStaffObj = salesStaff.find(s => s.id === leafStaffId);
      const admissionItem = {
        id: e.id,
        enrollmentNumber: e.enrollmentNumber || 'N/A',
        studentName: e.studentName,
        studentEmail: e.studentEmail,
        studentPhone: e.studentPhone,
        programName: e.program?.name || 'N/A',
        programCode: e.program?.code || '',
        universityName: e.program?.university?.name || 'N/A',
        sessionName: e.session?.name || 'N/A',
        studyCenterName: e.studyCenter?.name || 'Direct',
        studyCenterCode: e.studyCenter?.code || '',
        status: e.status,
        admissionDate: dateVal,
        totalFee: fee,
        salesStaff: {
          id: leafStaffId,
          name: leafStaffObj?.name || e.salesUser?.name || 'Unknown',
          email: leafStaffObj?.email || e.salesUser?.email || '',
          role: leafStaffObj?.role || ''
        }
      };

      // Apply search filter if specified
      if (search) {
        const matchesSearch = 
          admissionItem.studentName.toLowerCase().includes(search) ||
          admissionItem.enrollmentNumber.toLowerCase().includes(search) ||
          admissionItem.studyCenterName.toLowerCase().includes(search) ||
          admissionItem.programName.toLowerCase().includes(search) ||
          admissionItem.universityName.toLowerCase().includes(search) ||
          admissionItem.sessionName.toLowerCase().includes(search) ||
          admissionItem.salesStaff.name.toLowerCase().includes(search);
        if (!matchesSearch) continue;
      }

      // Credit each matching staff member (leaf + their TL / Asst BDM / Branch Manager)
      for (const mStaffId of matchingStaffIds) {
        const metrics = staffMetricsMap.get(mStaffId);
        if (!metrics) continue;
        if (e.status === 'enrolled') {
          metrics.enrolledCount += 1;
          metrics.totalAdmissions += 1;
          metrics.totalRevenue += fee;
        } else if (isRejectedStatus) {
          metrics.rejectedCount += 1;
          if (includeRejectedInTotals) {
            metrics.totalAdmissions += 1;
            metrics.totalRevenue += fee;
          }
        } else {
          metrics.pendingCount += 1;
          metrics.totalAdmissions += 1;
          metrics.totalRevenue += fee;
        }
        metrics.admissions.push(admissionItem);
      }

      // Track deduplicated overall totals
      if (e.status === 'enrolled') {
        dedupEnrolled += 1;
        dedupTotalAdmissions += 1;
        dedupRevenue += fee;
      } else if (isRejectedStatus) {
        dedupRejected += 1;
        if (includeRejectedInTotals) {
          dedupTotalAdmissions += 1;
          dedupRevenue += fee;
        }
      } else {
        dedupPending += 1;
        dedupTotalAdmissions += 1;
        dedupRevenue += fee;
      }

      if (!isRejectedStatus || includeRejectedInTotals) {
        filteredAdmissionsList.push(admissionItem);
      }
    }
  }

  // Construct staff summary list (filtered to selected staff + downline if staffIdFilter is set)
  const visibleSalesStaff = staffIdFilter
    ? salesStaff.filter(s => s.id === staffIdFilter || activeViewStaffIds?.has(s.id))
    : salesStaff;

  const staffSummary = visibleSalesStaff.map(({ designationRef: _dr, ...s }) => {
    const metrics = staffMetricsMap.get(s.id)!;
    const conversionRate = metrics.totalAdmissions > 0 
      ? Math.round((metrics.enrolledCount / metrics.totalAdmissions) * 100) 
      : 0;
    return {
      staff: s,
      studyCentersCount: rolledUpCenterCountMap.get(s.id) || 0,
      totalAdmissions: metrics.totalAdmissions,
      enrolledCount: metrics.enrolledCount,
      pendingCount: metrics.pendingCount,
      rejectedCount: metrics.rejectedCount,
      totalRevenue: metrics.totalRevenue,
      conversionRate,
      monthlyTrend: metrics.monthlyTrend,
      admissionsCount: metrics.admissions.length
    };
  }).sort((a, b) => b.totalAdmissions - a.totalAdmissions);

  // Deduplicated overall summary
  const overallSummary = {
    totalStaff: visibleSalesStaff.length,
    totalAdmissions: dedupTotalAdmissions,
    totalEnrolled: dedupEnrolled,
    totalPending: dedupPending,
    totalRejected: dedupRejected,
    totalRevenue: dedupRevenue,
    avgConversionRate: dedupTotalAdmissions > 0
      ? Math.round((dedupEnrolled / dedupTotalAdmissions) * 100)
      : 0
  };

  res.json({
    success: true,
    data: {
      staffSummary,
      overallSummary,
      admissions: filteredAdmissionsList,
      availableYears,
      availableSessions,
      availableUniversities,
      filters: {
        year: selectedYear,
        month: selectedMonth,
        staffId: staffIdFilter,
        status: statusFilter,
        sessionId: sessionIdFilter,
        universityId: universityIdFilter,
        startDate: startDateFilter || null,
        endDate: endDateFilter || null
      }
    }
  });
});

