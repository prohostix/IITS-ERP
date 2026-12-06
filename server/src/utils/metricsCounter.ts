import { excludeTestAccounts, isTestAccount } from './testAccounts.js';

export interface CanonicalStudentCounts {
  total: number;
  active: number;
  pending: number;
  hold: number;
  dropout: number;
  rejected: number;
}

export interface CanonicalHeadcount {
  totalEmployees: number;
  employeeIds: string[];
}

export interface CanonicalAttendanceToday {
  presentToday: number;
  onLeave: number;
  absentToday: number;
}

export const EXCLUDED_STAFF_ROLES = ['ceo', 'org_admin', 'superadmin', 'center_admin', 'student'];

/**
 * Computes period-over-period percentage growth rounded to 1 decimal place.
 * Returns null when there is no valid prior-period baseline (previous <= 0)
 * so UI badges are hidden instead of showing invented numbers.
 */
export function computeGrowthPct(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) {
    return null;
  }
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

/**
 * Single shared student counter used across CEO, Finance, Ops, HR, and Student panels.
 * Excludes test accounts so every dashboard agrees on exact student & dropout counts.
 */
export async function getCanonicalStudentCounts(
  prisma: any,
  where: Record<string, unknown>
): Promise<CanonicalStudentCounts> {
  const rows: Array<{ id: string; status: string; name?: string | null; email?: string | null }> =
    await prisma.student.findMany({
      where,
      select: { id: true, status: true, name: true, email: true },
    });

  const realStudents = rows.filter((s) => !isTestAccount(s));
  const counts: CanonicalStudentCounts = {
    total: realStudents.length,
    active: 0,
    pending: 0,
    hold: 0,
    dropout: 0,
    rejected: 0,
  };

  for (const s of realStudents) {
    if (s.status === 'active') counts.active += 1;
    else if (s.status === 'pending') counts.pending += 1;
    else if (s.status === 'hold') counts.hold += 1;
    else if (s.status === 'dropout') counts.dropout += 1;
    else if (s.status === 'rejected' || s.status === 'rejected_by_university') counts.rejected += 1;
  }

  return counts;
}

/**
 * Single shared headcount function used across HR, CEO, OrgAdmin, and Attendance dashboards.
 * Counts active staff (excluding top-level admins, centers, students, and test accounts).
 */
export async function getCanonicalHeadcount(
  prisma: any,
  organizationId: string
): Promise<CanonicalHeadcount> {
  const activeUsers: Array<{ id: string; name?: string | null; email?: string | null; userId?: string | null }> =
    await prisma.user.findMany({
      where: {
        organizationId,
        status: 'active',
        role: { notIn: EXCLUDED_STAFF_ROLES },
      },
      select: { id: true, name: true, email: true, userId: true },
    });

  const realStaff = excludeTestAccounts(activeUsers);
  return {
    totalEmployees: realStaff.length,
    employeeIds: realStaff.map((u) => u.id),
  };
}

/**
 * Computes presentToday, onLeave, and absentToday strictly against the canonical staff IDs
 * so presentToday + onLeave + absentToday === totalEmployees everywhere.
 */
export async function getCanonicalAttendanceToday(
  prisma: any,
  organizationId: string,
  employeeIds: string[],
  startOfDay: Date,
  endOfDay: Date
): Promise<CanonicalAttendanceToday> {
  if (employeeIds.length === 0) {
    return { presentToday: 0, onLeave: 0, absentToday: 0 };
  }

  const todayRows: Array<{ userId: string; status: string }> = await prisma.attendance.findMany({
    where: {
      organizationId,
      userId: { in: employeeIds },
      date: { gte: startOfDay, lte: endOfDay },
    },
    select: { userId: true, status: true },
  });

  const presentSet = new Set<string>();
  const leaveSet = new Set<string>();

  for (const row of todayRows) {
    if (row.status === 'leave') {
      leaveSet.add(row.userId);
    } else if (row.status !== 'absent') {
      presentSet.add(row.userId);
    }
  }

  // If an employee has both a non-absent record and leave, count as present
  for (const uid of presentSet) {
    leaveSet.delete(uid);
  }

  const presentToday = presentSet.size;
  const onLeave = leaveSet.size;
  const absentToday = Math.max(0, employeeIds.length - presentToday - onLeave);

  return { presentToday, onLeave, absentToday };
}
