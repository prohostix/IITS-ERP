// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { excludeTestAccounts } from '../utils/testAccounts.js';
import {
  PerformanceGroupKey,
  groupFor,
  evaluateTemplate,
} from '../utils/performanceScoring.js';
import { computeMetricsForUsers } from '../utils/performanceMetrics.js';
import { getAllEffectiveTemplates, parseMonth } from '../routes/performanceRoutes.js';

export const getPerformanceMetrics = asyncHandler(async (req: AuthRequest, res: Response) => {
  const [total, completed] = await Promise.all([
    prisma.task.count({ where: { organizationId: req.user.organizationId } }),
    prisma.task.count({ where: { organizationId: req.user.organizationId, status: 'completed' as any } })
  ]);
  res.json({ success: true, data: { taskCompletionRate: total > 0 ? (completed / total) * 100 : 0 } });
});

export const getRiskMetrics = asyncHandler(async (req: AuthRequest, res: Response) => {
  const overdue = await prisma.task.count({ where: { organizationId: req.user.organizationId, status: 'overdue' as any } });
  res.json({ success: true, data: { overdueTasks: overdue } });
});

export const getEscalations = asyncHandler(async (req: AuthRequest, res: Response) => {
  const escalations = await prisma.escalation.findMany({ where: { organizationId: req.user.organizationId }, include: { employee: true } });
  res.json({ success: true, count: escalations.length, data: escalations });
});

export const handleEscalation = asyncHandler(async (req: AuthRequest, res: Response) => {
  const escalation = await prisma.escalation.update({ where: { id: req.params.id }, data: req.body });
  res.json({ success: true, data: escalation });
});

export const getAnalytics = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;

  // 1. Employee Performance
  const users = await prisma.user.findMany({
    where: { 
      organizationId: orgId,
      role: { in: ['ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager', 'finance_admin', 'hr_admin', 'sales_admin', 'finance', 'sales', 'employee', 'staff'] }
    },
    include: { assignedTasks: true }
  });

  const employeePerformance = users.map(u => {
    const total = u.assignedTasks.length;
    const completed = u.assignedTasks.filter(t => t.status === 'completed').length;
    const overdue = u.assignedTasks.filter(t => t.status !== 'completed' && new Date(t.deadline) < new Date()).length;
    const inProgress = u.assignedTasks.filter(t => t.status === 'in_progress').length;
    const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;
    const overdueRate = total > 0 ? Math.round((overdue / total) * 100) : 0;
    const score = total > 0 ? Math.max(0, Math.min(100, Math.round(completionRate - (overdueRate * 0.5)))) : 0;

    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      total,
      completed,
      overdue,
      inProgress,
      completionRate,
      score
    };
  }).sort((a, b) => b.score - a.score);

  // 2. Department Efficiency
  const departments = await prisma.department.findMany({
    where: { organizationId: orgId },
    include: { tasks: true, _count: { select: { users: true } } }
  });

  const departmentEfficiency = departments.map(d => {
    const total = d.tasks.length;
    const completed = d.tasks.filter(t => t.status === 'completed').length;
    const overdue = d.tasks.filter(t => t.status !== 'completed' && new Date(t.deadline) < new Date()).length;
    const inProgress = d.tasks.filter(t => t.status === 'in_progress').length;
    const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;
    const overdueRate = total > 0 ? Math.round((overdue / total) * 100) : 0;
    const efficiency = total > 0 ? Math.max(0, Math.min(100, Math.round(completionRate - (overdueRate * 0.5)))) : 0;

    return {
      departmentId: d.id,
      name: d.name,
      type: d.type || 'General',
      memberCount: d._count.users,
      total,
      completed,
      overdue,
      inProgress,
      completionRate,
      overdueRate,
      efficiency
    };
  }).sort((a, b) => b.efficiency - a.efficiency);

  res.json({ 
    success: true, 
    data: { 
      employeePerformance, 
      departmentEfficiency 
    } 
  });
});

export const getDepartmentManagers = asyncHandler(async (req: AuthRequest, res: Response) => {
  const managers = await prisma.user.findMany({ where: { organizationId: req.user.organizationId, role: { in: ['dept_admin', 'ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager', 'finance_admin', 'finance_sub_admin', 'hr_admin', 'hr_sub_admin', 'sales_admin', 'sales_sub_admin', 'branch_manager'] } } });
  res.json({ success: true, count: managers.length, data: managers });
});

export const assignTask = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { assignedTo, ...rest } = req.body;
  const task = await prisma.task.create({ data: { ...rest, assignedTo, organizationId: req.user.organizationId, createdBy: req.user.id } });
  res.status(201).json({ success: true, data: task });
});

export const getKPIKRAReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const month = parseMonth(req.query.month);

  const allCandidates = await prisma.user.findMany({
    where: {
      organizationId: orgId,
      role: { notIn: ['center_admin', 'student', 'superadmin'] },
      AND: [
        { OR: [{ status: 'active' }, { status: null }, { status: '' }] },
      ],
    },
    orderBy: [{ name: 'asc' }],
    select: {
      id: true,
      userId: true,
      name: true,
      email: true,
      designation: true,
      role: true,
      status: true,
      departmentId: true,
      department: { select: { id: true, name: true } },
    },
  });

  const realUsers = excludeTestAccounts(allCandidates);
  const templatesByGroup = await getAllEffectiveTemplates(orgId);

  const neededMetrics = new Set<string>();
  const userGroups = new Set<PerformanceGroupKey>(realUsers.map((u) => groupFor(u)));
  for (const g of userGroups) {
    for (const kra of templatesByGroup[g]) {
      for (const kpi of kra.kpis) {
        neededMetrics.add(kpi.metricKey);
      }
    }
  }

  const { valuesByUser, asOfByUser, progress, medianReviewHoursByUser } = await computeMetricsForUsers(
    orgId,
    realUsers.map((u) => u.id),
    month,
    neededMetrics
  );

  const mapKpiStatus = (
    actual: number | null,
    attainment: number | null
  ): 'achieved' | 'on_track' | 'at_risk' | 'missed' | 'no_data' => {
    if (actual === null || attainment === null) return 'no_data';
    if (attainment >= 100) return 'achieved';
    if (attainment >= 75) return 'on_track';
    if (attainment >= 60) return 'at_risk';
    return 'missed';
  };

  const reports = realUsers.map((u) => {
    const group = groupFor(u);
    const scored = evaluateTemplate(
      templatesByGroup[group],
      valuesByUser[u.id] || {},
      asOfByUser[u.id] || {},
      { prorationFactor: progress.factor }
    );

    const kpis: Array<{
      id: string;
      title: string;
      metricKey: string;
      target: number;
      fullMonthTarget?: number;
      targetProrated: boolean;
      achieved: number | null;
      unit: string;
      period: string;
      attainment: number | null;
      status: 'achieved' | 'on_track' | 'at_risk' | 'missed' | 'no_data';
    }> = [];

    scored.kras.forEach((kra, kraIdx) => {
      kra.kpis.forEach((kpi, kpiIdx) => {
        kpis.push({
          id: `${u.id}:${kraIdx}:${kpiIdx}:${kpi.metricKey}`,
          title: kpi.name,
          metricKey: kpi.metricKey,
          target: kpi.target,
          ...(kpi.targetProrated ? { fullMonthTarget: kpi.fullMonthTarget } : {}),
          targetProrated: Boolean(kpi.targetProrated),
          achieved: kpi.actual,
          unit: kpi.unit,
          period: month,
          attainment: kpi.attainment,
          status: mapKpiStatus(kpi.actual, kpi.attainment),
        });
      });
    });

    const scoredAttainments = kpis
      .map((k) => k.attainment)
      .filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
    const avgPct =
      scoredAttainments.length > 0
        ? Math.round(scoredAttainments.reduce((s, v) => s + v, 0) / scoredAttainments.length)
        : 0;

    const kpiSummary = {
      total: kpis.length,
      achieved: kpis.filter((k) => k.status === 'achieved').length,
      atRisk: kpis.filter((k) => k.status === 'at_risk').length,
      missed: kpis.filter((k) => k.status === 'missed').length,
      noData: kpis.filter((k) => k.status === 'no_data').length,
      avgPct,
    };

    const kras = scored.kras.map((kra, idx) => ({
      id: `${u.id}:kra:${idx}`,
      area: kra.name,
      description: kra.description,
      weightage: kra.weight,
      score: kra.score,
      rating: kra.score !== null ? Math.round(Math.max(0.1, kra.score / 20) * 10) / 10 : undefined,
    }));

    const totalWeightage = kras.reduce((s, k) => s + (Number(k.weightage) || 0), 0);
    const overallRating =
      scored.overallScore !== null
        ? Math.round(Math.max(0.1, scored.overallScore / 20) * 10) / 10
        : undefined;

    const kraSummary = {
      total: kras.length,
      avgRating:
        scored.overallScore !== null
          ? Math.max(0.1, scored.overallScore / 20).toFixed(1)
          : null,
      totalWeightage,
    };

    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      designation: u.designation || undefined,
      role: u.role,
      department: u.department?.name || 'Unassigned',
      status: u.status || 'active',
      group,
      overallScore: scored.overallScore,
      band: scored.band,
      overallRating,
      medianReviewHours: medianReviewHoursByUser[u.id] ?? null,
      kpis,
      kpiSummary,
      kras,
      kraSummary,
    };
  });

  res.json({
    success: true,
    month,
    proration: progress,
    data: reports,
  });
});

export const getCenterOnboardingOverview = asyncHandler(async (req: AuthRequest, res: Response) => {
  const centers = await prisma.studyCenter.findMany({ where: { organizationId: req.user.organizationId } });
  res.json({ success: true, data: centers });
});

export const getStudentEnrollmentOverview = asyncHandler(async (req: AuthRequest, res: Response) => {
  const enrollments = await prisma.enrollment.findMany({
    where: { organizationId: req.user.organizationId },
    include: {
      program: true,
      studyCenter: true,
      session: true
    },
    orderBy: { createdAt: 'desc' }
  });

  const statusCounts: Record<string, number> = {};
  enrollments.forEach(e => {
    statusCounts[e.status] = (statusCounts[e.status] || 0) + 1;
  });

  const monthlyMap: Record<string, { month: string; total: number; enrolled: number; pending: number; rejected: number }> = {};
  
  enrollments.forEach(e => {
    const date = new Date(e.createdAt);
    const monthStr = date.toLocaleString('default', { month: 'short', year: '2-digit' });
    
    if (!monthlyMap[monthStr]) {
      monthlyMap[monthStr] = { month: monthStr, total: 0, enrolled: 0, pending: 0, rejected: 0 };
    }
    
    monthlyMap[monthStr].total += 1;
    if (e.status === 'enrolled') {
      monthlyMap[monthStr].enrolled += 1;
    } else if (e.status === 'rejected' || e.status === 'department_rejected') {
      monthlyMap[monthStr].rejected += 1;
    } else {
      monthlyMap[monthStr].pending += 1;
    }
  });

  const sortedMonths = Object.keys(monthlyMap).sort((a, b) => {
    const dateA = new Date('01 ' + a);
    const dateB = new Date('01 ' + b);
    return dateA.getTime() - dateB.getTime();
  });
  
  const monthly = sortedMonths.map(m => monthlyMap[m]);

  res.json({
    success: true,
    data: {
      statusCounts,
      total: enrollments.length,
      enrollments,
      monthly
    }
  });
});
