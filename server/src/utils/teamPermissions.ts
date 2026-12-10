import type { Response, NextFunction } from 'express';
import prisma from '../lib/prisma.js';
import type { AuthRequest } from '../middleware/auth.js';
import {
  getBranchScope,
  getBranchScopeByBranchId,
  isBranchScopedUser,
  type BranchScope,
} from './branchScope.js';

export const TEAM_SECTIONS: Record<'hr' | 'finance', { id: string; label: string }[]> = {
  hr: [
    { id: 'employees', label: 'Employees & Users' },
    { id: 'attendance', label: 'Attendance & Shifts' },
    { id: 'leaves', label: 'Leaves & Allocations' },
    { id: 'payroll', label: 'Payroll & Salary Config' },
    { id: 'hiring', label: 'Hiring & Recruitment' },
    { id: 'vacancies', label: 'Vacancies' },
    { id: 'tada', label: 'TA/DA Verification' },
    { id: 'complaints', label: 'Complaints' },
    { id: 'tasks', label: 'Tasks' },
  ],
  finance: [
    { id: 'invoices', label: 'Invoices' },
    { id: 'payments', label: 'Payments' },
    { id: 'wallet', label: 'Wallet & Top-Ups' },
    { id: 'enrollments', label: 'Enrollments & Fees' },
    { id: 'student_payments', label: 'Student Payment Log' },
    { id: 'ledgers', label: 'Student & Center Ledgers' },
    { id: 'rereg', label: 'Re-registration Reports' },
    { id: 'commissions', label: 'Commissions' },
    { id: 'expenses', label: 'TA/DA & Expenses' },
    { id: 'refunds', label: 'Refund Reports' },
    { id: 'reports', label: 'Financial Reports & P&L' },
    { id: 'university_fees', label: 'University Fees' },
    { id: 'payroll', label: 'Payroll & Salary Approvals' },
    { id: 'students', label: 'Students & Status Requests' },
    { id: 'centers', label: 'Study Centers' },
  ],
};

export interface ResolvedSubAdminPermission {
  hasRow: true;
  allowedBranchIds: string[] | null;
  allowedSections: string[] | null;
  scope: BranchScope | null;
}

export const isSubAdminRole = (role?: string | null): boolean =>
  role === 'hr_sub_admin' || role === 'finance_sub_admin';

/**
 * Normalizes a JSON array column from team_permissions:
 * - null / undefined / array containing '*' => null (no extra restriction)
 * - array of strings => deduplicated trimmed string[] (empty array means none allowed)
 */
export function normalizeJsonStringList(val: unknown): string[] | null {
  if (val === null || val === undefined) return null;
  if (!Array.isArray(val)) return null;
  const cleaned = val.map((v) => String(v).trim()).filter(Boolean);
  if (cleaned.includes('*')) return null;
  return Array.from(new Set(cleaned));
}

export function isSectionPermitted(allowedSections: string[] | null, section: string): boolean {
  if (allowedSections === null) return true;
  return allowedSections.includes(section);
}

/**
 * Narrow-only intersection between a user's own branchId (if any) and their
 * team_permissions.allowedBranchIds. Never widens access.
 */
export function narrowBranchIds(
  userBranchId: string | null | undefined,
  allowedBranchIds: string[] | null
): string[] | null {
  if (userBranchId && allowedBranchIds !== null) {
    return allowedBranchIds.includes(userBranchId) ? [userBranchId] : [];
  }
  if (userBranchId) return [userBranchId];
  if (allowedBranchIds !== null) return allowedBranchIds;
  return null;
}

function intersectScopes(a: BranchScope, b: BranchScope): BranchScope {
  const bDept = new Set(b.deptIds);
  const bStaff = new Set(b.staffIds);
  const bCenter = new Set(b.centerIds);
  return {
    branchId: a.branchId,
    branchName: a.branchName,
    deptIds: a.deptIds.filter((id) => bDept.has(id)),
    staffIds: a.staffIds.filter((id) => bStaff.has(id)),
    centerIds: a.centerIds.filter((id) => bCenter.has(id)),
  };
}

/**
 * Loads (and caches on req.user) the team_permissions row for hr_sub_admin / finance_sub_admin.
 * Returns null for all other roles or when no team_permissions row exists (keeps exact current access).
 */
export async function getSubAdminTeamPermission(user: any): Promise<ResolvedSubAdminPermission | null> {
  if (!user || !isSubAdminRole(user.role) || !user.organizationId) return null;
  if (user._teamPermission !== undefined) return user._teamPermission;

  const row = await prisma.teamPermission.findUnique({
    where: {
      orgId_subAdminUserId: {
        orgId: user.organizationId,
        subAdminUserId: user.id,
      },
    },
  });

  if (!row) {
    user._teamPermission = null;
    return null;
  }

  const allowedBranchIds = normalizeJsonStringList(row.allowedBranchIds);
  const allowedSections = normalizeJsonStringList(row.allowedSections);

  let scope: BranchScope | null = null;
  if (allowedBranchIds !== null) {
    if (allowedBranchIds.length === 0) {
      scope = { branchId: null, branchName: null, deptIds: [], staffIds: [user.id], centerIds: [] };
    } else {
      const scopes = await Promise.all(
        allowedBranchIds.map((bid) => getBranchScopeByBranchId(user.organizationId, bid))
      );
      const deptIds = Array.from(new Set(scopes.flatMap((s) => s.deptIds)));
      const staffIds = Array.from(new Set([user.id, ...scopes.flatMap((s) => s.staffIds)]));
      const centerIds = Array.from(new Set(scopes.flatMap((s) => s.centerIds)));
      scope = {
        branchId: allowedBranchIds.length === 1 ? allowedBranchIds[0] : null,
        branchName: scopes.map((s) => s.branchName).filter(Boolean).join(', ') || null,
        deptIds,
        staffIds,
        centerIds,
      };
    }

    // Narrow-only: if the sub-admin is ALSO assigned to a branch, intersect with their branch scope
    if (isBranchScopedUser(user)) {
      const ownBranchScope = await getBranchScope(user);
      scope = intersectScopes(ownBranchScope, scope);
      if (!scope.staffIds.includes(user.id)) scope.staffIds.push(user.id);
    }
  }

  const resolved: ResolvedSubAdminPermission = {
    hasRow: true,
    allowedBranchIds,
    allowedSections,
    scope,
  };
  user._teamPermission = resolved;
  return resolved;
}

/**
 * Resolves the effective narrow-only BranchScope for any caller:
 * - Branch-scoped users (Phase 1): their branch scope, further intersected if they also have a team_permissions row.
 * - Sub-admins with a team_permissions.allowedBranchIds row: their allowed branches' combined scope.
 * - Main Office users (no branch) without a team_permissions row, global roles, and sub-admins with no row: null (all branches).
 */
export async function resolveEffectiveBranchScope(user: any): Promise<BranchScope | null> {
  if (!user) return null;

  const perm = await getSubAdminTeamPermission(user);
  if (isBranchScopedUser(user)) {
    const ownScope = await getBranchScope(user);
    if (perm?.scope) {
      return intersectScopes(ownScope, perm.scope);
    }
    return ownScope;
  }

  if (perm?.scope) {
    return perm.scope;
  }

  return null;
}

export async function checkSubAdminSection(user: any, section: string): Promise<boolean> {
  if (!user || !isSubAdminRole(user.role)) return true;
  const perm = await getSubAdminTeamPermission(user);
  if (!perm) return true;
  return isSectionPermitted(perm.allowedSections, section);
}

export interface OpsReviewAssignment {
  universityIds: string[] | null;
  salesUserIds: string[] | null;
}

/**
 * Loads (and caches on req.user) the ops_sub_admin queue assignment from team_permissions.
 * Separate from isSubAdminRole / getSubAdminTeamPermission so ops_sub_admin does NOT gain
 * hr/finance branch-scoping on users, attendance, finance or payroll screens.
 * Missing row or null columns means no narrowing.
 */
export async function getOpsReviewAssignment(user: any): Promise<OpsReviewAssignment> {
  if (!user || user.role !== 'ops_sub_admin' || !user.organizationId) {
    return { universityIds: null, salesUserIds: null };
  }
  if (user._opsReviewAssignment !== undefined) return user._opsReviewAssignment;

  const row = await prisma.teamPermission.findUnique({
    where: {
      orgId_subAdminUserId: {
        orgId: user.organizationId,
        subAdminUserId: user.id,
      },
    },
    select: {
      allowedUniversityIds: true,
      allowedSalesUserIds: true,
    },
  });

  const resolved: OpsReviewAssignment = row
    ? {
        universityIds: normalizeJsonStringList((row as any).allowedUniversityIds),
        salesUserIds: normalizeJsonStringList((row as any).allowedSalesUserIds),
      }
    : { universityIds: null, salesUserIds: null };

  user._opsReviewAssignment = resolved;
  return resolved;
}

/**
 * Pure helper: returns true when an ops_sub_admin has any queue assignment configured.
 */
export function hasOpsReviewAssignment(assignment: OpsReviewAssignment | null | undefined): boolean {
  if (!assignment) return false;
  return assignment.universityIds !== null || assignment.salesUserIds !== null;
}

/**
 * Builds a Prisma `where` clause fragment for ops_sub_admin review queue filtering.
 * Returns null when no assignment is configured (preserves default behaviour).
 * Uses StudyCenter.referredBy for the sales-user side (Enrollment.salesUserId is unused).
 */
export function buildOpsAssignmentWhereClause(
  assignment: OpsReviewAssignment | null | undefined
): Record<string, any> | null {
  if (!hasOpsReviewAssignment(assignment)) return null;
  const orClauses: Record<string, any>[] = [];
  if (assignment!.universityIds && assignment!.universityIds.length > 0) {
    orClauses.push({ program: { universityId: { in: assignment!.universityIds } } });
  }
  if (assignment!.salesUserIds && assignment!.salesUserIds.length > 0) {
    orClauses.push({ studyCenter: { referredBy: { in: assignment!.salesUserIds } } });
  }
  if (orClauses.length === 0) {
    return { id: { in: [] } };
  }
  return { OR: orClauses };
}

/**
 * Pure predicate matching an enrollment against an OpsReviewAssignment.
 */
export function matchesOpsReviewAssignment(
  enrollment: { program?: { universityId?: string | null } | null; studyCenter?: { referredBy?: string | null } | null },
  assignment: OpsReviewAssignment | null | undefined
): boolean {
  if (!hasOpsReviewAssignment(assignment)) return true;
  const uniId = enrollment.program?.universityId || null;
  const referrerId = enrollment.studyCenter?.referredBy || null;
  const uniMatch = Boolean(uniId && assignment!.universityIds?.includes(uniId));
  const salesMatch = Boolean(referrerId && assignment!.salesUserIds?.includes(referrerId));
  return uniMatch || salesMatch;
}

/**
 * Express middleware: enforces section-level access for hr_sub_admin / finance_sub_admin
 * when a team_permissions row exists. No-op for all other roles or sub-admins without a row.
 */
export const requireTeamSection = (section: string) =>
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    const allowed = await checkSubAdminSection(req.user, section);
    if (!allowed) {
      res.status(403).json({
        success: false,
        message: 'Access denied: section not permitted by your team admin',
      });
      return;
    }
    next();
  };
