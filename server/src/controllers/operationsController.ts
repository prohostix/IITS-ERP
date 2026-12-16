// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { hashPassword, generateUserId } from '../utils/authUtils.js';
import { mapFrontendToPrismaCourseType, mapPrismaToFrontendCourseType } from '../utils/courseTypeHelper.js';
import { getBranchScope, resetBranchScope, getBranchScopeByBranchId, getAllBranchesScope, isBranchScopedUser } from '../utils/branchScope.js';
import { checkSubAdminSection, resolveEffectiveBranchScope } from '../utils/teamPermissions.js';

const getBranchUniversityFilter = (user: any) => {
  if (!isBranchScopedUser(user)) return null;
  const branchId = user.managedBranch?.id || user.branchId || user.designationRef?.branchId;
  if (!branchId) return null;
  return {
    OR: [
      { allowedBranches: { some: { id: branchId } } },
      { allowedBranches: { none: {} } }
    ]
  };
};

// Universities
export const getUniversities = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  const uniFilter = getBranchUniversityFilter(req.user);
  if (uniFilter) {
    where.AND = [uniFilter];
  }
  const universities = await prisma.university.findMany({
    where,
    include: { allowedBranches: true }
  });
  const mapped = universities.map(u => ({
    ...u,
    _id: u.id,
    allowedBranchIds: u.allowedBranches || []
  }));
  res.json({ success: true, count: mapped.length, data: mapped });
});
export const getUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const university = await prisma.university.findUnique({
    where: { id: req.params.id },
    include: { allowedBranches: true }
  });
  if (university && isBranchScopedUser(req.user)) {
    const branchId = req.user.managedBranch?.id || req.user.branchId || req.user.designationRef?.branchId;
    const allowed = university.allowedBranches || [];
    if (branchId && allowed.length > 0 && !allowed.some((b: any) => b.id === branchId)) {
      res.status(403).json({ success: false, message: 'Access denied: university not in your branch' });
      return;
    }
  }
  if (university) {
    (university as any)._id = university.id;
    (university as any).allowedBranchIds = university.allowedBranches || [];
  }
  res.json({ success: true, data: university });
});
export const createUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { allowedBranchIds, ...rest } = req.body;
  const data: any = { organizationId: req.user.organizationId };
  for (const field of ['name', 'code', 'address', 'contact', 'country', 'status', 'subDepartmentId', 'category', 'coordinatorName', 'optionalFields']) {
    if (rest[field] !== undefined) data[field] = rest[field];
  }
  let effectiveBranchIds = Array.isArray(allowedBranchIds) ? allowedBranchIds : [];
  if (effectiveBranchIds.length === 0 && isBranchScopedUser(req.user)) {
    const branchId = req.user.managedBranch?.id || req.user.branchId || req.user.designationRef?.branchId;
    if (branchId) effectiveBranchIds = [branchId];
  }
  const university = await prisma.university.create({
    data: {
      ...data,
      allowedBranches: effectiveBranchIds.length > 0
        ? { connect: effectiveBranchIds.map((id: string) => ({ id })) }
        : undefined
    }
  });
  res.status(201).json({ success: true, data: { ...university, _id: university.id } });
});
export const updateUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { allowedBranchIds, ...rest } = req.body;
  const data: any = {};
  for (const field of ['name', 'code', 'address', 'contact', 'country', 'status', 'subDepartmentId', 'category', 'coordinatorName', 'optionalFields']) {
    if (rest[field] !== undefined) data[field] = rest[field];
  }
  const university = await prisma.university.update({
    where: { id: req.params.id },
    data: {
      ...data,
      allowedBranches: allowedBranchIds
        ? { set: allowedBranchIds.map((id: string) => ({ id })) }
        : undefined
    }
  });
  res.json({ success: true, data: { ...university, _id: university.id } });
});
export const deleteUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const university = await prisma.university.findUnique({
    where: { id: req.params.id },
    include: {
      programs: {
        select: {
          id: true,
          _count: { select: { enrollments: true, students: true } }
        }
      },
      admissionSessions: {
        select: {
          id: true,
          _count: { select: { enrollments: true } }
        }
      }
    }
  });

  if (!university) {
    res.status(404).json({ success: false, message: 'University not found' });
    return;
  }

  // Check if any programs or sessions have active enrollments or students
  const totalEnrollments = university.programs.reduce((acc, p) => acc + p._count.enrollments, 0)
    + university.admissionSessions.reduce((acc, s) => acc + s._count.enrollments, 0);
  const totalStudents = university.programs.reduce((acc, p) => acc + p._count.students, 0);

  if (totalEnrollments > 0 || totalStudents > 0) {
    res.status(400).json({
      success: false,
      message: `Cannot delete university with existing students or enrollments (${totalStudents} students, ${totalEnrollments} enrollments). Please mark the university as inactive instead.`
    });
    return;
  }

  const programIds = university.programs.map(p => p.id);
  const sessionIds = university.admissionSessions.map(s => s.id);

  await prisma.$transaction(async (tx) => {
    // 1. Unlink university relations & many-to-many
    await tx.university.update({
      where: { id: req.params.id },
      data: {
        allowedBranches: { set: [] },
        studyCenters: { set: [] },
        assignedSubDepts: { set: [] }
      }
    });

    // 2. Unlink any users tied to this university
    await tx.user.updateMany({
      where: { universityId: req.params.id },
      data: { universityId: null }
    });

    // 3. Delete fee structures referencing this university or its programs/sessions
    await tx.programFeeStructure.deleteMany({
      where: {
        OR: [
          { universityId: req.params.id },
          ...(programIds.length > 0 ? [{ programId: { in: programIds } }] : []),
          ...(sessionIds.length > 0 ? [{ admissionSessionId: { in: sessionIds } }] : [])
        ]
      }
    });

    await tx.universityAuthFee.deleteMany({ where: { universityId: req.params.id } });
    await tx.universityAllocation.deleteMany({ where: { universityId: req.params.id } });
    await tx.universityWalletLedger.deleteMany({ where: { universityId: req.params.id } });
    await tx.centerUniversityAssignment.deleteMany({ where: { universityId: req.params.id } });
    await tx.universityLedger.deleteMany({ where: { universityId: req.params.id } });
    await tx.universityNotificationRule.deleteMany({ where: { universityId: req.params.id } });

    // 4. Delete program-level dependencies for this university's programs
    if (programIds.length > 0) {
      await tx.programMaterial.deleteMany({ where: { programId: { in: programIds } } });
      await tx.feeStructure.deleteMany({ where: { programId: { in: programIds } } });
      await tx.reregRule.deleteMany({ where: { programId: { in: programIds } } });
      await tx.centerProgramAssignment.deleteMany({ where: { programId: { in: programIds } } });
      await tx.program.deleteMany({ where: { id: { in: programIds } } });
    }

    // 5. Delete admission sessions for this university
    if (sessionIds.length > 0) {
      await tx.admissionSession.deleteMany({ where: { id: { in: sessionIds } } });
    }

    // 6. Delete the university itself
    await tx.university.delete({ where: { id: req.params.id } });
  });

  res.json({ success: true, data: {} });
});
export const activateUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const university = await prisma.university.update({ where: { id: req.params.id }, data: { status: 'active' as any } });
  res.json({ success: true, data: { ...university, _id: university.id } });
});

// Programs
export const getPrograms = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId, isDeleted: false };
  const uniFilter = getBranchUniversityFilter(req.user);
  if (uniFilter) {
    where.university = uniFilter;
  }
  const programs = await prisma.program.findMany({ 
    where, 
    include: {
      university: true,
      category: { select: { id: true, name: true, code: true, enforceBlock: true } }
    }
  });
  const mapped = programs.map(p => ({
    ...p,
    _id: p.id,
    courseType: mapPrismaToFrontendCourseType(p.courseType)
  }));
  res.json({ success: true, count: mapped.length, data: mapped });
});
export const getProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  const program = await prisma.program.findUnique({
    where: { id: req.params.id },
    include: {
      university: true,
      category: { select: { id: true, name: true, code: true, enforceBlock: true } }
    }
  });
  if (program) {
    (program as any)._id = program.id;
    program.courseType = mapPrismaToFrontendCourseType(program.courseType);
  }
  res.json({ success: true, data: program });
});
export const createProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.body.courseType) {
    req.body.courseType = mapFrontendToPrismaCourseType(req.body.courseType);
  }
  let { universityId } = req.body;
  if (!universityId) {
    const defaultUni = await prisma.university.findFirst({ where: { organizationId: req.user.organizationId } });
    if (defaultUni) {
      universityId = defaultUni.id;
    }
  }
  const data: any = { organizationId: req.user.organizationId, universityId };
  for (const field of ['subDepartmentId', 'categoryId', 'name', 'code', 'courseType', 'duration', 'hasSemesters', 'semesters', 'status', 'specialisations', 'certificateRequirements']) {
    if (req.body[field] !== undefined) data[field] = req.body[field];
  }
  if (data.categoryId === '' || data.categoryId === 'none') data.categoryId = null;
  if (data.categoryId) {
    const cat = await prisma.programCategory.findFirst({ where: { id: data.categoryId, organizationId: req.user.organizationId }, select: { id: true } });
    if (!cat) {
      res.status(400).json({ success: false, message: 'Selected program category not found' });
      return;
    }
  }
  const program = await prisma.program.create({
    data,
    include: { university: true, category: { select: { id: true, name: true, code: true, enforceBlock: true } } }
  });
  program.courseType = mapPrismaToFrontendCourseType(program.courseType);
  res.status(201).json({ success: true, data: { ...program, _id: program.id } });
});
export const updateProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.body.courseType) {
    req.body.courseType = mapFrontendToPrismaCourseType(req.body.courseType);
  }
  const data: any = {};
  for (const field of ['universityId', 'subDepartmentId', 'categoryId', 'name', 'code', 'courseType', 'duration', 'hasSemesters', 'semesters', 'status', 'specialisations', 'certificateRequirements']) {
    if (req.body[field] !== undefined) data[field] = req.body[field];
  }
  if (data.categoryId === '' || data.categoryId === 'none') data.categoryId = null;
  if (data.categoryId) {
    const cat = await prisma.programCategory.findFirst({ where: { id: data.categoryId, organizationId: req.user.organizationId }, select: { id: true } });
    if (!cat) {
      res.status(400).json({ success: false, message: 'Selected program category not found' });
      return;
    }
  }
  const program = await prisma.program.update({
    where: { id: req.params.id },
    data,
    include: { university: true, category: { select: { id: true, name: true, code: true, enforceBlock: true } } }
  });
  program.courseType = mapPrismaToFrontendCourseType(program.courseType);
  res.json({ success: true, data: { ...program, _id: program.id } });
});
export const deleteProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  const program = await prisma.program.findUnique({
    where: { id: req.params.id },
    include: { _count: { select: { enrollments: true } } }
  });

  if (!program) {
    res.status(404).json({ success: false, message: 'Program not found' });
    return;
  }

  if (program._count.enrollments > 0) {
    res.status(400).json({ success: false, message: 'Cannot delete program with active enrollments. Consider marking it as inactive.' });
    return;
  }

  await prisma.program.update({
    where: { id: req.params.id },
    data: { isDeleted: true, status: 'inactive' }
  });
  res.json({ success: true, data: {} });
});
export const activateProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  const program = await prisma.program.update({ where: { id: req.params.id }, data: { status: 'active' as any } });
  program.courseType = mapPrismaToFrontendCourseType(program.courseType);
  res.json({ success: true, data: { ...program, _id: program.id } });
});

export const PENDING_CENTER_STATUSES = ['pending', 'pending_verification', 'pending_payment'];
export const DEACTIVE_CENTER_STATUSES = ['inactive', 'suspended', 'deactive', 'rejected'];

export async function buildStudyCentersWhere(req: AuthRequest) {
  const where: any = { organizationId: req.user.organizationId };
  const effScope = await resolveEffectiveBranchScope(req.user);
  if (effScope) {
    where.id = { in: effScope.centerIds };
  } else if (req.query.branchId && req.query.branchId !== 'all') {
    const scope = await getBranchScopeByBranchId(req.user.organizationId, req.query.branchId as string);
    where.id = { in: scope.centerIds };
  }
  if (req.query.universityId && req.query.universityId !== 'all') {
    where.universityIds = { has: req.query.universityId as string };
  }
  return where;
}

export function aggregateStudyCenterStatusCounts(
  groups: Array<{ status: string | null; _count: { _all: number } }>
) {
  let total = 0;
  let active = 0;
  let pending = 0;
  let deactive = 0;
  for (const row of groups) {
    const count = row._count?._all ?? 0;
    total += count;
    const st = (row.status || '').toLowerCase();
    if (st === 'active') active += count;
    else if (PENDING_CENTER_STATUSES.includes(st)) pending += count;
    else if (DEACTIVE_CENTER_STATUSES.includes(st)) deactive += count;
  }
  return { total, active, pending, deactive };
}

// Study Centers
export const getStudyCenterCounts = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'centers'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const where = await buildStudyCentersWhere(req);
  const grouped = await prisma.studyCenter.groupBy({
    by: ['status'],
    where,
    _count: { _all: true },
  });
  const counts = aggregateStudyCenterStatusCounts(grouped);
  res.json({ success: true, ...counts, data: counts });
});

export const getStudyCenters = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'centers'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const where = await buildStudyCentersWhere(req);
  const statusParam = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : '';
  if (statusParam === 'active') {
    where.status = 'active';
  } else if (statusParam === 'pending') {
    where.status = { in: PENDING_CENTER_STATUSES };
  } else if (statusParam === 'deactive') {
    where.status = { in: DEACTIVE_CENTER_STATUSES };
  }
  const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
  const queryWhere: any = rawSearch
    ? {
        AND: [
          where,
          {
            OR: [
              { name: { contains: rawSearch, mode: 'insensitive' } },
              { code: { contains: rawSearch, mode: 'insensitive' } },
              { email: { contains: rawSearch, mode: 'insensitive' } },
              { address: { contains: rawSearch, mode: 'insensitive' } },
              { city: { contains: rawSearch, mode: 'insensitive' } },
              { branchName: { contains: rawSearch, mode: 'insensitive' } },
              { referrer: { is: { name: { contains: rawSearch, mode: 'insensitive' } } } },
            ],
          },
        ],
      }
    : where;
  const { page, limit, skip, take } = parsePagination(req.query as Record<string, unknown>);
  const [centers, total, allBranchesScope] = await Promise.all([
    prisma.studyCenter.findMany({
      where: queryWhere,
      skip,
      take,
      orderBy: { createdAt: 'desc' },
      include: {
        referrer: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            branch: { select: { id: true, name: true } },
            designationRef: {
              include: {
                branch: { select: { id: true, name: true } }
              }
            }
          }
        }
      }
    }),
    prisma.studyCenter.count({ where: queryWhere }),
    getAllBranchesScope(req.user.organizationId)
  ]);
  const mapped = centers.map(c => {
    const resolvedBranch = allBranchesScope.centerBranchMap[c.id] || (c.referredBy ? allBranchesScope.staffBranchMap[c.referredBy] : null);
    const fallbackName = c.referrer?.branch?.name || c.referrer?.designationRef?.branch?.name || c.branchName?.trim() || '';
    return {
      ...c,
      _id: c.id,
      resolvedBranchId: resolvedBranch?.branchId || c.referrer?.branch?.id || c.referrer?.designationRef?.branch?.id || null,
      resolvedBranchName: resolvedBranch?.branchName || fallbackName || null,
      branchName: c.branchName || resolvedBranch?.branchName || fallbackName || null
    };
  });
  const pagination = buildPaginationMeta(total, page, limit);
  res.json({ success: true, count: mapped.length, ...pagination, pagination, data: mapped });
});

export const getStudyCenterOptions = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'centers'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const where = await buildStudyCentersWhere(req);
  const statusParam = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : '';
  if (statusParam === 'active') {
    where.status = 'active';
  } else if (statusParam === 'pending') {
    where.status = { in: PENDING_CENTER_STATUSES };
  } else if (statusParam === 'deactive') {
    where.status = { in: DEACTIVE_CENTER_STATUSES };
  }
  const [centers, allBranchesScope] = await Promise.all([
    prisma.studyCenter.findMany({
      where,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        code: true,
        status: true,
        branchName: true,
        referredBy: true,
        referrer: {
          select: {
            id: true,
            name: true,
            branch: { select: { id: true, name: true } },
            designationRef: {
              select: {
                branch: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    }),
    getAllBranchesScope(req.user.organizationId),
  ]);
  const mapped = centers.map((c: any) => {
    const resolvedBranch =
      allBranchesScope.centerBranchMap[c.id] ||
      (c.referredBy ? allBranchesScope.staffBranchMap[c.referredBy] : null);
    const fallbackName =
      c.referrer?.branch?.name ||
      c.referrer?.designationRef?.branch?.name ||
      c.branchName?.trim() ||
      '';
    return {
      id: c.id,
      name: c.name,
      code: c.code,
      status: c.status,
      branchName: c.branchName || resolvedBranch?.branchName || fallbackName || null,
      resolvedBranchId:
        resolvedBranch?.branchId ||
        c.referrer?.branch?.id ||
        c.referrer?.designationRef?.branch?.id ||
        null,
      resolvedBranchName: resolvedBranch?.branchName || fallbackName || null,
    };
  });
  res.json({ success: true, count: mapped.length, data: mapped });
});
export const getStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'finance_sub_admin' && !(await checkSubAdminSection(req.user, 'centers'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const effScope = await resolveEffectiveBranchScope(req.user);
  if (effScope) {
    if (!effScope.centerIds.includes(req.params.id)) {
      res.status(403).json({ success: false, message: 'This study center is not in your branch' });
      return;
    }
  }
  const center = await prisma.studyCenter.findUnique({
    where: { id: req.params.id },
    include: {
      referrer: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          branch: { select: { id: true, name: true } },
          designationRef: {
            include: {
              branch: { select: { id: true, name: true } }
            }
          }
        }
      }
    }
  });
  if (center) {
    (center as any)._id = center.id;
  }
  res.json({ success: true, data: center });
});
export const createStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const isBranchMgr = req.user.role === 'branch_manager';
  let branchScopeData = null;
  if (isBranchMgr) {
    branchScopeData = await getBranchScope(req.user);
  }
  const SALES_ROLES = ['sales_admin', 'sales_sub_admin', 'bde', 'bda', 'team_leader', 'sales', 'counselor'];
  const isSales = SALES_ROLES.includes(req.user.role) || (req.user.role === 'employee' && (req.user as any).department?.type === 'sales');
  const { name, referredById, ...restBody } = req.body;
  const email = req.body.email || req.body.contactEmail;

  if (!email) {
    res.status(400).json({ success: false, message: 'Email or contactEmail is required' });
    return;
  }

  // 1. Validate / generate unique center code
  let centerCode = (req.body.code || '').trim().toUpperCase();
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
    const existingCode = await prisma.studyCenter.findFirst({
      where: { organizationId: req.user.organizationId, code: centerCode }
    });
    if (existingCode) {
      res.status(400).json({
        success: false,
        message: `A study center with code "${centerCode}" already exists. Please choose a unique code.`
      });
      return;
    }
  }

  // Check if user email already exists
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    res.status(400).json({ success: false, message: 'A user with this email already exists' });
    return;
  }

  // 2. Generate credentials
  const rawPassword = `Center@${Math.floor(1000 + Math.random() * 9000)}`;
  const hashedPassword = await hashPassword(rawPassword);
  const userId = await generateUserId();

  // 3. Create in transaction
  const centerWithCreds = await prisma.$transaction(async (tx) => {
    const allowedFields = [
      'name', 'code', 'address', 'city', 'state',
      'universityIds', 'programIds', 'coordinatorName', 'branchName',
      'allowInternalMarks', 'customEnrollmentFields'
    ];
    const initialStatus = isSales ? 'pending_verification' : (req.body.status || 'active');
    const assignedReferrer = isBranchMgr
      ? (referredById && referredById !== '__none__' && referredById !== 'null' ? referredById : req.user.id)
      : (isSales ? (referredById && referredById !== '__none__' && referredById !== 'null' ? referredById : req.user.id) : (referredById === 'null' || referredById === '__none__' || !referredById ? null : referredById));
    const assignedBranchName = req.body.branchName || branchScopeData?.branchName || null;

    const dbData: any = {
      organizationId: req.user.organizationId,
      name: name || 'Study Center',
      code: centerCode,
      status: initialStatus,
      referredBy: assignedReferrer,
      credentials: { userId, password: rawPassword },
      email,
      coordinatorName: req.body.coordinatorName || null,
      branchName: assignedBranchName,
      contact: req.body.contact || req.body.contactPhone || req.body.contactPerson || 'Not Provided'
    };

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) dbData[field] = req.body[field];
    }
    dbData.code = centerCode; // guarantee validated unique code
    dbData.status = initialStatus; // guarantee sales-created centers always start as pending_verification

    const center = await tx.studyCenter.create({ 
      data: dbData
    });

    // Provision wallet if active
    if (initialStatus === 'active') {
      await tx.studyCenterWallet.upsert({
        where: { studyCenterId: center.id },
        create: {
          studyCenterId: center.id,
          organizationId: req.user.organizationId,
          balance: 0
        },
        update: {}
      });
    }

    // Create center admin user
    await tx.user.create({
      data: {
        userId,
        email,
        password: hashedPassword,
        name: `${name || 'Center'} Admin`,
        role: 'center_admin',
        organizationId: req.user.organizationId,
        studyCenterId: center.id,
        phone: dbData.contact,
        status: 'active' as any
      }
    });

    return { ...center, _id: center.id, credentials: { userId, password: rawPassword } };
  });

  if (isBranchMgr) {
    resetBranchScope(req.user);
  }

  res.status(201).json({ success: true, data: centerWithCreds });
});
export const updateStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { referredById, id, _id, code, ...rest } = req.body;
  const data: any = {
    ...rest,
    referredBy: referredById === '__none__' || !referredById ? null : referredById
  };

  if (code) {
    const cleanCode = code.trim().toUpperCase();
    const existingCode = await prisma.studyCenter.findFirst({
      where: {
        organizationId: req.user.organizationId,
        code: cleanCode,
        NOT: { id: req.params.id }
      }
    });
    if (existingCode) {
      res.status(400).json({
        success: false,
        message: `A study center with code "${cleanCode}" already exists. Please choose a unique code.`
      });
      return;
    }
    data.code = cleanCode;
  }

  const center = await prisma.studyCenter.update({ where: { id: req.params.id }, data });
  res.json({ success: true, data: { ...center, _id: center.id } });
});

export const updateBranchSettings = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { branchName, ...settings } = req.body;
  if (!branchName) {
    res.status(400).json({ success: false, message: 'branchName is required' });
    return;
  }
  
  const centers = await prisma.studyCenter.findMany({
    where: {
      organizationId: req.user.organizationId,
      OR: [
        { branchName },
        { referrer: { branch: { name: branchName } } },
        { referrer: { designationRef: { branch: { name: branchName } } } }
      ]
    },
    select: { id: true }
  });

  const centerIds = centers.map(c => c.id);
  let count = 0;
  if (centerIds.length > 0) {
    const result = await prisma.studyCenter.updateMany({
      where: { id: { in: centerIds } },
      data: settings
    });
    count = result.count;
  }

  res.json({ success: true, message: `Updated ${count} center(s) in branch "${branchName}"`, count });
});
export const deleteStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.findUnique({
    where: { id: req.params.id },
    include: {
      _count: {
        select: {
          students: true,
          enrollments: true,
          invoices: true
        }
      }
    }
  });

  if (!center) {
    res.status(404).json({ success: false, message: 'Study center not found' });
    return;
  }

  if (center._count.students > 0 || center._count.enrollments > 0) {
    res.status(400).json({
      success: false,
      message: `Cannot delete study center with existing students (${center._count.students}) or enrollments (${center._count.enrollments}). Please suspend or deactivate the center instead.`
    });
    return;
  }

  await prisma.$transaction(async (tx) => {
    // 1. Unlink universities, programs, and sub-departments
    await tx.studyCenter.update({
      where: { id: req.params.id },
      data: {
        associatedUniversities: { set: [] },
        allowedPrograms: { set: [] },
        assignedSubDepts: { set: [] }
      }
    });

    // 2. Unlink any users tied to this study center
    await tx.user.updateMany({
      where: { studyCenterId: req.params.id },
      data: { studyCenterId: null }
    });

    // 3. Delete center allocations, top-ups, and wallet
    await tx.universityAllocation.deleteMany({ where: { centerId: req.params.id } });
    await tx.programAllocation.deleteMany({ where: { centerId: req.params.id } });
    await tx.commissionOut.deleteMany({ where: { studyCenterId: req.params.id } });
    await tx.walletTopUp.deleteMany({ where: { studyCenterId: req.params.id } });
    await tx.enrollmentPayment.deleteMany({ where: { studyCenterId: req.params.id } });
    await tx.studyCenterWallet.deleteMany({ where: { studyCenterId: req.params.id } });

    // 4. Delete invoices if any remaining with 0 students
    await tx.invoice.deleteMany({ where: { centerId: req.params.id } });

    // 5. Delete the study center
    await tx.studyCenter.delete({ where: { id: req.params.id } });
  });

  res.json({ success: true, data: {} });
});
export const approveStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { remarks } = req.body || {};
  const center = await prisma.$transaction(async (tx) => {
    const sc = await tx.studyCenter.update({
      where: { id: req.params.id },
      data: {
        status: 'active' as any,
        verifiedBy: req.user.id,
        verifiedAt: new Date(),
        financeApprovedBy: req.user.id,
        financeApprovedAt: new Date(),
        opsRemarks: remarks || undefined
      }
    });

    // Ensure wallet exists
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

    return sc;
  });

  res.json({ success: true, data: { ...center, _id: center.id } });
});
export const suspendStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.update({ where: { id: req.params.id }, data: { status: 'suspended' as any } });
  res.json({ success: true, data: { ...center, _id: center.id } });
});

// Admission Sessions
export const getAdmissionSessions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  const uniFilter = getBranchUniversityFilter(req.user);
  if (uniFilter) {
    where.AND = [
      {
        OR: [
          { university: uniFilter },
          { program: { university: uniFilter } }
        ]
      }
    ];
  }
  if (req.query.universityId && req.query.universityId !== 'all') {
    where.universityId = req.query.universityId as string;
  }
  if (req.query.status && req.query.status !== 'all') {
    where.status = req.query.status as string;
  }
  const sessions = await prisma.admissionSession.findMany({ 
    where,
    include: {
      university: { select: { id: true, name: true, code: true } },
      program: { 
        select: { 
          id: true, 
          name: true, 
          code: true,
          university: { select: { id: true, name: true, code: true } }
        } 
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  const resolved = sessions.map((s: any) => ({
    ...s,
    university: s.university || s.program?.university || null
  }));

  res.json({ success: true, count: resolved.length, data: resolved });
});

export const getAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const session = await prisma.admissionSession.findUnique({
    where: { id: req.params.id },
    include: {
      university: { select: { id: true, name: true, code: true } },
      program: { select: { id: true, name: true, code: true } }
    }
  });
  res.json({ success: true, data: session });
});

export const createAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const data = { ...req.body, organizationId: req.user.organizationId };
  if (!data.universityId || data.universityId === 'none' || data.universityId.trim() === '') {
    res.status(400).json({ success: false, message: 'University is required. Sessions must be added against a university.' });
    return;
  }
  if (data.programId === '' || data.programId === 'none') data.programId = null;
  const session = await prisma.admissionSession.create({
    data,
    include: {
      university: { select: { id: true, name: true, code: true } },
      program: { select: { id: true, name: true, code: true } }
    }
  });
  res.status(201).json({ success: true, data: session });
});

export const updateAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const data = { ...req.body };
  if (data.universityId === 'none' || data.universityId === '') {
    delete data.universityId; // Prevent unsetting university
  }
  if (data.programId === '' || data.programId === 'none') data.programId = null;
  const session = await prisma.admissionSession.update({
    where: { id: req.params.id },
    data,
    include: {
      university: { select: { id: true, name: true, code: true } },
      program: { select: { id: true, name: true, code: true } }
    }
  });
  res.json({ success: true, data: session });
});

export const toggleAdmissionSessionStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const session = await prisma.admissionSession.findUnique({
    where: { id: req.params.id }
  });
  if (!session || session.organizationId !== req.user.organizationId) {
    res.status(404).json({ success: false, message: 'Admission session not found' });
    return;
  }
  const newStatus = session.status === 'active' ? 'inactive' : 'active';
  const updated = await prisma.admissionSession.update({
    where: { id: req.params.id },
    data: { status: newStatus },
    include: {
      university: { select: { id: true, name: true, code: true } },
      program: { select: { id: true, name: true, code: true } }
    }
  });
  res.json({
    success: true,
    data: updated,
    message: `Session ${newStatus === 'active' ? 'activated' : 'deactivated'} successfully`
  });
});
export const deleteAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const session = await prisma.admissionSession.findUnique({
    where: { id: req.params.id },
    include: {
      _count: {
        select: { enrollments: true }
      }
    }
  });

  if (!session) {
    res.status(404).json({ success: false, message: 'Admission session not found' });
    return;
  }

  const studentCount = await prisma.student.count({ where: { sessionId: req.params.id } });

  if (session._count.enrollments > 0 || studentCount > 0) {
    res.status(400).json({
      success: false,
      message: `Cannot delete admission session with active enrollments or students (${studentCount} students, ${session._count.enrollments} enrollments). Consider marking it as inactive.`
    });
    return;
  }

  await prisma.$transaction(async (tx) => {
    // Delete or unlink fee structures associated with this session
    await tx.programFeeStructure.deleteMany({ where: { admissionSessionId: req.params.id } });
    await tx.admissionSession.delete({ where: { id: req.params.id } });
  });

  res.json({ success: true, data: {} });
});
export const approveAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const session = await prisma.admissionSession.update({ where: { id: req.params.id }, data: { status: 'approved' as any, approvedBy: req.user.id, approvedAt: new Date() } });
  res.json({ success: true, data: session });
});

export const duplicateSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const originalSession = await prisma.admissionSession.findUnique({
    where: { id },
    include: { programFeeStructures: true }
  });

  if (!originalSession || originalSession.organizationId !== req.user.organizationId) {
    res.status(404).json({ success: false, message: 'Session not found' });
    return;
  }

  const newSession = await prisma.admissionSession.create({
    data: {
      organizationId: originalSession.organizationId,
      name: `${originalSession.name} (Copy)`,
      startDate: originalSession.startDate,
      endDate: originalSession.endDate,
      status: originalSession.status,
      programId: originalSession.programId,
      universityId: originalSession.universityId,
      studyCenterId: originalSession.studyCenterId,
      capacity: originalSession.capacity,
      createdBy: req.user.id,
      subDepartmentId: originalSession.subDepartmentId,
      reregPaymentClosingDate: originalSession.reregPaymentClosingDate,
      programFeeStructures: {
        create: originalSession.programFeeStructures.map(fee => ({
          level: fee.level,
          organizationId: fee.organizationId,
          universityId: fee.universityId,
          programId: fee.programId,
          specialisation: fee.specialisation,
          billingCycle: fee.billingCycle,
          baseFee: fee.baseFee,
          fullProgramFee: fee.fullProgramFee,
          oneTimeUniversityFee: (fee as any).oneTimeUniversityFee || 0,
          oneTimeCommission: (fee as any).oneTimeCommission || 0,
          universityFee: fee.universityFee,
          additionalFees: fee.additionalFees || [],
          feeBreakdown: fee.feeBreakdown || [],
          currency: fee.currency,
          commissionRate: fee.commissionRate,
          createdBy: req.user.id
        }))
      }
    }
  });

  res.status(201).json({ success: true, data: newSession });
});

// Internal Marks
export const getInternalMarks = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { branchId } = req.query;
  const orgId = req.user.organizationId;
  const where: any = { organizationId: orgId };
  if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    where.student = { centerId: { in: scope.centerIds } };
  } else if (branchId && branchId !== 'all') {
    const branchIds = String(branchId).split(',').map(b => b.trim()).filter(Boolean);
    const scopes = await Promise.all(branchIds.map(bid => getBranchScopeByBranchId(orgId, bid)));
    const branchCenterIds = Array.from(new Set(scopes.flatMap(s => s.centerIds)));
    where.student = { centerId: { in: branchCenterIds } };
  }
  const [marks, allBranchesScope] = await Promise.all([
    prisma.internalMark.findMany({
      where,
      include: {
        student: {
          include: {
            center: { select: { id: true, name: true, code: true, branchName: true } }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    }),
    getAllBranchesScope(orgId)
  ]);
  const mapped = marks.map((m: any) => {
    const cid = m.student?.center?.id || m.student?.centerId || '';
    const resolvedBranch = (cid && allBranchesScope.centerBranchMap[cid]) || null;
    const branchName = resolvedBranch?.branchName || m.student?.center?.branchName || 'Unassigned';
    return {
      ...m,
      branchId: resolvedBranch?.branchId || null,
      branchName,
      studentId: m.student ? { ...m.student, id: m.student.id } : m.studentId,
      studyCenterId: m.student?.center ? { ...m.student.center } : m.studyCenterId
    };
  });
  res.json({ success: true, count: mapped.length, data: mapped });
});
export const createInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const mark = await prisma.internalMark.create({ data: { ...req.body, organizationId: req.user.organizationId, enteredBy: req.user.id } });
  res.status(201).json({ success: true, data: mark });
});
export const updateInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const mark = await prisma.internalMark.update({ where: { id: req.params.id }, data: req.body });
  res.json({ success: true, data: mark });
});
export const deleteInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.internalMark.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Announcements
export const getAnnouncements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcements = await prisma.announcement.findMany({ where: { organizationId: req.user.organizationId }, orderBy: { createdAt: 'desc' } });
  res.json({ success: true, count: announcements.length, data: announcements });
});
export const getAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcement = await prisma.announcement.findUnique({ where: { id: req.params.id } });
  res.json({ success: true, data: announcement });
});
export const createAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcement = await prisma.announcement.create({ data: { ...req.body, organizationId: req.user.organizationId, createdById: req.user.id } });
  res.status(201).json({ success: true, data: announcement });
});
export const updateAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcement = await prisma.announcement.update({ where: { id: req.params.id }, data: req.body });
  res.json({ success: true, data: announcement });
});
export const deleteAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.announcement.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Onboarding
export const getPendingVerificationCenters = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = {
    organizationId: req.user.organizationId,
    status: { in: ['pending_verification', 'pending', 'pending_payment', 'ops_verified'] } as any
  };
  if (isBranchScopedUser(req.user)) {
    const scope = await getBranchScope(req.user);
    where.id = { in: scope.centerIds };
  } else if (req.query.branchId && req.query.branchId !== 'all') {
    const scope = await getBranchScopeByBranchId(req.user.organizationId, req.query.branchId as string);
    where.id = { in: scope.centerIds };
  }
  const [centers, allBranchesScope, universities] = await Promise.all([
    prisma.studyCenter.findMany({
      where,
      include: {
        verifier: {
          select: { id: true, name: true, email: true }
        },
        referrer: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            branch: { select: { id: true, name: true } },
            designationRef: {
              include: {
                branch: { select: { id: true, name: true } }
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    }),
    getAllBranchesScope(req.user.organizationId),
    prisma.university.findMany({
      where: { organizationId: req.user.organizationId },
      select: { id: true, name: true, code: true }
    })
  ]);
  const uniMap = new Map(universities.map(u => [u.id, u]));
  const mapped = centers.map(c => {
    const resolvedBranch = allBranchesScope.centerBranchMap[c.id] || (c.referredBy ? allBranchesScope.staffBranchMap[c.referredBy] : null);
    const fallbackName = c.referrer?.branch?.name || c.referrer?.designationRef?.branch?.name || c.branchName?.trim() || '';
    const uniIds = Array.isArray(c.universityIds) ? c.universityIds : [];
    const hydratedUnis = uniIds.map((uid: string) => uniMap.get(uid)).filter(Boolean);
    const docs = Array.isArray(c.pendingDocuments)
      ? (c.pendingDocuments as any[]).map(d => ({
          ...d,
          url: d.url || d.path || (d.filename ? `/uploads/${d.filename}` : '')
        }))
      : [];
    return {
      ...c,
      _id: c.id,
      associatedUniversityIds: hydratedUnis,
      pendingDocuments: docs,
      referredByUser: c.referrer || null,
      verifiedByUser: c.verifier || null,
      resolvedBranchId: resolvedBranch?.branchId || c.referrer?.branch?.id || c.referrer?.designationRef?.branch?.id || null,
      resolvedBranchName: resolvedBranch?.branchName || fallbackName || null,
      branchName: c.branchName || resolvedBranch?.branchName || fallbackName || null
    };
  });
  res.json({ success: true, data: mapped });
});
export const verifyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { action, remarks } = req.body;
  const isReject = action === 'reject';
  const isDirectActivate = action === 'activate';
  const newStatus = isReject ? 'rejected' : isDirectActivate ? 'active' : 'pending_payment';

  const center = await prisma.$transaction(async (tx) => {
    const sc = await tx.studyCenter.update({
      where: { id: req.params.id },
      data: {
        status: newStatus as any,
        verifiedBy: req.user.id,
        verifiedAt: new Date(),
        ...(isDirectActivate ? {
          financeApprovedBy: req.user.id,
          financeApprovedAt: new Date()
        } : {}),
        opsRemarks: remarks || null
      }
    });

    if (isDirectActivate) {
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

// Allocations
export const getProgramAllocations = asyncHandler(async (req: AuthRequest, res: Response) => {
  const allocations = await prisma.programAllocation.findMany({ where: { centerId: req.params.id }, include: { program: true } });
  res.json({ success: true, data: allocations });
});
export const allocateProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  const allocation = await prisma.programAllocation.create({ data: { ...req.body, centerId: req.params.id, organizationId: req.user.organizationId, allocatedBy: req.user.id } });
  res.status(201).json({ success: true, data: allocation });
});
export const removeAllocation = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.programAllocation.delete({ where: { id: req.params.allocId } });
  res.json({ success: true, data: {} });
});

export const getUniversityAllocations = asyncHandler(async (req: AuthRequest, res: Response) => {
  const allocations = await prisma.universityAllocation.findMany({ where: { centerId: req.params.id }, include: { university: true } });
  res.json({ success: true, data: allocations });
});
export const allocateUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const allocation = await prisma.universityAllocation.create({ data: { ...req.body, centerId: req.params.id, organizationId: req.user.organizationId, allocatedBy: req.user.id } });
  res.status(201).json({ success: true, data: allocation });
});
export const removeUniversityAllocation = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.universityAllocation.delete({ where: { id: req.params.allocId } });
  res.json({ success: true, data: {} });
});

export const bulkImportStudyCenters = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { centers } = req.body;

  if (!Array.isArray(centers)) {
    res.status(400).json({ success: false, message: 'Invalid payload: centers must be an array' });
    return;
  }

  const organizationId = req.user.organizationId;
  if (!organizationId) {
    res.status(400).json({ success: false, message: 'Organization ID is required' });
    return;
  }

  const results = {
    total: centers.length,
    successCount: 0,
    failedCount: 0,
    errors: [] as any[]
  };

  const orgBranches = await prisma.branch.findMany({
    where: { organizationId },
    select: { id: true, name: true }
  });
  const branchNameByLower = new Map<string, string>(
    orgBranches.map(b => [b.name.trim().toLowerCase(), b.name])
  );

  const processedCodes = new Set<string>();
  const processedEmails = new Set<string>();

  for (let i = 0; i < centers.length; i++) {
    const rawCenter = centers[i];
    const rowNum = i + 2; // Excel row numbering

    const name = rawCenter.name?.toString().trim();
    const code = rawCenter.code?.toString().trim().toUpperCase();
    const email = rawCenter.email?.toString().trim().toLowerCase();
    const contact = rawCenter.contact?.toString().trim() || 'Not Provided';
    const city = rawCenter.city?.toString().trim() || '';
    const state = rawCenter.state?.toString().trim() || '';
    const address = rawCenter.address?.toString().trim() || '';
    const referredById = rawCenter.referredById?.toString().trim() || null;
    const rawBranch = (rawCenter.branchName ?? rawCenter.branch ?? '').toString().trim();
    let matchedBranchName: string | null = null;
    if (rawBranch) {
      const canonical = branchNameByLower.get(rawBranch.toLowerCase());
      if (!canonical) {
        results.failedCount++;
        results.errors.push({
          row: rowNum,
          code: code || 'Unknown',
          message: `Unknown branch "${rawBranch}" — must match an existing branch`
        });
        continue;
      }
      matchedBranchName = canonical;
    }

    if (!name || !code || !email) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        code: code || 'Unknown',
        message: 'Name, Code, and Email are required fields'
      });
      continue;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        code,
        message: 'Invalid email format'
      });
      continue;
    }

    // Check duplicates in payload
    if (processedCodes.has(code)) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        code,
        message: 'Duplicate Center Code in the upload file'
      });
      continue;
    }
    processedCodes.add(code);

    if (processedEmails.has(email)) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        code,
        message: 'Duplicate Email in the upload file'
      });
      continue;
    }
    processedEmails.add(email);

    // Check duplicate code in DB
    const dbCenterExists = await prisma.studyCenter.findFirst({
      where: { organizationId, code }
    });
    if (dbCenterExists) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        code,
        message: 'A study center with this code already exists'
      });
      continue;
    }

    // Check duplicate email in DB users table
    const dbUserExists = await prisma.user.findUnique({
      where: { email }
    });
    if (dbUserExists) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        code,
        message: 'A user with this email already exists'
      });
      continue;
    }

    try {
      const rawPassword = `Center@${Math.floor(1000 + Math.random() * 9000)}`;
      const hashedPassword = await hashPassword(rawPassword);
      const userId = await generateUserId();

      await prisma.$transaction(async (tx) => {
        const center = await tx.studyCenter.create({
          data: {
            organizationId,
            name,
            code,
            email,
            contact,
            city,
            state,
            address,
            branchName: matchedBranchName,
            status: 'active',
            credentials: { userId, password: rawPassword },
            ...(referredById ? { referredBy: referredById } : {})
          }
        });

        await tx.user.create({
          data: {
            userId,
            email,
            password: hashedPassword,
            name: `${name} Admin`,
            role: 'center_admin',
            organizationId,
            studyCenterId: center.id,
            status: 'active'
          }
        });
      });

      results.successCount++;
    } catch (err: any) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        code,
        message: 'Database error occurred during creation'
      });
    }
  }

  res.status(200).json({
    success: true,
    data: results
  });
});
