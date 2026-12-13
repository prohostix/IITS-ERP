import type { Response, NextFunction } from 'express';
import prisma from '../lib/prisma.js';
import type { AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// Only active Finance Admin / Finance Sub Admin users in the same organization
// are eligible to be selected as university account handlers.
export const ELIGIBLE_HANDLER_ROLES = ['finance_admin', 'finance_sub_admin'] as const;

export const buildEligibleHandlerWhere = (organizationId: string) => ({
  organizationId,
  status: 'active',
  role: { in: [...ELIGIBLE_HANDLER_ROLES] },
});

export const isHandlerEligibleForNewAssignments = (
  handler: { status?: string | null; role?: string | null; organizationId?: string | null } | null | undefined,
  organizationId: string
): boolean => {
  if (!handler) return false;
  return (
    handler.status === 'active' &&
    (ELIGIBLE_HANDLER_ROLES as readonly string[]).includes(String(handler.role || '')) &&
    handler.organizationId === organizationId
  );
};

const UNIVERSITY_ASSIGNMENT_SELECT = {
  id: true,
  name: true,
  code: true,
  category: true,
  status: true,
  accountHandlerId: true,
  accountHandlerTeamLabel: true,
  accountHandler: {
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      designation: true,
      status: true,
      organizationId: true,
    },
  },
} as const;

const serializeUniversityAssignmentRow = <
  T extends {
    accountHandlerId?: string | null;
    accountHandler?: {
      id: string;
      name: string;
      email: string;
      role: string;
      designation: string | null;
      status: string;
      organizationId?: string | null;
    } | null;
  }
>(
  row: T,
  organizationId: string
) => {
  const { accountHandler, ...rest } = row;
  if (!accountHandler) {
    return {
      ...rest,
      accountHandler: null,
      accountHandlerEligible: null as boolean | null,
    };
  }
  const eligible = isHandlerEligibleForNewAssignments(accountHandler, organizationId);
  const { organizationId: _orgId, ...publicHandler } = accountHandler;
  return {
    ...rest,
    accountHandler: publicHandler,
    accountHandlerEligible: row.accountHandlerId ? eligible : null,
  };
};

/**
 * Strict server-side edit guard: only Finance Admin may assign, reassign, or clear
 * university account handlers. Does not widen access to sub-admins or other roles.
 */
export const requireFinanceAdminEditor = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  if (req.user?.role !== 'finance_admin') {
    res.status(403).json({
      success: false,
      message: 'Only Finance Admin can update university account assignments',
    });
    return;
  }
  next();
};

const computeCounts = (
  rows: Array<{
    accountHandlerId?: string | null;
    accountHandlerTeamLabel?: string | null;
    accountHandler?: { id: string } | null;
  }>
) => {
  let staffAssigned = 0;
  let teamLabelOnly = 0;
  let unassigned = 0;

  for (const row of rows) {
    if (row.accountHandlerId && row.accountHandler) {
      staffAssigned += 1;
    } else if (!row.accountHandlerId && row.accountHandlerTeamLabel?.trim()) {
      teamLabelOnly += 1;
    } else {
      unassigned += 1;
    }
  }

  return {
    total: rows.length,
    staffAssigned,
    teamLabelOnly,
    unassigned,
  };
};

// @desc    List universities in the signed-in organization with their current account handler
// @route   GET /api/v1/finance/university-accounts-assignments
export const getUniversityAccountsAssignments = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    const orgId = req.user?.organizationId;
    if (!orgId) {
      return res.status(403).json({ success: false, message: 'Organization context required' });
    }

    const universities = await prisma.university.findMany({
      where: { organizationId: orgId },
      orderBy: { name: 'asc' },
      select: UNIVERSITY_ASSIGNMENT_SELECT,
    });

    const serialized = universities.map((row) => serializeUniversityAssignmentRow(row, orgId));
    const counts = computeCounts(serialized);

    return res.json({
      success: true,
      canEdit: req.user?.role === 'finance_admin',
      counts,
      data: serialized,
    });
  }
);

// @desc    List active eligible staff members in the signed-in organization for handler picker
// @route   GET /api/v1/finance/university-accounts-assignments/staff
export const getEligibleUniversityAccountStaff = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    const orgId = req.user?.organizationId;
    if (!orgId) {
      return res.status(403).json({ success: false, message: 'Organization context required' });
    }

    const staff = await prisma.user.findMany({
      where: buildEligibleHandlerWhere(orgId),
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        designation: true,
      },
    });

    return res.json({
      success: true,
      count: staff.length,
      data: staff,
    });
  }
);

// @desc    Assign, reassign, switch to team label, or clear a university's account handler
// @route   PUT /api/v1/finance/university-accounts-assignments/:universityId
export const updateUniversityAccountAssignment = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    if (req.user?.role !== 'finance_admin') {
      return res.status(403).json({
        success: false,
        message: 'Only Finance Admin can update university account assignments',
      });
    }

    const orgId = req.user?.organizationId;
    if (!orgId) {
      return res.status(403).json({ success: false, message: 'Organization context required' });
    }

    const universityId = String(req.params.universityId || '').trim();
    if (!universityId) {
      return res.status(400).json({ success: false, message: 'University id is required' });
    }

    // Scope university lookup strictly to the signed-in organization
    const existingUniversity = await prisma.university.findFirst({
      where: { id: universityId, organizationId: orgId },
      select: { id: true },
    });
    if (!existingUniversity) {
      return res.status(404).json({
        success: false,
        message: 'University not found in your organization',
      });
    }

    const { mode, handlerUserId, teamLabel } = req.body as {
      mode: 'staff' | 'team_label' | 'clear';
      handlerUserId?: string | null;
      teamLabel?: string | null;
    };

    let updateData: { accountHandlerId: string | null; accountHandlerTeamLabel: string | null };

    if (mode === 'staff') {
      const targetUserId = typeof handlerUserId === 'string' ? handlerUserId.trim() : '';
      if (!targetUserId) {
        return res.status(400).json({
          success: false,
          message: 'Please select an eligible staff member',
        });
      }

      // Recheck on save using the exact same eligibility rule as the staff dropdown
      const eligibleUser = await prisma.user.findFirst({
        where: {
          id: targetUserId,
          ...buildEligibleHandlerWhere(orgId),
        },
        select: { id: true },
      });
      if (!eligibleUser) {
        return res.status(400).json({
          success: false,
          message: 'Selected staff member is not an active Finance Admin or Finance Sub Admin in your organization',
        });
      }

      updateData = {
        accountHandlerId: eligibleUser.id,
        accountHandlerTeamLabel: null,
      };
    } else if (mode === 'team_label') {
      const cleanedLabel = typeof teamLabel === 'string' ? teamLabel.trim() : '';
      if (!cleanedLabel) {
        return res.status(400).json({
          success: false,
          message: 'Please enter a team label',
        });
      }
      if (cleanedLabel.length > 100) {
        return res.status(400).json({
          success: false,
          message: 'Team label must be 100 characters or fewer',
        });
      }

      updateData = {
        accountHandlerId: null,
        accountHandlerTeamLabel: cleanedLabel,
      };
    } else {
      updateData = {
        accountHandlerId: null,
        accountHandlerTeamLabel: null,
      };
    }

    const updated = await prisma.university.update({
      where: { id: existingUniversity.id },
      data: updateData,
      select: UNIVERSITY_ASSIGNMENT_SELECT,
    });

    return res.json({
      success: true,
      data: serializeUniversityAssignmentRow(updated, orgId),
    });
  }
);
