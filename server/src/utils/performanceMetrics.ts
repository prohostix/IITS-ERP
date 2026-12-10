import prisma from '../lib/prisma.js';
import { computeProrationFactor, type MetricDirection } from './performanceScoring.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const PRESENT_STATUSES = new Set(['present', 'late', 'half_day']);
const LEAD_ACTIVITY_PREFIX = 'sales/leads';

export interface MetricCatalogEntry {
  key: string;
  label: string;
  unit: string;
  direction: MetricDirection;
  description: string;
}

export const METRIC_CATALOG: MetricCatalogEntry[] = [
  { key: 'attendance_present_pct', label: 'Attendance Rate', unit: '%', direction: 'higher', description: 'Present days divided by working days so far in the month' },
  { key: 'punctuality_pct', label: 'Punctuality Rate', unit: '%', direction: 'higher', description: 'Present days without late arrival divided by present days' },
  { key: 'avg_working_hours', label: 'Average Working Hours', unit: 'hrs', direction: 'higher', description: 'Average logged working hours across present days' },
  { key: 'tasks_on_time_pct', label: 'Tasks Completed On Time', unit: '%', direction: 'higher', description: 'Tasks with deadline in month completed on or before deadline' },
  { key: 'tasks_completed', label: 'Tasks Completed', unit: 'tasks', direction: 'higher', description: 'Count of tasks completed during the month' },
  { key: 'leads_created', label: 'Leads Created', unit: 'leads', direction: 'higher', description: 'New leads referred during the month' },
  { key: 'lead_conversion_pct', label: 'Lead Conversion Rate', unit: '%', direction: 'higher', description: 'Converted leads divided by leads created in the month' },
  { key: 'enrollments_created', label: 'Enrollments Created', unit: 'enrollments', direction: 'higher', description: 'Non-rejected enrollments credited during the month' },
  { key: 'centers_onboarded', label: 'Centers Onboarded', unit: 'centers', direction: 'higher', description: 'Study centers referred and created in the month' },
  { key: 'target_attainment_pct', label: 'Target Attainment', unit: '%', direction: 'higher', description: 'Stored target achieved / target for targets overlapping the month' },
  { key: 'usage_active_days', label: 'ERP Active Days', unit: 'days', direction: 'higher', description: 'Distinct IST days with recorded ERP usage' },
  { key: 'usage_avg_active_minutes', label: 'Avg Active Minutes / Day', unit: 'min', direction: 'higher', description: 'Average active minutes per active day in the ERP' },
  { key: 'action_count', label: 'ERP Action Count', unit: 'actions', direction: 'higher', description: 'Successful mutating ERP actions logged during the month' },
  { key: 'lead_updates', label: 'Lead Follow-up Updates', unit: 'updates', direction: 'higher', description: 'Lead action updates logged during the month' },
  { key: 'doc_review_within_24h_pct', label: 'Document Review Within 24h', unit: '%', direction: 'higher', description: 'Share of document and finance reviews cleared within 24 working hours (Mon-Sat 09:00-18:00 IST, excluding holidays)' },
];

export const METRIC_CATALOG_MAP = new Map<string, MetricCatalogEntry>(
  METRIC_CATALOG.map((m) => [m.key, m])
);

export function getCurrentIstMonth(): string {
  const istNow = new Date(Date.now() + IST_OFFSET_MS);
  const y = istNow.getUTCFullYear();
  const m = String(istNow.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getIstMonthRange(period: string): {
  year: number;
  month: number;
  startUtc: Date;
  endUtc: Date;
  startDateKey: string;
  endDateKey: string;
  daysInMonth: number;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(String(period || '').trim());
  const istNow = new Date(Date.now() + IST_OFFSET_MS);
  const year = match ? Number(match[1]) : istNow.getUTCFullYear();
  const month = match ? Number(match[2]) : istNow.getUTCMonth() + 1;

  // IST midnight on 1st of month = UTC (year, month-1, 1) - 5h30m
  const startUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  // IST 23:59:59.999 on last day of month
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const endUtc = new Date(Date.UTC(year, month - 1, daysInMonth, 23, 59, 59, 999) - IST_OFFSET_MS);

  const mm = String(month).padStart(2, '0');
  return {
    year,
    month,
    startUtc,
    endUtc,
    startDateKey: `${year}-${mm}-01`,
    endDateKey: `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth,
  };
}

export function toIstDateKey(d: Date): string {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toIstMinutesOfDay(d: Date): number {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function toIstHour(d: Date): number {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours();
}

export function formatMinutesToHHMM(avgMins: number | null): string | null {
  if (avgMins === null || Number.isNaN(avgMins)) return null;
  const rounded = Math.round(avgMins) % (24 * 60);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function targetOverlapsMonth(
  target: { period?: string | null; deadline?: Date | null; createdAt?: Date | null },
  period: string,
  startUtc: Date,
  endUtc: Date
): boolean {
  const p = String(target.period || '').trim();
  if (p === period || p === 'all' || p === 'session') return true;
  if (/^\d{4}-Q([1-4])$/i.test(p)) {
    const [yStr, qStr] = p.toUpperCase().split('-Q');
    const y = Number(yStr);
    const q = Number(qStr);
    const [py, pm] = period.split('-').map(Number);
    if (y === py && pm >= (q - 1) * 3 + 1 && pm <= q * 3) return true;
  }
  if (/^\d{4}$/.test(p) && p === period.slice(0, 4)) return true;
  if (target.deadline) {
    const dl = new Date(target.deadline).getTime();
    if (dl >= startUtc.getTime() && dl <= endUtc.getTime()) return true;
  }
  return false;
}

export interface MonthProgress {
  elapsedWorkingDays: number;
  totalWorkingDays: number;
  factor: number;
}

export function countWorkingDays(
  year: number,
  month: number,
  lastDay: number,
  holidayKeys: Set<string> = new Set()
): number {
  let count = 0;
  const mm = String(month).padStart(2, '0');
  for (let d = 1; d <= lastDay; d++) {
    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    const dk = `${year}-${mm}-${String(d).padStart(2, '0')}`;
    if (dow !== 0 && !holidayKeys.has(dk)) {
      count++;
    }
  }
  return count;
}

// Fairness guard: count only document/finance reviews whose stage started on or after go-live.
// Can be removed once the pre-go-live backlog is cleared.
export const REVIEW_KPI_MIN_START = new Date('2026-12-10T00:00:00+05:30');

/**
 * Elapsed working hours between `start` and `end` that fall inside
 * Monday–Saturday, 09:00–18:00 Asia/Kolkata (IST), excluding Sundays and any date in `holidayKeys`.
 */
export function workingHoursBetween(
  start: Date,
  end: Date,
  holidayKeys: Set<string> = new Set()
): number {
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }

  const startIstMs = startMs + IST_OFFSET_MS;
  const endIstMs = endMs + IST_OFFSET_MS;

  const startIstDate = new Date(startIstMs);
  const endIstDate = new Date(endIstMs);

  let dayCursorMs = Date.UTC(
    startIstDate.getUTCFullYear(),
    startIstDate.getUTCMonth(),
    startIstDate.getUTCDate()
  );
  const lastDayMs = Date.UTC(
    endIstDate.getUTCFullYear(),
    endIstDate.getUTCMonth(),
    endIstDate.getUTCDate()
  );

  const DAY_MS = 24 * 60 * 60 * 1000;
  const NINE_HOURS_MS = 9 * 60 * 60 * 1000;
  const EIGHTEEN_HOURS_MS = 18 * 60 * 60 * 1000;

  let totalMs = 0;
  while (dayCursorMs <= lastDayMs) {
    const d = new Date(dayCursorMs);
    const dow = d.getUTCDay();
    if (dow !== 0) {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      const dk = `${y}-${m}-${day}`;
      if (!holidayKeys.has(dk)) {
        const winStart = dayCursorMs + NINE_HOURS_MS;
        const winEnd = dayCursorMs + EIGHTEEN_HOURS_MS;
        const overlap = Math.min(endIstMs, winEnd) - Math.max(startIstMs, winStart);
        if (overlap > 0) totalMs += overlap;
      }
    }
    dayCursorMs += DAY_MS;
  }

  return Math.round((totalMs / (60 * 60 * 1000)) * 100) / 100;
}

export interface ComputedMetricsBatch {
  valuesByUser: Record<string, Record<string, number | null>>;
  asOfByUser: Record<string, Record<string, string | null>>;
  progress: MonthProgress;
  medianReviewHoursByUser: Record<string, number | null>;
}

export async function computeMetricsForUsers(
  orgId: string,
  userIds: string[],
  period: string,
  neededMetrics?: Set<string>
): Promise<ComputedMetricsBatch> {
  const valuesByUser: Record<string, Record<string, number | null>> = {};
  const asOfByUser: Record<string, Record<string, string | null>> = {};
  const medianReviewHoursByUser: Record<string, number | null> = {};
  for (const uid of userIds) {
    valuesByUser[uid] = {};
    asOfByUser[uid] = {};
    medianReviewHoursByUser[uid] = null;
  }

  const need = (key: string) => !neededMetrics || neededMetrics.has(key);
  const { year, month, startUtc, endUtc, daysInMonth } = getIstMonthRange(period);

  // Working days so far in the month (excluding Sundays & org Holidays)
  const istNow = new Date(Date.now() + IST_OFFSET_MS);
  const currentYear = istNow.getUTCFullYear();
  const currentMonth = istNow.getUTCMonth() + 1;
  const currentDay = istNow.getUTCDate();

  let lastCountedDay = daysInMonth;
  if (year > currentYear || (year === currentYear && month > currentMonth)) {
    lastCountedDay = 0;
  } else if (year === currentYear && month === currentMonth) {
    lastCountedDay = currentDay;
  }

  // Attendance dates are stored as UTC midnight for the IST calendar date; pad by 6h
  const attStart = new Date(startUtc.getTime() - 6 * 60 * 60 * 1000);
  const attEnd = new Date(endUtc.getTime() + 6 * 60 * 60 * 1000);

  // Always load org holidays for the month so working-day progress is accurate even when userIds is empty
  const holidays = await prisma.holiday
    .findMany({
      where: { organizationId: orgId, date: { gte: attStart, lte: attEnd } },
      select: { date: true },
    })
    .catch(() => []);

  const holidayKeys = new Set<string>(holidays.map((h: any) => toIstDateKey(new Date(h.date))));
  const totalWorkingDays = countWorkingDays(year, month, daysInMonth, holidayKeys);
  const elapsedWorkingDays = countWorkingDays(year, month, lastCountedDay, holidayKeys);
  const progress: MonthProgress = {
    elapsedWorkingDays,
    totalWorkingDays,
    factor: computeProrationFactor(elapsedWorkingDays, totalWorkingDays),
  };

  if (userIds.length === 0) return { valuesByUser, asOfByUser, progress, medianReviewHoursByUser };

  const needAttendance = need('attendance_present_pct') || need('punctuality_pct') || need('avg_working_hours');
  const needTasks = need('tasks_on_time_pct') || need('tasks_completed');
  const needLeads = need('leads_created') || need('lead_conversion_pct');
  const needEnrollments = need('enrollments_created');
  const needCenters = need('centers_onboarded');
  const needTargets = need('target_attainment_pct');
  const needUsage = need('usage_active_days') || need('usage_avg_active_minutes');
  const needActivity = need('action_count') || need('lead_updates');
  const needReview = need('doc_review_within_24h_pct');

  const [
    attendances,
    tasks,
    leads,
    enrollments,
    centers,
    targets,
    usageSessions,
    activityLogs,
    reviewedEnrollments,
  ] = await Promise.all([
    needAttendance
      ? prisma.attendance.findMany({
          where: { organizationId: orgId, userId: { in: userIds }, date: { gte: attStart, lte: attEnd } },
          select: { userId: true, date: true, status: true, isLate: true, workingHours: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needTasks
      ? prisma.task.findMany({
          where: {
            organizationId: orgId,
            assignedTo: { in: userIds },
            OR: [
              { createdAt: { gte: startUtc, lte: endUtc } },
              { deadline: { gte: startUtc, lte: endUtc } },
              { completedAt: { gte: startUtc, lte: endUtc } },
            ],
          },
          select: { assignedTo: true, createdAt: true, deadline: true, completedAt: true, status: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needLeads
      ? prisma.lead.findMany({
          where: {
            organizationId: orgId,
            referredBy: { in: userIds },
            createdAt: { gte: startUtc, lte: endUtc },
          },
          select: { referredBy: true, status: true, createdAt: true, convertedAt: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needEnrollments
      ? prisma.enrollment.findMany({
          where: {
            organizationId: orgId,
            salesUserId: { in: userIds },
            createdAt: { gte: startUtc, lte: endUtc },
            status: {
              notIn: ['rejected', 'department_rejected', 'ops_rejected', 'university_rejected', 'cancelled', 'dropout', 'refunded'],
            },
          },
          select: { salesUserId: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needCenters
      ? prisma.studyCenter.findMany({
          where: {
            organizationId: orgId,
            referredBy: { in: userIds },
            createdAt: { gte: startUtc, lte: endUtc },
          },
          select: { referredBy: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needTargets
      ? prisma.target.findMany({
          where: { organizationId: orgId, employeeId: { in: userIds } },
          select: { employeeId: true, period: true, deadline: true, target: true, achieved: true, updatedAt: true, createdAt: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needUsage
      ? (prisma as any).usageSession.findMany({
          where: { orgId, userId: { in: userIds }, lastSeenAt: { gte: startUtc, lte: endUtc } },
          select: { userId: true, lastSeenAt: true, activeSeconds: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needActivity
      ? (prisma as any).activityLog.findMany({
          where: { orgId, userId: { in: userIds }, createdAt: { gte: startUtc, lte: endUtc } },
          select: { userId: true, entityType: true },
        }).catch(() => [])
      : Promise.resolve([]),
    needReview
      ? prisma.enrollment.findMany({
          where: {
            organizationId: orgId,
            OR: [
              { departmentReviewedBy: { in: userIds }, departmentReviewedAt: { gte: startUtc, lte: endUtc } },
              { financeReviewedBy: { in: userIds }, financeReviewedAt: { gte: startUtc, lte: endUtc } },
            ],
          },
          select: {
            createdAt: true,
            departmentReviewedBy: true,
            departmentReviewedAt: true,
            financeReviewedBy: true,
            financeReviewedAt: true,
          },
        }).catch(() => [])
      : Promise.resolve([]),
  ]);

  // 1. Attendance metrics
  if (needAttendance) {
    const workingDaysSoFar = progress.elapsedWorkingDays;

    const attByUser = new Map<string, any[]>();
    for (const a of attendances) {
      const dk = toIstDateKey(new Date(a.date));
      if (!dk.startsWith(period)) continue;
      if (!attByUser.has(a.userId)) attByUser.set(a.userId, []);
      attByUser.get(a.userId)!.push(a);
    }

    for (const uid of userIds) {
      const rows = attByUser.get(uid) || [];
      const presentRows = rows.filter((r) => PRESENT_STATUSES.has(String(r.status || '')));
      const presentCount = presentRows.length;
      if (need('attendance_present_pct')) {
        valuesByUser[uid].attendance_present_pct =
          workingDaysSoFar > 0 && rows.length > 0
            ? Math.min(100, Math.round((presentCount / workingDaysSoFar) * 1000) / 10)
            : null;
      }
      if (need('punctuality_pct')) {
        const notLate = presentRows.filter((r) => !r.isLate && String(r.status) !== 'late').length;
        valuesByUser[uid].punctuality_pct =
          presentCount > 0 ? Math.round((notLate / presentCount) * 1000) / 10 : null;
      }
      if (need('avg_working_hours')) {
        const hoursRows = presentRows.filter((r) => Number(r.workingHours || 0) > 0);
        valuesByUser[uid].avg_working_hours =
          hoursRows.length > 0
            ? Math.round((hoursRows.reduce((s, r) => s + Number(r.workingHours || 0), 0) / hoursRows.length) * 100) / 100
            : null;
      }
    }
  }

  // 2. Task metrics
  if (needTasks) {
    const startMs = startUtc.getTime();
    const endMs = endUtc.getTime();
    const dueCutoffMs = Math.min(endMs, Date.now());
    const tasksByUser = new Map<string, any[]>();
    for (const t of tasks) {
      if (!tasksByUser.has(t.assignedTo)) tasksByUser.set(t.assignedTo, []);
      tasksByUser.get(t.assignedTo)!.push(t);
    }
    for (const uid of userIds) {
      const rows = tasksByUser.get(uid) || [];
      if (need('tasks_on_time_pct')) {
        // Only count tasks whose deadline has already passed (a task due in the future is not late)
        const withPassedDeadlineInMonth = rows.filter((t) => {
          const dl = t.deadline ? new Date(t.deadline).getTime() : NaN;
          return !Number.isNaN(dl) && dl >= startMs && dl <= dueCutoffMs;
        });
        if (withPassedDeadlineInMonth.length === 0) {
          valuesByUser[uid].tasks_on_time_pct = null;
        } else {
          const onTime = withPassedDeadlineInMonth.filter((t) => {
            if (!t.completedAt) return false;
            return new Date(t.completedAt).getTime() <= new Date(t.deadline).getTime();
          }).length;
          valuesByUser[uid].tasks_on_time_pct = Math.round((onTime / withPassedDeadlineInMonth.length) * 1000) / 10;
        }
      }
      if (need('tasks_completed')) {
        if (rows.length === 0) {
          valuesByUser[uid].tasks_completed = null;
        } else {
          const completed = rows.filter((t) => {
            if (!t.completedAt) return false;
            const c = new Date(t.completedAt).getTime();
            return c >= startMs && c <= endMs;
          }).length;
          valuesByUser[uid].tasks_completed = completed;
        }
      }
    }
  }

  // 3. Lead metrics
  if (needLeads) {
    const startMs = startUtc.getTime();
    const endMs = endUtc.getTime();
    const leadsByUser = new Map<string, any[]>();
    for (const l of leads) {
      if (!l.referredBy) continue;
      if (!leadsByUser.has(l.referredBy)) leadsByUser.set(l.referredBy, []);
      leadsByUser.get(l.referredBy)!.push(l);
    }
    for (const uid of userIds) {
      const rows = leadsByUser.get(uid) || [];
      const createdInMonth = rows.filter((l) => {
        const c = new Date(l.createdAt).getTime();
        return c >= startMs && c <= endMs;
      });
      // Compare conversions only among leads created in this same month
      const convertedFromPeriod = createdInMonth.filter((l) => {
        if (String(l.status || '').toLowerCase() === 'converted') return true;
        if (l.convertedAt) {
          const cv = new Date(l.convertedAt).getTime();
          return cv >= startMs && cv <= endMs;
        }
        return false;
      });
      if (need('leads_created')) {
        valuesByUser[uid].leads_created = createdInMonth.length;
      }
      if (need('lead_conversion_pct')) {
        valuesByUser[uid].lead_conversion_pct =
          createdInMonth.length > 0
            ? Math.min(100, Math.round((convertedFromPeriod.length / createdInMonth.length) * 1000) / 10)
            : null;
      }
    }
  }

  // 4. Enrollments created
  if (needEnrollments) {
    const counts = new Map<string, number>();
    for (const e of enrollments) {
      if (!e.salesUserId) continue;
      counts.set(e.salesUserId, (counts.get(e.salesUserId) || 0) + 1);
    }
    for (const uid of userIds) {
      valuesByUser[uid].enrollments_created = counts.get(uid) || 0;
    }
  }

  // 5. Centers onboarded
  if (needCenters) {
    const counts = new Map<string, number>();
    for (const c of centers) {
      if (!c.referredBy) continue;
      counts.set(c.referredBy, (counts.get(c.referredBy) || 0) + 1);
    }
    for (const uid of userIds) {
      valuesByUser[uid].centers_onboarded = counts.get(uid) || 0;
    }
  }

  // 6. Stored target attainment (READ-ONLY — never calls calculateAndSyncTargets!)
  if (needTargets) {
    const targetsByUser = new Map<string, any[]>();
    for (const t of targets) {
      if (!t.employeeId) continue;
      if (!targetOverlapsMonth(t, period, startUtc, endUtc)) continue;
      if (!targetsByUser.has(t.employeeId)) targetsByUser.set(t.employeeId, []);
      targetsByUser.get(t.employeeId)!.push(t);
    }
    for (const uid of userIds) {
      const rows = targetsByUser.get(uid) || [];
      const sumTarget = rows.reduce((s, r) => s + (Number(r.target) || 0), 0);
      const sumAchieved = rows.reduce((s, r) => s + (Number(r.achieved) || 0), 0);
      if (sumTarget <= 0) {
        valuesByUser[uid].target_attainment_pct = null;
        asOfByUser[uid].target_attainment_pct = null;
      } else {
        valuesByUser[uid].target_attainment_pct = Math.round((sumAchieved / sumTarget) * 1000) / 10;
        let newestMs = 0;
        for (const r of rows) {
          const ts = r.updatedAt ? new Date(r.updatedAt).getTime() : 0;
          if (ts > newestMs) newestMs = ts;
        }
        asOfByUser[uid].target_attainment_pct = newestMs > 0 ? new Date(newestMs).toISOString() : null;
      }
    }
  }

  // 7. Usage metrics (null when no usage rows yet)
  if (needUsage) {
    const usageByUser = new Map<string, { days: Set<string>; totalSeconds: number }>();
    for (const s of usageSessions) {
      if (!usageByUser.has(s.userId)) {
        usageByUser.set(s.userId, { days: new Set<string>(), totalSeconds: 0 });
      }
      const entry = usageByUser.get(s.userId)!;
      entry.days.add(toIstDateKey(new Date(s.lastSeenAt)));
      entry.totalSeconds += Number(s.activeSeconds || 0);
    }
    for (const uid of userIds) {
      const entry = usageByUser.get(uid);
      if (!entry || entry.days.size === 0) {
        if (need('usage_active_days')) valuesByUser[uid].usage_active_days = null;
        if (need('usage_avg_active_minutes')) valuesByUser[uid].usage_avg_active_minutes = null;
      } else {
        if (need('usage_active_days')) valuesByUser[uid].usage_active_days = entry.days.size;
        if (need('usage_avg_active_minutes')) {
          valuesByUser[uid].usage_avg_active_minutes =
            Math.round((entry.totalSeconds / 60 / entry.days.size) * 10) / 10;
        }
      }
    }
  }

  // 8. Activity log metrics (null when no activity rows yet)
  if (needActivity) {
    const actByUser = new Map<string, { total: number; leadUpdates: number }>();
    for (const a of activityLogs) {
      if (!actByUser.has(a.userId)) actByUser.set(a.userId, { total: 0, leadUpdates: 0 });
      const entry = actByUser.get(a.userId)!;
      entry.total++;
      if (String(a.entityType || '').startsWith(LEAD_ACTIVITY_PREFIX)) {
        entry.leadUpdates++;
      }
    }
    for (const uid of userIds) {
      const entry = actByUser.get(uid);
      if (need('action_count')) {
        valuesByUser[uid].action_count = entry ? entry.total : null;
      }
      if (need('lead_updates')) {
        valuesByUser[uid].lead_updates = entry ? entry.leadUpdates : null;
      }
    }
  }

  // 9. Document & finance review turnaround (working hours Mon-Sat 09:00-18:00 IST, excluding holidays)
  if (needReview) {
    const startMs = startUtc.getTime();
    const endMs = endUtc.getTime();
    const minStartMs = REVIEW_KPI_MIN_START.getTime();
    const userIdSet = new Set(userIds);
    const durationsByUser = new Map<string, number[]>();

    for (const e of reviewedEnrollments as any[]) {
      // Department review stage: createdAt -> departmentReviewedAt
      if (e.departmentReviewedBy && userIdSet.has(e.departmentReviewedBy) && e.departmentReviewedAt) {
        const stageEnd = new Date(e.departmentReviewedAt);
        const stageStart = new Date(e.createdAt);
        const endT = stageEnd.getTime();
        const startT = stageStart.getTime();
        if (endT >= startMs && endT <= endMs && startT >= minStartMs) {
          const hrs = workingHoursBetween(stageStart, stageEnd, holidayKeys);
          if (!durationsByUser.has(e.departmentReviewedBy)) durationsByUser.set(e.departmentReviewedBy, []);
          durationsByUser.get(e.departmentReviewedBy)!.push(hrs);
        }
      }
      // Finance review stage: departmentReviewedAt -> financeReviewedAt
      if (e.financeReviewedBy && userIdSet.has(e.financeReviewedBy) && e.financeReviewedAt && e.departmentReviewedAt) {
        const stageEnd = new Date(e.financeReviewedAt);
        const stageStart = new Date(e.departmentReviewedAt);
        const endT = stageEnd.getTime();
        const startT = stageStart.getTime();
        if (endT >= startMs && endT <= endMs && startT >= minStartMs) {
          const hrs = workingHoursBetween(stageStart, stageEnd, holidayKeys);
          if (!durationsByUser.has(e.financeReviewedBy)) durationsByUser.set(e.financeReviewedBy, []);
          durationsByUser.get(e.financeReviewedBy)!.push(hrs);
        }
      }
    }

    for (const uid of userIds) {
      const durations = durationsByUser.get(uid) || [];
      if (durations.length === 0) {
        valuesByUser[uid].doc_review_within_24h_pct = null;
        medianReviewHoursByUser[uid] = null;
      } else {
        const within24 = durations.filter((h) => h <= 24).length;
        valuesByUser[uid].doc_review_within_24h_pct =
          Math.round((within24 / durations.length) * 1000) / 10;
        const sorted = [...durations].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        medianReviewHoursByUser[uid] = Math.round(med * 10) / 10;
      }
    }
  }

  return { valuesByUser, asOfByUser, progress, medianReviewHoursByUser };
}

export interface WorkingStyleSummary {
  activeDays: number;
  avgActiveMinutesPerDay: number | null;
  typicalFirstActivityTime: string | null;
  typicalLastActivityTime: string | null;
  peakHours: Array<{ hour: number; minutes: number }>;
  topPages: Array<{ page: string; minutes: number }>;
  topActions: Array<{ entityType: string; count: number }>;
  weeklyTrend: Array<{ week: string; minutes: number }>;
}

export async function computeWorkingStyleForUser(
  orgId: string,
  userId: string,
  period: string
): Promise<WorkingStyleSummary> {
  const { startUtc, endUtc } = getIstMonthRange(period);

  const [sessions, activities] = await Promise.all([
    (prisma as any).usageSession
      .findMany({
        where: { orgId, userId, lastSeenAt: { gte: startUtc, lte: endUtc } },
        select: { page: true, firstSeenAt: true, lastSeenAt: true, activeSeconds: true },
      })
      .catch(() => []),
    (prisma as any).activityLog
      .findMany({
        where: { orgId, userId, createdAt: { gte: startUtc, lte: endUtc } },
        select: { entityType: true },
      })
      .catch(() => []),
  ]);

  const dayBounds = new Map<string, { firstMin: number; lastMin: number; seconds: number }>();
  const hourSeconds = new Array<number>(24).fill(0);
  const pageSeconds = new Map<string, number>();
  const weekSeconds = new Map<number, number>();
  let totalSeconds = 0;

  for (const s of sessions) {
    const firstDate = new Date(s.firstSeenAt);
    const lastDate = new Date(s.lastSeenAt);
    const sec = Number(s.activeSeconds || 0);
    totalSeconds += sec;

    const dk = toIstDateKey(lastDate);
    const firstMin = toIstMinutesOfDay(firstDate);
    const lastMin = toIstMinutesOfDay(lastDate);
    const existing = dayBounds.get(dk);
    if (!existing) {
      dayBounds.set(dk, { firstMin, lastMin, seconds: sec });
    } else {
      existing.firstMin = Math.min(existing.firstMin, firstMin);
      existing.lastMin = Math.max(existing.lastMin, lastMin);
      existing.seconds += sec;
    }

    const h = toIstHour(firstDate);
    hourSeconds[h] += sec;

    pageSeconds.set(s.page, (pageSeconds.get(s.page) || 0) + sec);

    const dayNum = Number(dk.slice(8, 10)) || 1;
    const weekIdx = Math.min(5, Math.ceil(dayNum / 7));
    weekSeconds.set(weekIdx, (weekSeconds.get(weekIdx) || 0) + sec);
  }

  const activeDays = dayBounds.size;
  let typicalFirstActivityTime: string | null = null;
  let typicalLastActivityTime: string | null = null;

  if (activeDays > 0) {
    let sumFirst = 0;
    let sumLast = 0;
    for (const b of dayBounds.values()) {
      sumFirst += b.firstMin;
      sumLast += b.lastMin;
    }
    typicalFirstActivityTime = formatMinutesToHHMM(sumFirst / activeDays);
    typicalLastActivityTime = formatMinutesToHHMM(sumLast / activeDays);
  }

  const peakHours = hourSeconds.map((sec, hour) => ({
    hour,
    minutes: Math.round((sec / 60) * 10) / 10,
  }));

  const topPages = Array.from(pageSeconds.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([page, sec]) => ({ page, minutes: Math.round((sec / 60) * 10) / 10 }));

  const actionCounts = new Map<string, number>();
  for (const a of activities) {
    const et = String(a.entityType || 'unknown');
    actionCounts.set(et, (actionCounts.get(et) || 0) + 1);
  }
  const topActions = Array.from(actionCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([entityType, count]) => ({ entityType, count }));

  const weeklyTrend = [1, 2, 3, 4, 5].map((w) => ({
    week: `Week ${w}`,
    minutes: Math.round(((weekSeconds.get(w) || 0) / 60) * 10) / 10,
  }));

  return {
    activeDays,
    avgActiveMinutesPerDay:
      activeDays > 0 ? Math.round((totalSeconds / 60 / activeDays) * 10) / 10 : null,
    typicalFirstActivityTime,
    typicalLastActivityTime,
    peakHours,
    topPages,
    topActions,
    weeklyTrend,
  };
}
