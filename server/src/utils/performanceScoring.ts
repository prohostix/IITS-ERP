export type PerformanceGroupKey = 'sales' | 'general' | 'hr' | 'finance' | 'operations';
export type MetricDirection = 'higher' | 'lower';

export interface TemplateKpiDef {
  name: string;
  metricKey: string;
  target: number;
  direction: MetricDirection;
  unit: string;
}

export interface TemplateKraDef {
  name: string;
  description?: string;
  weight: number;
  kpis: TemplateKpiDef[];
}

const HR_TEMPLATE: TemplateKraDef[] = [
  {
    name: 'Attendance & discipline',
    description: 'Presence and punctuality across working days',
    weight: 30,
    kpis: [
      { name: 'Attendance rate', metricKey: 'attendance_present_pct', target: 95, direction: 'higher', unit: '%' },
      { name: 'Punctuality rate', metricKey: 'punctuality_pct', target: 90, direction: 'higher', unit: '%' },
    ],
  },
  {
    name: 'Task delivery',
    description: 'On-time delivery and completed tasks',
    weight: 40,
    kpis: [
      { name: 'Tasks on time', metricKey: 'tasks_on_time_pct', target: 85, direction: 'higher', unit: '%' },
      { name: 'Tasks completed', metricKey: 'tasks_completed', target: 10, direction: 'higher', unit: 'tasks' },
    ],
  },
  {
    name: 'ERP engagement',
    description: 'Working-style engagement in the ERP',
    weight: 30,
    kpis: [
      { name: 'Active days', metricKey: 'usage_active_days', target: 18, direction: 'higher', unit: 'days' },
      { name: 'Avg active minutes/day', metricKey: 'usage_avg_active_minutes', target: 240, direction: 'higher', unit: 'min' },
    ],
  },
];

const GENERAL_TEMPLATE: TemplateKraDef[] = [
  {
    name: 'Attendance & discipline',
    description: 'Presence and punctuality across working days',
    weight: 30,
    kpis: [
      { name: 'Attendance rate', metricKey: 'attendance_present_pct', target: 95, direction: 'higher', unit: '%' },
      { name: 'Punctuality rate', metricKey: 'punctuality_pct', target: 90, direction: 'higher', unit: '%' },
    ],
  },
  {
    name: 'Task delivery',
    description: 'On-time delivery and completed tasks',
    weight: 40,
    kpis: [
      { name: 'Tasks on time', metricKey: 'tasks_on_time_pct', target: 85, direction: 'higher', unit: '%' },
      { name: 'Tasks completed', metricKey: 'tasks_completed', target: 10, direction: 'higher', unit: 'tasks' },
    ],
  },
  {
    name: 'ERP engagement',
    description: 'Working-style engagement in the ERP',
    weight: 20,
    kpis: [
      { name: 'Active days', metricKey: 'usage_active_days', target: 18, direction: 'higher', unit: 'days' },
      { name: 'Avg active minutes/day', metricKey: 'usage_avg_active_minutes', target: 240, direction: 'higher', unit: 'min' },
    ],
  },
  {
    name: 'Document review turnaround',
    description: 'Share of document and finance reviews cleared within 24 working hours',
    weight: 10,
    kpis: [
      { name: 'Document review within 24h', metricKey: 'doc_review_within_24h_pct', target: 80, direction: 'higher', unit: '%' },
    ],
  },
];

const SALES_TEMPLATE: TemplateKraDef[] = [
  {
    name: 'Admissions & targets',
    description: 'Enrollments and stored target attainment',
    weight: 40,
    kpis: [
      { name: 'Enrollments created', metricKey: 'enrollments_created', target: 10, direction: 'higher', unit: 'enrollments' },
      { name: 'Target attainment', metricKey: 'target_attainment_pct', target: 100, direction: 'higher', unit: '%' },
    ],
  },
  {
    name: 'Lead generation',
    description: 'New leads and lead conversion rate',
    weight: 25,
    kpis: [
      { name: 'Leads created', metricKey: 'leads_created', target: 30, direction: 'higher', unit: 'leads' },
      { name: 'Lead conversion rate', metricKey: 'lead_conversion_pct', target: 20, direction: 'higher', unit: '%' },
    ],
  },
  {
    name: 'Attendance & discipline',
    description: 'Presence and punctuality across working days',
    weight: 15,
    kpis: [
      { name: 'Attendance rate', metricKey: 'attendance_present_pct', target: 95, direction: 'higher', unit: '%' },
      { name: 'Punctuality rate', metricKey: 'punctuality_pct', target: 90, direction: 'higher', unit: '%' },
    ],
  },
  {
    name: 'Activity & follow-up',
    description: 'Active days and lead follow-up updates',
    weight: 20,
    kpis: [
      { name: 'Active days', metricKey: 'usage_active_days', target: 18, direction: 'higher', unit: 'days' },
      { name: 'Lead updates', metricKey: 'lead_updates', target: 60, direction: 'higher', unit: 'updates' },
    ],
  },
];

export const VALID_GROUPS: PerformanceGroupKey[] = ['general', 'sales', 'hr', 'finance', 'operations'];

export const DEFAULT_TEMPLATES: Record<PerformanceGroupKey, TemplateKraDef[]> = {
  general: GENERAL_TEMPLATE,
  sales: SALES_TEMPLATE,
  hr: HR_TEMPLATE,
  finance: GENERAL_TEMPLATE,
  operations: GENERAL_TEMPLATE,
};

const SALES_ROLES = new Set([
  'sales',
  'sales_admin',
  'sales_sub_admin',
  'bde',
  'bda',
  'team_leader',
  'counselor',
]);
const HR_ROLES = new Set(['hr_admin', 'hr_sub_admin']);
const FINANCE_ROLES = new Set(['finance_admin', 'finance_sub_admin', 'finance']);
const OPS_ROLES = new Set(['ops_admin', 'ops_sub_admin']);

export function groupFor(user: { role?: string | null } | null | undefined): PerformanceGroupKey {
  const role = String(user?.role || '').trim().toLowerCase();
  if (SALES_ROLES.has(role)) return 'sales';
  if (HR_ROLES.has(role)) return 'hr';
  if (FINANCE_ROLES.has(role)) return 'finance';
  if (OPS_ROLES.has(role)) return 'operations';
  return 'general';
}

export function kpiAttainment(
  actual: number | null | undefined,
  target: number,
  direction: MetricDirection = 'higher'
): number | null {
  if (actual === null || actual === undefined || Number.isNaN(Number(actual))) {
    return null;
  }
  const a = Number(actual);
  const t = Number(target);
  if (direction === 'lower') {
    if (a <= 0 || a <= t) return 100;
    if (t <= 0) return 0;
    return Math.round((t / a) * 1000) / 10;
  }
  if (t <= 0) return 0;
  const pct = Math.min(a / t, 1) * 100;
  return Math.round(pct * 10) / 10;
}

export function kraScore(attainments: Array<number | null | undefined>): number | null {
  const valid = attainments.filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
  if (valid.length === 0) return null;
  const avg = valid.reduce((sum, v) => sum + v, 0) / valid.length;
  return Math.round(avg * 10) / 10;
}

export function overallScore(kras: Array<{ weight: number; score: number | null }>): number | null {
  let weightedSum = 0;
  let scoredWeight = 0;
  let totalWeight = 0;
  for (const k of kras) {
    if (k.weight > 0) {
      totalWeight += k.weight;
      if (typeof k.score === 'number' && !Number.isNaN(k.score)) {
        weightedSum += k.weight * k.score;
        scoredWeight += k.weight;
      }
    }
  }
  if (totalWeight <= 0 || scoredWeight <= 0) return null;
  if (scoredWeight < totalWeight * 0.5) return null;
  return Math.round((weightedSum / scoredWeight) * 10) / 10;
}

export function bandFor(score: number | null | undefined): string {
  if (score === null || score === undefined || Number.isNaN(score)) return 'Not enough data';
  if (score >= 90) return 'Outstanding';
  if (score >= 75) return 'Exceeds';
  if (score >= 60) return 'Meets';
  if (score >= 40) return 'Needs improvement';
  return 'Unsatisfactory';
}

export function kpiStatusFor(attainment: number | null | undefined): 'green' | 'amber' | 'red' | 'grey' {
  if (attainment === null || attainment === undefined || Number.isNaN(attainment)) return 'grey';
  if (attainment >= 100) return 'green';
  if (attainment >= 60) return 'amber';
  return 'red';
}

export const PRORATABLE_UNITS = new Set([
  'tasks',
  'leads',
  'updates',
  'days',
  'active days',
  'enrollments',
  'centres',
  'centers',
]);

export function computeProrationFactor(
  elapsedWorkingDays: number,
  totalWorkingDays: number
): number {
  if (!Number.isFinite(totalWorkingDays) || totalWorkingDays <= 0) return 1;
  if (!Number.isFinite(elapsedWorkingDays) || elapsedWorkingDays <= 0) return 0;
  const raw = Math.max(0, Math.min(1, elapsedWorkingDays / totalWorkingDays));
  return Math.round(raw * 10000) / 10000;
}

export function isProratableUnit(unit: string | null | undefined): boolean {
  const norm = String(unit || '').trim().toLowerCase();
  return PRORATABLE_UNITS.has(norm);
}

export function effectiveTarget(
  target: number,
  unit: string | null | undefined,
  factor: number = 1
): { target: number; prorated: boolean } {
  const clamped = Number.isFinite(factor) ? Math.max(0, Math.min(1, factor)) : 1;
  if (clamped >= 1 || !isProratableUnit(unit) || !Number.isFinite(target) || target <= 0) {
    return { target, prorated: false };
  }
  const scaled = clamped === 0 ? 0 : Math.max(0.1, Math.round(target * clamped * 10) / 10);
  return { target: scaled, prorated: true };
}

export interface ScoredKpiResult {
  name: string;
  metricKey: string;
  target: number;
  fullMonthTarget?: number;
  targetProrated?: boolean;
  actual: number | null;
  unit: string;
  direction: MetricDirection;
  attainment: number | null;
  status: 'green' | 'amber' | 'red' | 'grey';
  asOf?: string | null;
}

export interface ScoredKraResult {
  name: string;
  description?: string;
  weight: number;
  score: number | null;
  kpis: ScoredKpiResult[];
}

export interface EvaluateTemplateOptions {
  prorationFactor?: number;
}

export function evaluateTemplate(
  template: TemplateKraDef[],
  metricsByKey: Record<string, number | null | undefined>,
  asOfByKey: Record<string, string | null | undefined> = {},
  options: EvaluateTemplateOptions = {}
): { overallScore: number | null; band: string; kras: ScoredKraResult[]; prorationFactor: number } {
  const rawFactor = options?.prorationFactor;
  const prorationFactor =
    typeof rawFactor === 'number' && Number.isFinite(rawFactor)
      ? Math.max(0, Math.min(1, rawFactor))
      : 1;

  const kras: ScoredKraResult[] = template.map((kra) => {
    const kpis: ScoredKpiResult[] = kra.kpis.map((kpi) => {
      const actual =
        metricsByKey[kpi.metricKey] === undefined ? null : metricsByKey[kpi.metricKey] ?? null;
      const { target: effTarget, prorated } = effectiveTarget(kpi.target, kpi.unit, prorationFactor);
      const attainment = kpiAttainment(actual, effTarget, kpi.direction);
      const result: ScoredKpiResult = {
        name: kpi.name,
        metricKey: kpi.metricKey,
        target: effTarget,
        actual: actual !== null ? Math.round(actual * 100) / 100 : null,
        unit: kpi.unit,
        direction: kpi.direction,
        attainment,
        status: kpiStatusFor(attainment),
      };
      if (prorated) {
        result.targetProrated = true;
        result.fullMonthTarget = kpi.target;
      }
      if (asOfByKey[kpi.metricKey]) {
        result.asOf = asOfByKey[kpi.metricKey];
      }
      return result;
    });
    const score = kraScore(kpis.map((k) => k.attainment));
    return {
      name: kra.name,
      description: kra.description,
      weight: kra.weight,
      score,
      kpis,
    };
  });

  const overall = overallScore(kras);
  return {
    overallScore: overall,
    band: bandFor(overall),
    kras,
    prorationFactor,
  };
}
