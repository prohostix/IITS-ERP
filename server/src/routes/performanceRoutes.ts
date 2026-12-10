import express, { NextFunction, Response } from 'express';
import { z } from 'zod';
import { protect, AuthRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { excludeTestAccounts } from '../utils/testAccounts.js';
import { buildPaginationMeta } from '../utils/pagination.js';
import prisma from '../lib/prisma.js';
import {
  DEFAULT_TEMPLATES,
  VALID_GROUPS,
  PerformanceGroupKey,
  TemplateKraDef,
  groupFor,
  evaluateTemplate,
} from '../utils/performanceScoring.js';
import {
  METRIC_CATALOG,
  METRIC_CATALOG_MAP,
  getCurrentIstMonth,
  computeMetricsForUsers,
  computeWorkingStyleForUser,
} from '../utils/performanceMetrics.js';

const router = express.Router();

const PERFORMANCE_ALLOWED_ROLES = new Set(['hr_admin', 'ceo', 'org_admin', 'superadmin']);

function requirePerformanceRole(req: AuthRequest, res: Response, next: NextFunction): void {
  const role = req.user?.role;
  if (!role || !PERFORMANCE_ALLOWED_ROLES.has(role)) {
    res.status(403).json({ success: false, message: 'Access denied' });
    return;
  }
  next();
}

router.use(protect, requirePerformanceRole);

const PERIOD_RE = /^\d{4}-\d{2}$/;

export function parseMonth(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return PERIOD_RE.test(s) ? s : getCurrentIstMonth();
}

function parseGroup(raw: unknown): PerformanceGroupKey {
  const s = String(raw || 'general').trim().toLowerCase() as PerformanceGroupKey;
  return VALID_GROUPS.includes(s) ? s : 'general';
}

export async function getEffectiveTemplate(
  orgId: string,
  groupKey: PerformanceGroupKey
): Promise<{ isDefault: boolean; kras: TemplateKraDef[] }> {
  try {
    const savedKras = await (prisma as any).performanceKra.findMany({
      where: { orgId, groupKey, active: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (!savedKras || savedKras.length === 0) {
      return { isDefault: true, kras: DEFAULT_TEMPLATES[groupKey] };
    }
    const kraIds = savedKras.map((k: any) => k.id);
    const savedKpis = await (prisma as any).performanceKpi.findMany({
      where: { orgId, kraId: { in: kraIds }, active: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const kpisByKra = new Map<string, any[]>();
    for (const kpi of savedKpis || []) {
      if (!kpisByKra.has(kpi.kraId)) kpisByKra.set(kpi.kraId, []);
      kpisByKra.get(kpi.kraId)!.push({
        name: kpi.name,
        metricKey: kpi.metricKey,
        target: Number(kpi.target),
        direction: kpi.direction === 'lower' ? 'lower' : 'higher',
        unit: kpi.unit || METRIC_CATALOG_MAP.get(kpi.metricKey)?.unit || '',
      });
    }
    const assembled: TemplateKraDef[] = savedKras.map((k: any) => ({
      name: k.name,
      description: k.description || undefined,
      weight: Number(k.weight),
      kpis: kpisByKra.get(k.id) || [],
    }));
    return { isDefault: false, kras: assembled };
  } catch {
    return { isDefault: true, kras: DEFAULT_TEMPLATES[groupKey] };
  }
}

export async function getAllEffectiveTemplates(
  orgId: string
): Promise<Record<PerformanceGroupKey, TemplateKraDef[]>> {
  const entries = await Promise.all(
    VALID_GROUPS.map(async (g) => [g, (await getEffectiveTemplate(orgId, g)).kras] as const)
  );
  return Object.fromEntries(entries) as Record<PerformanceGroupKey, TemplateKraDef[]>;
}

// GET /api/v1/performance/catalog
router.get(
  '/catalog',
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    res.json({ success: true, data: METRIC_CATALOG });
  })
);

// GET /api/v1/performance/report
router.get(
  '/report',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const orgId = req.user.organizationId;
    const month = parseMonth(req.query.month);
    const rawPage = parseInt(String(req.query.page ?? '1'), 10);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
    const rawLimit = parseInt(String(req.query.limit ?? '25'), 10);
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 25;
    const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const departmentId =
      typeof req.query.departmentId === 'string' && req.query.departmentId && req.query.departmentId !== 'all'
        ? req.query.departmentId.trim()
        : undefined;

    const baseWhere: any = {
      organizationId: orgId,
      role: { notIn: ['center_admin', 'student', 'superadmin'] },
      AND: [
        { OR: [{ status: 'active' }, { status: null }, { status: '' }] },
      ],
    };
    if (departmentId) {
      baseWhere.departmentId = departmentId;
    }
    if (rawSearch) {
      baseWhere.AND.push({
        OR: [
          { name: { contains: rawSearch, mode: 'insensitive' } },
          { userId: { contains: rawSearch, mode: 'insensitive' } },
        ],
      });
    }

    // Fetch filtered active users (search applied BEFORE pagination) and exclude test accounts
    const allCandidates = await prisma.user.findMany({
      where: baseWhere,
      orderBy: [{ name: 'asc' }],
      select: {
        id: true,
        userId: true,
        name: true,
        email: true, // used ONLY for excludeTestAccounts; NEVER returned in response
        role: true,
        departmentId: true,
        department: { select: { id: true, name: true } },
      },
    });

    const realUsers = excludeTestAccounts(allCandidates);
    const total = realUsers.length;
    const skip = (page - 1) * limit;
    const pageUsers = realUsers.slice(skip, skip + limit);

    const templatesByGroup = await getAllEffectiveTemplates(orgId);
    const neededMetrics = new Set<string>();
    const pageGroups = new Set<PerformanceGroupKey>(pageUsers.map((u) => groupFor(u)));
    for (const g of pageGroups) {
      for (const kra of templatesByGroup[g]) {
        for (const kpi of kra.kpis) {
          neededMetrics.add(kpi.metricKey);
        }
      }
    }

    const pageUserIds = pageUsers.map((u) => u.id);
    const { valuesByUser, asOfByUser, progress, medianReviewHoursByUser } = await computeMetricsForUsers(
      orgId,
      pageUserIds,
      month,
      neededMetrics
    );

    const rows = pageUsers.map((u) => {
      const group = groupFor(u);
      const scored = evaluateTemplate(
        templatesByGroup[group],
        valuesByUser[u.id] || {},
        asOfByUser[u.id] || {},
        { prorationFactor: progress.factor }
      );
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        departmentName: u.department?.name || null,
        group,
        overallScore: scored.overallScore,
        band: scored.band,
        medianReviewHours: medianReviewHoursByUser[u.id] ?? null,
        kras: scored.kras.map((k) => ({
          name: k.name,
          weight: k.weight,
          score: k.score,
        })),
      };
    });

    const scoredOverall = rows
      .map((r) => r.overallScore)
      .filter((s): s is number => typeof s === 'number');
    const orgAverageScore =
      scoredOverall.length > 0
        ? Math.round((scoredOverall.reduce((a, b) => a + b, 0) / scoredOverall.length) * 10) / 10
        : null;

    const pagination = buildPaginationMeta(total, page, limit);
    res.json({
      success: true,
      month,
      proration: progress,
      pagination,
      orgAverages: {
        overallScore: orgAverageScore,
        scoredCount: scoredOverall.length,
        totalEmployees: total,
      },
      data: rows,
    });
  })
);

// GET /api/v1/performance/employee/:userId
router.get(
  '/employee/:userId',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const orgId = req.user.organizationId;
    const userId = String(req.params.userId || '').trim();
    const month = parseMonth(req.query.month);

    const emp = await prisma.user.findFirst({
      where: { id: userId, organizationId: orgId },
      select: {
        id: true,
        name: true,
        role: true,
        department: { select: { id: true, name: true } },
      },
    });
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found' });
      return;
    }

    const group = groupFor(emp);
    const { isDefault, kras: template } = await getEffectiveTemplate(orgId, group);
    const neededMetrics = new Set<string>();
    for (const kra of template) {
      for (const kpi of kra.kpis) neededMetrics.add(kpi.metricKey);
    }

    const [{ valuesByUser, asOfByUser, progress, medianReviewHoursByUser }, workingStyle, snapshots] = await Promise.all([
      computeMetricsForUsers(orgId, [emp.id], month, neededMetrics),
      computeWorkingStyleForUser(orgId, emp.id, month),
      (prisma as any).performanceSnapshot
        .findMany({
          where: { orgId, userId: emp.id },
          orderBy: { period: 'desc' },
          take: 6,
          select: { id: true, period: true, overallScore: true, band: true, createdAt: true, updatedAt: true },
        })
        .catch(() => []),
    ]);

    const scored = evaluateTemplate(
      template,
      valuesByUser[emp.id] || {},
      asOfByUser[emp.id] || {},
      { prorationFactor: progress.factor }
    );

    res.json({
      success: true,
      data: {
        month,
        proration: progress,
        medianReviewHours: medianReviewHoursByUser[emp.id] ?? null,
        employee: {
          id: emp.id,
          name: emp.name,
          role: emp.role,
          departmentName: emp.department?.name || null,
          group,
        },
        isDefaultTemplate: isDefault,
        overallScore: scored.overallScore,
        band: scored.band,
        kras: scored.kras,
        workingStyle,
        snapshots,
      },
    });
  })
);

// GET /api/v1/performance/templates?group=
router.get(
  '/templates',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const orgId = req.user.organizationId;
    const group = parseGroup(req.query.group);
    const { isDefault, kras } = await getEffectiveTemplate(orgId, group);
    res.json({
      success: true,
      data: {
        group,
        isDefault,
        kras,
        catalog: METRIC_CATALOG,
      },
    });
  })
);

const templateKpiSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    metricKey: z.string().trim().min(1).max(80),
    target: z.number().positive(),
    direction: z.enum(['higher', 'lower']).default('higher'),
    unit: z.string().trim().max(30).optional(),
  })
  .strict();

const templateKraSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(300).optional(),
    weight: z.number().int().min(1).max(100),
    kpis: z.array(templateKpiSchema).min(1).max(6),
  })
  .strict();

const updateTemplateSchema = z
  .object({
    kras: z.array(templateKraSchema).min(1).max(8),
  })
  .strict();

// PUT /api/v1/performance/templates/:group
router.put(
  '/templates/:group',
  validateBody(updateTemplateSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const orgId = req.user.organizationId;
    const rawGroup = String(req.params.group || '').trim().toLowerCase() as PerformanceGroupKey;
    if (!VALID_GROUPS.includes(rawGroup)) {
      res.status(400).json({ success: false, message: 'Invalid performance group' });
      return;
    }

    const { kras } = req.body as z.infer<typeof updateTemplateSchema>;
    const weightSum = kras.reduce((sum, k) => sum + k.weight, 0);
    if (weightSum !== 100) {
      res.status(400).json({ success: false, message: `KRA weights must sum to 100 (got ${weightSum})` });
      return;
    }

    for (const kra of kras) {
      for (const kpi of kra.kpis) {
        if (!METRIC_CATALOG_MAP.has(kpi.metricKey)) {
          res.status(400).json({ success: false, message: `Unknown metricKey: ${kpi.metricKey}` });
          return;
        }
      }
    }

    await prisma.$transaction(async (tx: any) => {
      const existingKras = await tx.performanceKra.findMany({
        where: { orgId, groupKey: rawGroup, active: true },
        select: { id: true },
      });
      const oldIds = existingKras.map((k: any) => k.id);
      if (oldIds.length > 0) {
        await tx.performanceKpi.updateMany({
          where: { orgId, kraId: { in: oldIds }, active: true },
          data: { active: false },
        });
        await tx.performanceKra.updateMany({
          where: { orgId, id: { in: oldIds } },
          data: { active: false },
        });
      }

      for (let i = 0; i < kras.length; i++) {
        const kra = kras[i];
        const createdKra = await tx.performanceKra.create({
          data: {
            orgId,
            groupKey: rawGroup,
            name: kra.name,
            description: kra.description || null,
            weight: kra.weight,
            sortOrder: i,
            active: true,
          },
        });
        for (let j = 0; j < kra.kpis.length; j++) {
          const kpi = kra.kpis[j];
          const catalogEntry = METRIC_CATALOG_MAP.get(kpi.metricKey);
          await tx.performanceKpi.create({
            data: {
              orgId,
              kraId: createdKra.id,
              name: kpi.name,
              metricKey: kpi.metricKey,
              target: kpi.target,
              direction: kpi.direction,
              unit: kpi.unit ?? catalogEntry?.unit ?? '',
              sortOrder: j,
              active: true,
            },
          });
        }
      }
    });

    const updated = await getEffectiveTemplate(orgId, rawGroup);
    res.json({ success: true, data: { group: rawGroup, ...updated } });
  })
);

const snapshotOneSchema = z
  .object({
    userId: z.string().trim().min(1).max(80),
    month: z.string().regex(PERIOD_RE),
  })
  .strict();

const snapshotBulkSchema = z
  .object({
    month: z.string().regex(PERIOD_RE),
  })
  .strict();

// POST /api/v1/performance/snapshots
router.post(
  '/snapshots',
  validateBody(snapshotOneSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const orgId = req.user.organizationId;
    const { userId, month } = req.body as z.infer<typeof snapshotOneSchema>;

    const emp = await prisma.user.findFirst({
      where: { id: userId, organizationId: orgId },
      select: { id: true, role: true },
    });
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found' });
      return;
    }

    const group = groupFor(emp);
    const { kras: template } = await getEffectiveTemplate(orgId, group);
    const neededMetrics = new Set<string>();
    for (const kra of template) {
      for (const kpi of kra.kpis) neededMetrics.add(kpi.metricKey);
    }

    const { valuesByUser, asOfByUser, progress } = await computeMetricsForUsers(
      orgId,
      [emp.id],
      month,
      neededMetrics
    );
    const scored = evaluateTemplate(
      template,
      valuesByUser[emp.id] || {},
      asOfByUser[emp.id] || {},
      { prorationFactor: progress.factor }
    );

    const saved = await (prisma as any).performanceSnapshot.upsert({
      where: { userId_period: { userId: emp.id, period: month } },
      create: {
        orgId,
        userId: emp.id,
        period: month,
        overallScore: scored.overallScore ?? 0,
        band: scored.band,
        details: { group, kras: scored.kras },
        savedBy: String(req.user.id),
      },
      update: {
        overallScore: scored.overallScore ?? 0,
        band: scored.band,
        details: { group, kras: scored.kras },
        savedBy: String(req.user.id),
      },
    });

    res.status(201).json({
      success: true,
      data: {
        id: saved.id,
        userId: saved.userId,
        period: saved.period,
        overallScore: saved.overallScore,
        band: saved.band,
      },
    });
  })
);

// POST /api/v1/performance/snapshots/bulk
router.post(
  '/snapshots/bulk',
  validateBody(snapshotBulkSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const orgId = req.user.organizationId;
    const { month } = req.body as z.infer<typeof snapshotBulkSchema>;

    const candidates = await prisma.user.findMany({
      where: {
        organizationId: orgId,
        role: { notIn: ['center_admin', 'student', 'superadmin'] },
        AND: [{ OR: [{ status: 'active' }, { status: null }, { status: '' }] }],
      },
      select: { id: true, name: true, email: true, userId: true, role: true },
    });
    const realUsers = excludeTestAccounts(candidates);
    const templatesByGroup = await getAllEffectiveTemplates(orgId);

    const neededMetrics = new Set<string>();
    for (const g of VALID_GROUPS) {
      for (const kra of templatesByGroup[g]) {
        for (const kpi of kra.kpis) neededMetrics.add(kpi.metricKey);
      }
    }

    const { valuesByUser, asOfByUser, progress } = await computeMetricsForUsers(
      orgId,
      realUsers.map((u) => u.id),
      month,
      neededMetrics
    );

    let savedCount = 0;
    for (const emp of realUsers) {
      const group = groupFor(emp);
      const scored = evaluateTemplate(
        templatesByGroup[group],
        valuesByUser[emp.id] || {},
        asOfByUser[emp.id] || {},
        { prorationFactor: progress.factor }
      );
      await (prisma as any).performanceSnapshot.upsert({
        where: { userId_period: { userId: emp.id, period: month } },
        create: {
          orgId,
          userId: emp.id,
          period: month,
          overallScore: scored.overallScore ?? 0,
          band: scored.band,
          details: { group, kras: scored.kras },
          savedBy: String(req.user.id),
        },
        update: {
          overallScore: scored.overallScore ?? 0,
          band: scored.band,
          details: { group, kras: scored.kras },
          savedBy: String(req.user.id),
        },
      });
      savedCount++;
    }

    res.status(201).json({ success: true, data: { month, savedCount } });
  })
);

export default router;
