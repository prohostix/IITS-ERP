// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { hashPassword, generateUserId } from '../utils/authUtils.js';
import { assignHireToHierarchyPosition } from './orgAdminController.js';
import { checkSubAdminSection, getSubAdminTeamPermission } from '../utils/teamPermissions.js';
import { isIdInBranch } from '../utils/branchScope.js';

export const getUsers = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'hr_sub_admin' && !(await checkSubAdminSection(req.user, 'employees'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const where: any = {};
  
  if (req.user.role !== 'superadmin') {
    where.organizationId = req.user.organizationId;
  }

  const subAdminPerm = await getSubAdminTeamPermission(req.user);
  if (subAdminPerm?.scope) {
    where.id = { in: subAdminPerm.scope.staffIds };
  }

  if (req.query.role) {
    where.role = req.query.role as string;
  } else {
    // Exclude study center admins and students from the general user list
    where.role = { notIn: ['center_admin', 'student'] };
  }
  
  if (req.query.departmentId) where.departmentId = req.query.departmentId as string;

  const andClauses: any[] = [];
  if (req.query.status) {
    const statusParam = String(req.query.status).trim();
    if (statusParam === 'active') {
      andClauses.push({
        OR: [{ status: 'active' }, { status: null }, { status: '' }],
      });
    } else if (statusParam && statusParam !== 'all') {
      where.status = statusParam;
    }
  }
  if (req.query.search && String(req.query.search).trim()) {
    const q = String(req.query.search).trim();
    andClauses.push({
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { userId: { contains: q, mode: 'insensitive' } },
        { designation: { contains: q, mode: 'insensitive' } },
      ],
    });
  }
  if (andClauses.length > 0) {
    where.AND = andClauses;
  }

  const { page, limit, skip, take } = parsePagination(req.query as Record<string, unknown>);

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: 'desc' },
      include: {
        organization: { select: { name: true } },
        department: { select: { id: true, name: true } },
        employeeProfileDetail: {
          select: {
            id: true,
            shiftId: true,
            shift: true,
            lateDeductionEnabled: true,
            joinDate: true,
            resignationDate: true,
            documents: true,
          },
        },
        salaryConfig: {
          select: {
            lateDeductionEnabled: true,
            lateDeductionPerMinute: true,
          },
        },
      }
    }),
    prisma.user.count({ where }),
  ]);

  const pagination = buildPaginationMeta(total, page, limit);
  res.status(200).json({ success: true, count: users.length, ...pagination, pagination, data: users });
});

export const getUser = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role === 'hr_sub_admin' && !(await checkSubAdminSection(req.user, 'employees'))) {
    res.status(403).json({ success: false, message: 'Access denied: section not permitted by your team admin' });
    return;
  }
  const user = await prisma.user.findUnique({
    where: { id: req.params.id },
    include: {
      organization: true,
      department: true,
    }
  });

  if (!user) {
    res.status(404).json({ success: false, message: 'User not found' });
    return;
  }

  const subAdminPerm = await getSubAdminTeamPermission(req.user);
  if (subAdminPerm?.scope && !isIdInBranch(user.id, subAdminPerm.scope.staffIds)) {
    res.status(403).json({ success: false, message: 'Access denied: user is outside your permitted branches' });
    return;
  }

  res.status(200).json({ success: true, data: user });
});

export const createUser = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role !== 'superadmin') {
    req.body.organizationId = req.user.organizationId;
  }

  const { vacancyId, ...userData } = req.body;

  let vacancy: any = null;
  if (vacancyId) {
    vacancy = await prisma.vacancy.findUnique({ where: { id: vacancyId } });
    if (!vacancy) {
      res.status(404).json({ success: false, message: 'Vacancy not found' });
      return;
    }
    if (vacancy.filled >= vacancy.count) {
      res.status(400).json({ success: false, message: 'Vacancy limit reached. Cannot hire more candidates.' });
      return;
    }
    if (!userData.designation) {
      userData.designation = vacancy.designation;
    }
    if (!userData.departmentId) {
      userData.departmentId = vacancy.departmentId;
    }
  }

  // Clean and normalize email
  if (userData.email) {
    userData.email = userData.email.trim().toLowerCase();
    const existingUser = await prisma.user.findFirst({
      where: { email: { equals: userData.email, mode: 'insensitive' } }
    });
    if (existingUser) {
      res.status(400).json({
        success: false,
        message: `A user with email "${userData.email}" already exists.`
      });
      return;
    }
  }

  // Generate userId and hash password if not provided
  if (!userData.userId) {
    userData.userId = await generateUserId();
  }
  
  if (userData.password) {
    userData.password = await hashPassword(userData.password);
  }

  let user;
  try {
    user = await prisma.user.create({
      data: userData
    });
  } catch (err: any) {
    if (err.code === 'P2002' || err.message?.includes('Unique constraint')) {
      res.status(400).json({
        success: false,
        message: `A user with email "${userData.email}" already exists.`
      });
      return;
    }
    throw err;
  }

  // Automatically place the hired user into the open position on the Org Chart, set reportingTo, and create EmployeeProfile
  if (vacancy || userData.designationId || userData.designation) {
    try {
      const assigned = await assignHireToHierarchyPosition({
        organizationId: user.organizationId,
        userId: user.id,
        designationId: userData.designationId || null,
        title: vacancy?.designation || userData.designation || null,
        departmentId: vacancy?.departmentId || userData.departmentId || null,
        branchId: userData.branchId || null
      });
      if (assigned?.user) {
        user = assigned.user;
      }
    } catch (e) {
      console.error('Failed to assign hired user to hierarchy position:', e);
    }
  }

  if (vacancyId && vacancy) {
    const nextFilled = (vacancy.filled || 0) + 1;
    await prisma.vacancy.update({
      where: { id: vacancyId },
      data: {
        filled: nextFilled,
        ...(nextFilled >= (vacancy.count || 1) ? { status: 'closed' } : {})
      }
    });

    // Also update any matching approved HiringRequest if fulfilled
    try {
      const matchingReq = await prisma.hiringRequest.findFirst({
        where: {
          organizationId: user.organizationId,
          departmentId: vacancy.departmentId,
          title: { equals: vacancy.designation, mode: 'insensitive' },
          status: 'approved' as any
        },
        include: { candidates: true }
      });
      if (matchingReq) {
        const empProfile = await prisma.employeeProfile.findUnique({ where: { userId: user.id } });
        let canLinkEmp = false;
        if (empProfile) {
          const existingCandidateWithEmp = await prisma.candidate.findUnique({ where: { employeeId: empProfile.id } });
          if (!existingCandidateWithEmp) {
            canLinkEmp = true;
          }
        }
        await prisma.candidate.create({
          data: {
            organizationId: user.organizationId,
            hiringRequestId: matchingReq.id,
            name: user.name,
            email: user.email,
            phone: user.phone || '',
            status: 'joined' as any,
            joinDate: new Date(),
            ...(canLinkEmp && empProfile ? { employeeId: empProfile.id } : {})
          }
        });
        const totalJoined = (matchingReq.candidates || []).filter((c: any) =>
          ['joined', 'appointment_sent', 'induction_pending', 'induction_completed'].includes(c.status)
        ).length + 1;
        if (totalJoined >= (matchingReq.count || 1)) {
          await prisma.hiringRequest.update({
            where: { id: matchingReq.id },
            data: { status: 'induction_completed' as any }
          });
        }
      }
    } catch (_e) {}
  }
  
  res.status(201).json({ success: true, data: user });
});

export const updateUser = asyncHandler(async (req: AuthRequest, res: Response) => {
  const userExists = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!userExists) {
    res.status(404).json({ success: false, message: 'User not found' });
    return;
  }

  // Prevent self-suspension or self-resignation
  if (userExists.id === req.user.id && (req.body.status === 'suspended' || req.body.status === 'resigned')) {
    res.status(400).json({ success: false, message: 'You cannot suspend or resign your own account.' });
    return;
  }

  // Enforce admin-only control over isMainOffice (superadmin & org_admin only, never self)
  const isMainOfficeRequested = req.body.isMainOffice !== undefined;
  if (isMainOfficeRequested) {
    if (req.user.role !== 'superadmin' && req.user.role !== 'org_admin') {
      res.status(403).json({ success: false, message: 'Only Superadmin or Org Admin can set or clear Main Office access.' });
      return;
    }
    if (userExists.id === req.user.id) {
      res.status(403).json({ success: false, message: 'You cannot set or clear the Main Office marker on your own account.' });
      return;
    }
  }

  // Sanitize allowed fields for User update to prevent Prisma unknown argument errors
  const allowedFields = [
    'userId', 'organizationId', 'departmentId', 'additionalDepartmentIds',
    'branchId', 'subDepartmentId', 'ceoPanelId', 'studyCenterId', 'universityId',
    'email', 'password', 'name', 'role', 'avatar', 'phone', 'designation',
    'reportingTo', 'status', 'remarks', 'lastLogin', 'designationId',
    'canAddPrograms', 'permissions'
  ];

  const updateData: Record<string, any> = {};
  for (const key of allowedFields) {
    if (req.body[key] !== undefined) {
      updateData[key] = req.body[key];
    }
  }
  if (isMainOfficeRequested) {
    updateData.isMainOffice = Boolean(req.body.isMainOffice);
  }

  // If email is being updated, normalize and check uniqueness
  if (updateData.email) {
    updateData.email = updateData.email.trim().toLowerCase();
    const duplicate = await prisma.user.findFirst({
      where: {
        id: { not: req.params.id },
        email: { equals: updateData.email, mode: 'insensitive' }
      }
    });
    if (duplicate) {
      res.status(400).json({
        success: false,
        message: `Another user with email "${updateData.email}" already exists.`
      });
      return;
    }
  }

  // If password is being updated, hash it
  if (updateData.password) {
    updateData.password = await hashPassword(updateData.password);
  }

  const user = await prisma.user.update({
    where: { id: req.params.id },
    data: updateData
  });

  // Sync resignationDate and/or lateDeductionEnabled into EmployeeProfile & SalaryConfig
  try {
    const orgId = user.organizationId || req.user?.organizationId;
    if (orgId) {
      let parsedResignDate: Date | undefined;
      if (req.body.resignationDate) {
        const d = new Date(req.body.resignationDate);
        if (!isNaN(d.getTime())) parsedResignDate = d;
      } else if (req.body.status === 'resigned') {
        const m = String(req.body.remarks || '').match(/Resigned on (\d{4}-\d{2}-\d{2})/i);
        parsedResignDate = m ? new Date(`${m[1]}T00:00:00.000Z`) : new Date();
      }

      const profilePatch: Record<string, any> = {};
      if (parsedResignDate) {
        profilePatch.resignationDate = parsedResignDate;
      } else if (req.body.status === 'active' && userExists.status === 'resigned') {
        profilePatch.resignationDate = null;
      }
      if (req.body.lateDeductionEnabled !== undefined) {
        profilePatch.lateDeductionEnabled = Boolean(req.body.lateDeductionEnabled);
      }

      if (Object.keys(profilePatch).length > 0) {
        await prisma.employeeProfile.upsert({
          where: { userId: user.id },
          update: profilePatch,
          create: { userId: user.id, organizationId: orgId, ...profilePatch },
        });
      }
      if (req.body.lateDeductionEnabled !== undefined) {
        await prisma.salaryConfig.updateMany({
          where: { userId: user.id },
          data: { lateDeductionEnabled: Boolean(req.body.lateDeductionEnabled) },
        });
      }
    }
  } catch {
    // non-fatal
  }

  // Log audit if status was changed
  if (req.body.status && req.body.status !== userExists.status && req.user?.organizationId) {
    try {
      await prisma.auditLog.create({
        data: {
          organizationId: req.user.organizationId,
          userId: req.user.id,
          action: `USER_STATUS_${req.body.status.toUpperCase()}`,
          entityType: 'User',
          entityId: user.id,
          oldValue: { status: userExists.status },
          newValue: { status: req.body.status, remarks: req.body.remarks || null }
        }
      });
    } catch {
      // non-fatal
    }
  }

  // Log audit if isMainOffice marker was changed
  if (isMainOfficeRequested && Boolean(req.body.isMainOffice) !== Boolean(userExists.isMainOffice)) {
    const auditOrgId = user.organizationId || req.user?.organizationId;
    if (auditOrgId) {
      try {
        await prisma.auditLog.create({
          data: {
            organizationId: auditOrgId,
            userId: req.user.id,
            action: Boolean(req.body.isMainOffice) ? 'USER_MAIN_OFFICE_GRANTED' : 'USER_MAIN_OFFICE_REVOKED',
            entityType: 'User',
            entityId: user.id,
            oldValue: { isMainOffice: Boolean(userExists.isMainOffice) },
            newValue: {
              isMainOffice: Boolean(req.body.isMainOffice),
              changedBy: req.user.id,
              changedAt: new Date().toISOString(),
            },
          },
        });
      } catch {
        // non-fatal
      }
    }
  }

  res.status(200).json({ success: true, data: user });
});

export const deleteUser = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) {
    res.status(404).json({ success: false, message: 'User not found' });
    return;
  }
  await prisma.user.delete({
    where: { id: req.params.id }
  });

  res.status(200).json({ success: true, data: {} });
});

export const bulkImportUsers = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { users } = req.body;

  if (!Array.isArray(users)) {
    res.status(400).json({ success: false, message: 'Invalid payload: users must be an array' });
    return;
  }

  const organizationId = req.user.role === 'superadmin' ? (req.body.organizationId || req.user.organizationId) : req.user.organizationId;
  
  if (!organizationId && req.user.role !== 'superadmin') {
    res.status(400).json({ success: false, message: 'Organization ID is required' });
    return;
  }

  // Fetch departments of the organization for name lookup
  const departments = await prisma.department.findMany({
    where: { organizationId }
  });

  const results = {
    total: users.length,
    successCount: 0,
    failedCount: 0,
    errors: [] as any[]
  };

  // Track emails inside this payload to prevent duplicates within the upload itself
  const processedEmails = new Set<string>();

  for (let i = 0; i < users.length; i++) {
    const rawUser = users[i];
    const rowNum = i + 2; // Row number in Excel (header is row 1)

    const name = rawUser.name?.toString().trim();
    const email = rawUser.email?.toString().trim().toLowerCase();
    const password = rawUser.password?.toString() || 'Welcome@123';
    const role = rawUser.role?.toString().trim().toLowerCase();
    const departmentName = rawUser.department?.toString().trim();
    const canAddPrograms = ['true', 'yes', '1', 'y'].includes(rawUser.canAddPrograms?.toString().trim().toLowerCase());

    if (!name || !email || !role) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        email: email || 'Unknown',
        message: 'Name, Email, and Role are required fields'
      });
      continue;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        email,
        message: 'Invalid email format'
      });
      continue;
    }

    // Check duplicate in payload
    if (processedEmails.has(email)) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        email,
        message: 'Duplicate email in the upload file'
      });
      continue;
    }
    processedEmails.add(email);

    // Validate role
    const validRoles = ['org_admin', 'ceo', 'general_manager', 'project_manager', 'hr_admin', 'hr_sub_admin', 'finance_admin', 'finance_sub_admin', 'ops_admin', 'ops_sub_admin', 'sales_admin', 'sales_sub_admin', 'front_office_admin', 'center_admin', 'branch_manager', 'employee', 'staff', 'superadmin'];
    if (!validRoles.includes(role)) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        email,
        message: `Invalid role: "${role}". Must be one of: ${validRoles.join(', ')}`
      });
      continue;
    }

    // Role restrictions for non-superadmins
    if (req.user.role !== 'superadmin' && role === 'superadmin') {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        email,
        message: 'You are not authorized to import superadmin users'
      });
      continue;
    }

    // Check duplicate in DB
    const dbUserExists = await prisma.user.findUnique({
      where: { email }
    });
    if (dbUserExists) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        email,
        message: 'A user with this email already exists in the system'
      });
      continue;
    }

    // Map departmentName to departmentId
    let departmentId = null;
    if (departmentName) {
      const matchedDept = departments.find(
        (d) => d.name.toLowerCase() === departmentName.toLowerCase()
      );
      if (matchedDept) {
        departmentId = matchedDept.id;
      } else {
        results.failedCount++;
        results.errors.push({
          row: rowNum,
          email,
          message: `Department "${departmentName}" not found in this organization`
        });
        continue;
      }
    }

    try {
      const generatedId = await generateUserId();
      const hashedPassword = await hashPassword(password);

      await prisma.user.create({
        data: {
          name,
          email,
          password: hashedPassword,
          role,
          userId: generatedId,
          organizationId,
          departmentId,
          canAddPrograms,
          status: 'active'
        }
      });

      results.successCount++;
    } catch (err: any) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        email,
        message: 'Database error occurred while creating user'
      });
    }
  }

  res.status(200).json({
    success: true,
    data: results
  });
});
