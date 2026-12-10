import type { Response } from 'express';
import prisma from '../lib/prisma.js';
import type { AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isBranchScopedUser, getBranchScope } from '../utils/branchScope.js';
import {
  TEAM_SECTIONS,
  getSubAdminTeamPermission,
  normalizeJsonStringList,
} from '../utils/teamPermissions.js';

function getTeamForAdmin(
  role: string
): { team: 'hr' | 'finance' | 'ops'; subAdminRole: 'hr_sub_admin' | 'finance_sub_admin' | 'ops_sub_admin' } | null {
  if (role === 'hr_admin') return { team: 'hr', subAdminRole: 'hr_sub_admin' };
  if (role === 'finance_admin') return { team: 'finance', subAdminRole: 'finance_sub_admin' };
  if (role === 'ops_admin') return { team: 'ops', subAdminRole: 'ops_sub_admin' };
  return null;
}

async function fetchOpsAssignmentOptions(orgId: string) {
  const [universities, centerReferrers] = await Promise.all([
    prisma.university.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
    prisma.studyCenter.findMany({
      where: { organizationId: orgId, referredBy: { not: null } },
      select: { referredBy: true },
    }),
  ]);
  const referrerIds = Array.from(
    new Set((centerReferrers || []).map((c: any) => c.referredBy).filter((id: any): id is string => typeof id === 'string' && id.length > 0))
  );
  const salesUsers =
    referrerIds.length > 0
      ? await prisma.user.findMany({
          where: { organizationId: orgId, id: { in: referrerIds } },
          select: { id: true, name: true, email: true, role: true },
          orderBy: { name: 'asc' },
        })
      : [];
  return { universities, salesUsers };
}

/**
 * GET /api/v1/team-permissions/ops-meta
 * Reachable ONLY by ops_admin. Returns the two option lists: universities and users who refer study centres.
 */
export const getOpsAssignmentMeta = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user.role !== 'ops_admin') {
    res.status(403).json({ success: false, message: 'Only Ops Admin can load ops assignment options' });
    return;
  }
  const options = await fetchOpsAssignmentOptions(req.user.organizationId);
  res.json({ success: true, data: options });
});

/**
 * GET /api/v1/team-permissions/meta
 * Reachable ONLY by hr_admin and finance_admin.
 * Returns team sub-admins, live DB branches, section catalog, and current saved permissions.
 */
export const getTeamPermissionsMeta = asyncHandler(async (req: AuthRequest, res: Response) => {
  const ctx = getTeamForAdmin(req.user.role);
  if (!ctx) {
    res.status(403).json({ success: false, message: 'Only HR Admin or Finance Admin can manage team permissions' });
    return;
  }

  const orgId = req.user.organizationId;
  const adminBranchScope = isBranchScopedUser(req.user) ? await getBranchScope(req.user) : null;

  const [subAdmins, allBranches, savedRows] = await Promise.all([
    prisma.user.findMany({
      where: {
        organizationId: orgId,
        role: ctx.subAdminRole as any,
        status: 'active',
        ...(adminBranchScope ? { id: { in: adminBranchScope.staffIds } } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        branchId: true,
        branch: { select: { id: true, name: true, code: true } },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.branch.findMany({
      where: {
        organizationId: orgId,
        ...(adminBranchScope?.branchId ? { id: adminBranchScope.branchId } : {}),
      },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
    prisma.teamPermission.findMany({
      where: {
        orgId,
        subAdminUser: { role: ctx.subAdminRole as any },
      },
    }),
  ]);

  const permissionsBySubAdmin: Record<string, any> = {};
  for (const row of savedRows) {
    permissionsBySubAdmin[row.subAdminUserId] = {
      id: row.id,
      subAdminUserId: row.subAdminUserId,
      adminUserId: row.adminUserId,
      allowedBranchIds: normalizeJsonStringList(row.allowedBranchIds),
      allowedSections: normalizeJsonStringList(row.allowedSections),
      ...(ctx.team === 'ops'
        ? {
            allowedUniversityIds: normalizeJsonStringList((row as any).allowedUniversityIds),
            allowedSalesUserIds: normalizeJsonStringList((row as any).allowedSalesUserIds),
          }
        : {}),
      updatedAt: row.updatedAt,
    };
  }

  const opsOptions = ctx.team === 'ops' ? await fetchOpsAssignmentOptions(orgId) : null;

  res.json({
    success: true,
    data: {
      team: ctx.team,
      subAdminRole: ctx.subAdminRole,
      subAdmins,
      branches: allBranches,
      sections: ctx.team === 'ops' ? [] : TEAM_SECTIONS[ctx.team],
      ...(opsOptions ? { universities: opsOptions.universities, salesUsers: opsOptions.salesUsers } : {}),
      permissions: permissionsBySubAdmin,
    },
  });
});

/**
 * PUT /api/v1/team-permissions/:subAdminUserId
 * Reachable ONLY by hr_admin and finance_admin for sub-admins on their own team.
 */
export const upsertTeamPermission = asyncHandler(async (req: AuthRequest, res: Response) => {
  const ctx = getTeamForAdmin(req.user.role);
  if (!ctx) {
    res.status(403).json({ success: false, message: 'Only HR Admin or Finance Admin can manage team permissions' });
    return;
  }

  const orgId = req.user.organizationId;
  const { subAdminUserId } = req.params;

  const target = await prisma.user.findFirst({
    where: {
      id: subAdminUserId,
      organizationId: orgId,
    },
    select: { id: true, role: true, branchId: true },
  });

  if (!target) {
    res.status(404).json({ success: false, message: 'Sub-admin user not found in your organization' });
    return;
  }

  if (target.role !== ctx.subAdminRole) {
    res.status(403).json({
      success: false,
      message: `You can only configure permissions for ${ctx.subAdminRole} users on your own team`,
    });
    return;
  }

  // Ops Admin path: save allowedUniversityIds & allowedSalesUserIds only (leave hr/finance branch/section columns null)
  if (ctx.team === 'ops') {
    let allowedUniversityIds: string[] | null = null;
    if (req.body.allowedUniversityIds !== undefined && req.body.allowedUniversityIds !== null) {
      if (!Array.isArray(req.body.allowedUniversityIds)) {
        res.status(400).json({ success: false, message: 'allowedUniversityIds must be an array of university IDs or null' });
        return;
      }
      const requested: string[] = Array.from(
        new Set(req.body.allowedUniversityIds.map((v: any) => String(v).trim()).filter(Boolean))
      ) as string[];
      if (requested.length > 0) {
        const validUnis = await prisma.university.findMany({
          where: { organizationId: orgId, id: { in: requested } },
          select: { id: true },
        });
        const validSet = new Set(validUnis.map((u) => u.id));
        const invalid = requested.filter((id) => !validSet.has(id));
        if (invalid.length > 0) {
          res.status(400).json({ success: false, message: 'One or more university IDs are invalid for this organization' });
          return;
        }
      }
      allowedUniversityIds = requested;
    }

    let allowedSalesUserIds: string[] | null = null;
    if (req.body.allowedSalesUserIds !== undefined && req.body.allowedSalesUserIds !== null) {
      if (!Array.isArray(req.body.allowedSalesUserIds)) {
        res.status(400).json({ success: false, message: 'allowedSalesUserIds must be an array of user IDs or null' });
        return;
      }
      const requested: string[] = Array.from(
        new Set(req.body.allowedSalesUserIds.map((v: any) => String(v).trim()).filter(Boolean))
      ) as string[];
      if (requested.length > 0) {
        const validUsers = await prisma.user.findMany({
          where: { organizationId: orgId, id: { in: requested } },
          select: { id: true },
        });
        const validSet = new Set(validUsers.map((u) => u.id));
        const invalid = requested.filter((id) => !validSet.has(id));
        if (invalid.length > 0) {
          res.status(400).json({ success: false, message: 'One or more sales user IDs are invalid for this organization' });
          return;
        }
      }
      allowedSalesUserIds = requested;
    }

    const saved = await prisma.teamPermission.upsert({
      where: {
        orgId_subAdminUserId: {
          orgId,
          subAdminUserId: target.id,
        },
      },
      create: {
        orgId,
        adminUserId: req.user.id,
        subAdminUserId: target.id,
        allowedBranchIds: null as any,
        allowedSections: null as any,
        allowedUniversityIds: allowedUniversityIds as any,
        allowedSalesUserIds: allowedSalesUserIds as any,
      },
      update: {
        adminUserId: req.user.id,
        allowedUniversityIds: allowedUniversityIds as any,
        allowedSalesUserIds: allowedSalesUserIds as any,
      },
    });

    res.json({
      success: true,
      data: {
        id: saved.id,
        orgId: saved.orgId,
        adminUserId: saved.adminUserId,
        subAdminUserId: saved.subAdminUserId,
        allowedUniversityIds: normalizeJsonStringList((saved as any).allowedUniversityIds),
        allowedSalesUserIds: normalizeJsonStringList((saved as any).allowedSalesUserIds),
        updatedAt: saved.updatedAt,
      },
    });
    return;
  }

  // Validate allowedBranchIds (null = unrestricted, array = restricted to valid org branch IDs)
  let allowedBranchIds: string[] | null = null;
  if (req.body.allowedBranchIds !== undefined && req.body.allowedBranchIds !== null) {
    if (!Array.isArray(req.body.allowedBranchIds)) {
      res.status(400).json({ success: false, message: 'allowedBranchIds must be an array of branch IDs or null' });
      return;
    }
    const requested: string[] = Array.from(new Set(req.body.allowedBranchIds.map((v: any) => String(v).trim()).filter(Boolean))) as string[];
    if (requested.length > 0) {
      const validBranches = await prisma.branch.findMany({
        where: { organizationId: orgId, id: { in: requested } },
        select: { id: true },
      });
      const validSet = new Set(validBranches.map((b) => b.id));
      const invalid = requested.filter((id) => !validSet.has(id));
      if (invalid.length > 0) {
        res.status(400).json({ success: false, message: 'One or more branch IDs are invalid for this organization' });
        return;
      }
    }
    allowedBranchIds = requested;
  }

  // Narrow-only: a branch-scoped admin cannot grant branches outside their own branch
  if (isBranchScopedUser(req.user)) {
    const adminScope = await getBranchScope(req.user);
    if (adminScope.branchId) {
      allowedBranchIds = allowedBranchIds === null
        ? [adminScope.branchId]
        : allowedBranchIds.filter((id) => id === adminScope.branchId);
    }
  }

  // Validate allowedSections (null = unrestricted, array = restricted to valid team sections)
  const validSectionIds = new Set(TEAM_SECTIONS[ctx.team].map((s) => s.id));
  let allowedSections: string[] | null = null;
  if (req.body.allowedSections !== undefined && req.body.allowedSections !== null) {
    if (!Array.isArray(req.body.allowedSections)) {
      res.status(400).json({ success: false, message: 'allowedSections must be an array of section keys or null' });
      return;
    }
    const requested: string[] = Array.from(new Set(req.body.allowedSections.map((v: any) => String(v).trim()).filter(Boolean))) as string[];
    const invalid = requested.filter((s) => !validSectionIds.has(s));
    if (invalid.length > 0) {
      res.status(400).json({ success: false, message: `Invalid section(s): ${invalid.join(', ')}` });
      return;
    }
    allowedSections = requested;
  }

  const saved = await prisma.teamPermission.upsert({
    where: {
      orgId_subAdminUserId: {
        orgId,
        subAdminUserId: target.id,
      },
    },
    create: {
      orgId,
      adminUserId: req.user.id,
      subAdminUserId: target.id,
      allowedBranchIds: allowedBranchIds as any,
      allowedSections: allowedSections as any,
    },
    update: {
      adminUserId: req.user.id,
      allowedBranchIds: allowedBranchIds as any,
      allowedSections: allowedSections as any,
    },
  });

  res.json({
    success: true,
    data: {
      id: saved.id,
      orgId: saved.orgId,
      adminUserId: saved.adminUserId,
      subAdminUserId: saved.subAdminUserId,
      allowedBranchIds: normalizeJsonStringList(saved.allowedBranchIds),
      allowedSections: normalizeJsonStringList(saved.allowedSections),
      updatedAt: saved.updatedAt,
    },
  });
});

/**
 * DELETE /api/v1/team-permissions/:subAdminUserId
 * Resets a sub-admin back to default (no team_permissions row).
 */
export const deleteTeamPermission = asyncHandler(async (req: AuthRequest, res: Response) => {
  const ctx = getTeamForAdmin(req.user.role);
  if (!ctx) {
    res.status(403).json({ success: false, message: 'Only HR Admin or Finance Admin can manage team permissions' });
    return;
  }

  const orgId = req.user.organizationId;
  const { subAdminUserId } = req.params;

  const target = await prisma.user.findFirst({
    where: { id: subAdminUserId, organizationId: orgId },
    select: { id: true, role: true },
  });

  if (!target || target.role !== ctx.subAdminRole) {
    res.status(403).json({ success: false, message: 'You can only reset permissions for sub-admins on your own team' });
    return;
  }

  await prisma.teamPermission.deleteMany({
    where: { orgId, subAdminUserId: target.id },
  });

  res.json({ success: true, message: 'Team permission reset to default' });
});

/**
 * GET /api/v1/team-permissions/my
 * Returns the logged-in sub-admin's own effective permission (if any).
 */
export const getMyTeamPermission = asyncHandler(async (req: AuthRequest, res: Response) => {
  const perm = await getSubAdminTeamPermission(req.user);
  res.json({
    success: true,
    data: perm
      ? {
          hasRow: true,
          allowedBranchIds: perm.allowedBranchIds,
          allowedSections: perm.allowedSections,
        }
      : { hasRow: false, allowedBranchIds: null, allowedSections: null },
  });
});
