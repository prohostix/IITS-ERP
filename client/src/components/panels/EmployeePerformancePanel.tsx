import { useState, useEffect, useCallback } from 'react';
import {
  Search,
  Settings,
  Save,
  Clock,
  BarChart3,
  CheckCircle2,
  Plus,
  Trash2,
  Loader2,
  X,
  Info,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { PaginationBar, type PaginationState } from '@/components/ui/PaginationBar';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import api from '@/lib/api';

interface KraSummary {
  name: string;
  weight: number;
  score: number | null;
}

interface ReportRow {
  id: string;
  name: string;
  role: string;
  departmentName: string | null;
  group: string;
  overallScore: number | null;
  band: string;
  medianReviewHours?: number | null;
  kras: KraSummary[];
}

interface KpiDetail {
  name: string;
  metricKey: string;
  target: number;
  actual: number | null;
  unit: string;
  direction: 'higher' | 'lower';
  attainment: number | null;
  status: 'green' | 'amber' | 'red' | 'grey';
  asOf?: string | null;
}

interface KraDetail {
  name: string;
  description?: string;
  weight: number;
  score: number | null;
  kpis: KpiDetail[];
}

interface WorkingStyle {
  activeDays: number;
  avgActiveMinutesPerDay: number | null;
  typicalFirstActivityTime: string | null;
  typicalLastActivityTime: string | null;
  peakHours: Array<{ hour: number; minutes: number }>;
  topPages: Array<{ page: string; minutes: number }>;
  topActions: Array<{ entityType: string; count: number }>;
  weeklyTrend: Array<{ week: string; minutes: number }>;
}

interface SnapshotRow {
  id: string;
  period: string;
  overallScore: number;
  band: string;
  updatedAt: string;
}

interface EmployeeDetailData {
  month: string;
  medianReviewHours?: number | null;
  employee: {
    id: string;
    name: string;
    role: string;
    departmentName: string | null;
    group: string;
  };
  isDefaultTemplate: boolean;
  overallScore: number | null;
  band: string;
  kras: KraDetail[];
  workingStyle: WorkingStyle;
  snapshots: SnapshotRow[];
}

interface CatalogMetric {
  key: string;
  label: string;
  unit: string;
  direction: 'higher' | 'lower';
  description: string;
}

interface EditableKpi {
  name: string;
  metricKey: string;
  target: number;
  direction: 'higher' | 'lower';
  unit: string;
}

interface EditableKra {
  name: string;
  description?: string;
  weight: number;
  kpis: EditableKpi[];
}

function getCurrentMonthString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function bandBadgeClass(band: string): string {
  switch (band) {
    case 'Outstanding':
      return 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30';
    case 'Exceeds':
      return 'bg-blue-500/15 text-blue-700 border-blue-500/30';
    case 'Meets':
      return 'bg-amber-500/15 text-amber-700 border-amber-500/30';
    case 'Needs improvement':
      return 'bg-orange-500/15 text-orange-700 border-orange-500/30';
    case 'Unsatisfactory':
      return 'bg-rose-500/15 text-rose-700 border-rose-500/30';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

function scoreBarClass(score: number | null): string {
  if (score === null) return 'bg-muted';
  if (score >= 90) return 'bg-emerald-500';
  if (score >= 75) return 'bg-blue-500';
  if (score >= 60) return 'bg-amber-500';
  if (score >= 40) return 'bg-orange-500';
  return 'bg-rose-500';
}

function kpiStatusClass(status: string): string {
  switch (status) {
    case 'green':
      return 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30';
    case 'amber':
      return 'bg-amber-500/15 text-amber-700 border-amber-500/30';
    case 'red':
      return 'bg-rose-500/15 text-rose-700 border-rose-500/30';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

export function EmployeePerformancePanel() {
  const [month, setMonth] = useState<string>(getCurrentMonthString);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);

  const [rows, setRows] = useState<ReportRow[]>([]);
  const [pagination, setPagination] = useState<PaginationState>({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [orgAvg, setOrgAvg] = useState<{ overallScore: number | null; scoredCount: number; totalEmployees: number }>({
    overallScore: null,
    scoredCount: 0,
    totalEmployees: 0,
  });
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [savingBulk, setSavingBulk] = useState(false);

  // Employee detail drawer/modal state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<EmployeeDetailData | null>(null);
  const [savingSnapshot, setSavingSnapshot] = useState(false);

  // KRA/KPI setup modal state
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupGroup, setSetupGroup] = useState<string>('general');
  const [setupLoading, setSetupLoading] = useState(false);
  const [setupSaving, setSetupSaving] = useState(false);
  const [setupIsDefault, setSetupIsDefault] = useState(true);
  const [setupKras, setSetupKras] = useState<EditableKra[]>([]);
  const [catalog, setCatalog] = useState<CatalogMetric[]>([]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    api
      .get('/departments')
      .then((res) => setDepartments(res.data?.data || res.data || []))
      .catch(() => setDepartments([]));
  }, []);

  const fetchReport = useCallback(
    async (targetPage: number = 1) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          month,
          page: String(targetPage),
          limit: '25',
        });
        if (debouncedSearch) params.set('search', debouncedSearch);
        if (deptFilter && deptFilter !== 'all') params.set('departmentId', deptFilter);
        const res = await api.get(`/performance/report?${params.toString()}`);
        setRows(res.data?.data || []);
        if (res.data?.pagination) setPagination(res.data.pagination);
        if (res.data?.orgAverages) setOrgAvg(res.data.orgAverages);
      } catch (err: any) {
        toast.error(err?.response?.data?.message || 'Failed to load performance report');
      } finally {
        setLoading(false);
        setInitialLoading(false);
      }
    },
    [month, debouncedSearch, deptFilter]
  );

  useEffect(() => {
    fetchReport(1);
  }, [fetchReport]);

  const openDetail = async (userId: string) => {
    setSelectedUserId(userId);
    setDetailLoading(true);
    setDetailData(null);
    try {
      const res = await api.get(`/performance/employee/${userId}?month=${encodeURIComponent(month)}`);
      setDetailData(res.data?.data || null);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load employee details');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSaveSnapshot = async () => {
    if (!selectedUserId) return;
    setSavingSnapshot(true);
    try {
      await api.post('/performance/snapshots', { userId: selectedUserId, month });
      toast.success(`Saved ${month} performance review snapshot`);
      await openDetail(selectedUserId);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to save snapshot');
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleSaveBulkSnapshots = async () => {
    setSavingBulk(true);
    try {
      const res = await api.post('/performance/snapshots/bulk', { month });
      const count = res.data?.data?.savedCount ?? 0;
      toast.success(`Saved ${count} employee review snapshots for ${month}`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to save snapshots');
    } finally {
      setSavingBulk(false);
    }
  };

  const loadTemplateForGroup = useCallback(async (group: string) => {
    setSetupLoading(true);
    try {
      const res = await api.get(`/performance/templates?group=${encodeURIComponent(group)}`);
      const d = res.data?.data;
      setSetupIsDefault(Boolean(d?.isDefault));
      setSetupKras(
        (d?.kras || []).map((k: any) => ({
          name: k.name || '',
          description: k.description || '',
          weight: Number(k.weight || 0),
          kpis: (k.kpis || []).map((kpi: any) => ({
            name: kpi.name || '',
            metricKey: kpi.metricKey || '',
            target: Number(kpi.target || 0),
            direction: kpi.direction === 'lower' ? 'lower' : 'higher',
            unit: kpi.unit || '',
          })),
        }))
      );
      if (Array.isArray(d?.catalog)) setCatalog(d.catalog);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load template');
    } finally {
      setSetupLoading(false);
    }
  }, []);

  useEffect(() => {
    if (setupOpen) {
      loadTemplateForGroup(setupGroup);
    }
  }, [setupOpen, setupGroup, loadTemplateForGroup]);

  const totalWeight = setupKras.reduce((sum, k) => sum + (Number(k.weight) || 0), 0);

  const handleSaveTemplate = async () => {
    if (totalWeight !== 100) {
      toast.error('KRA weights must total 100');
      return;
    }
    setSetupSaving(true);
    try {
      await api.put(`/performance/templates/${encodeURIComponent(setupGroup)}`, {
        kras: setupKras.map((k) => ({
          name: k.name.trim(),
          description: k.description?.trim() || undefined,
          weight: Number(k.weight),
          kpis: k.kpis.map((kpi) => ({
            name: kpi.name.trim(),
            metricKey: kpi.metricKey,
            target: Number(kpi.target),
            direction: kpi.direction,
            unit: kpi.unit,
          })),
        })),
      });
      toast.success(`Saved KRA/KPI template for ${setupGroup}`);
      setSetupOpen(false);
      fetchReport(pagination.page);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to save template');
    } finally {
      setSetupSaving(false);
    }
  };

  if (initialLoading) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-muted-foreground">
          Loading employee performance report...
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Employee Performance</h2>
          <p className="text-sm text-muted-foreground">
            Monthly KRA/KPI scores, working-style insights, and saved review snapshots
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSetupOpen(true)}>
            <Settings className="w-4 h-4 mr-1.5" />
            KRA/KPI Setup
          </Button>
          <Button size="sm" onClick={handleSaveBulkSnapshots} disabled={savingBulk}>
            {savingBulk ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5" />}
            Save all for this month
          </Button>
        </div>
      </div>

      {/* Mandatory Interpretive Note */}
      <div className="flex items-start gap-2.5 p-3 rounded-lg border bg-muted/40 text-xs text-muted-foreground">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-primary" />
        <p>
          Time in app and activity counts show working style, not productivity. Read them together with output.
          Lead follow-up is measured by lead updates; call logs are not tracked.
        </p>
      </div>

      {/* Filters & Org Summary */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <CardTitle className="text-base flex items-center gap-2">
              <span>Performance Report ({pagination.total} employees)</span>
              {orgAvg.overallScore !== null && (
                <Badge variant="outline" className="text-xs font-semibold">
                  Page Avg: {orgAvg.overallScore}%
                </Badge>
              )}
              {!initialLoading && loading && (
                <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Refreshing...
                </span>
              )}
            </CardTitle>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value || getCurrentMonthString())}
                className="w-40 h-9 text-xs"
              />
              <Select value={deptFilter} onValueChange={setDeptFilter}>
                <SelectTrigger className="w-44 h-9 text-xs">
                  <SelectValue placeholder="All Departments" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative w-56">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search by name or ID..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 h-9 text-xs"
                />
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {loading && rows.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">Refreshing...</div>
          ) : rows.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {searchQuery ? 'No employees match your search.' : 'No active employees found.'}
            </div>
          ) : (
            <div className={cn('overflow-x-auto transition-opacity', loading && 'opacity-60')}>
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2.5 px-3 font-semibold">Employee</th>
                    <th className="py-2.5 px-3 font-semibold">Role</th>
                    <th className="py-2.5 px-3 font-semibold">Department</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[180px]">Overall Score</th>
                    <th className="py-2.5 px-3 font-semibold">KRA Breakdown</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => openDetail(row.id)}
                      className="border-b hover:bg-muted/40 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3 font-medium">{row.name}</td>
                      <td className="py-2.5 px-3 text-xs capitalize text-muted-foreground">
                        {row.role.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-muted-foreground">
                        {row.departmentName || '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <div className="w-20 h-2 bg-muted rounded-full overflow-hidden">
                            <div
                              className={cn('h-full rounded-full', scoreBarClass(row.overallScore))}
                              style={{ width: `${Math.min(100, row.overallScore ?? 0)}%` }}
                            />
                          </div>
                          <span className="text-xs font-semibold w-10">
                            {row.overallScore !== null ? `${row.overallScore}%` : '—'}
                          </span>
                          <Badge variant="outline" className={cn('text-[10px]', bandBadgeClass(row.band))}>
                            {row.band}
                          </Badge>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1.5">
                          {row.kras.map((kra) => (
                            <span
                              key={kra.name}
                              className="text-[11px] px-2 py-0.5 rounded border bg-background text-muted-foreground"
                            >
                              {kra.name}: <strong className="text-foreground">{kra.score !== null ? `${kra.score}%` : '—'}</strong>
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <PaginationBar
            pagination={pagination}
            onPageChange={(nextPage) => fetchReport(nextPage)}
            className="mt-3 border-t pt-3"
          />
        </CardContent>
      </Card>

      {/* Employee Detail Modal */}
      <Dialog open={Boolean(selectedUserId)} onOpenChange={(open) => !open && setSelectedUserId(null)}>
        <DialogContent className="w-[95vw] max-w-5xl sm:max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="space-y-2 pr-8">
            <div className="min-w-0">
              <DialogTitle className="text-lg font-semibold break-words">
                {detailData?.employee.name || 'Employee Performance'}
              </DialogTitle>
              <DialogDescription className="mt-1 break-words">
                {detailData
                  ? `${detailData.employee.role.replace(/_/g, ' ')} · ${detailData.employee.departmentName || 'No Department'} · Group: ${detailData.employee.group} · Month: ${detailData.month}`
                  : `Month: ${month}`}
              </DialogDescription>
            </div>
            {detailData && (
              <div className="pt-1 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={handleSaveSnapshot} disabled={savingSnapshot}>
                  {savingSnapshot ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 mr-1.5" />
                  )}
                  Save this month&apos;s review
                </Button>
              </div>
            )}
          </DialogHeader>

          {detailLoading || !detailData ? (
            <div className="py-12 text-center text-sm text-muted-foreground">Loading performance details...</div>
          ) : (
            <div className="space-y-5 min-w-0">
              {/* Overall banner */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg border bg-muted/30">
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                  <span className="text-2xl font-bold">
                    {detailData.overallScore !== null ? `${detailData.overallScore}%` : '—'}
                  </span>
                  <Badge variant="outline" className={bandBadgeClass(detailData.band)}>
                    {detailData.band}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {detailData.medianReviewHours !== null && detailData.medianReviewHours !== undefined && (
                    <Badge variant="outline" className="text-xs font-medium">
                      Median review turnaround: {detailData.medianReviewHours} working hrs
                    </Badge>
                  )}
                  {detailData.isDefaultTemplate && (
                    <span className="text-xs text-muted-foreground">
                      Using default {detailData.employee.group} template
                    </span>
                  )}
                </div>
              </div>

              {/* KRA Cards — single full-width column */}
              <div className="space-y-3 min-w-0">
                <h4 className="text-sm font-semibold">KRA &amp; KPI Breakdown</h4>
                <div className="grid grid-cols-1 gap-3">
                  {detailData.kras.map((kra) => (
                    <div key={kra.name} className="border rounded-lg p-4 space-y-3 bg-background min-w-0 overflow-hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-sm break-words">{kra.name}</p>
                          <p className="text-[11px] text-muted-foreground">Weight: {kra.weight}%</p>
                        </div>
                        <Badge variant="outline" className="text-xs font-bold shrink-0">
                          {kra.score !== null ? `${kra.score}%` : 'No data yet'}
                        </Badge>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full table-fixed text-xs">
                          <colgroup>
                            <col className="w-[46%]" />
                            <col className="w-[18%]" />
                            <col className="w-[18%]" />
                            <col className="w-[18%]" />
                          </colgroup>
                          <thead>
                            <tr className="border-b text-muted-foreground text-left">
                              <th className="py-1.5 pr-3 font-medium">KPI</th>
                              <th className="py-1.5 px-2 font-medium text-right">Target</th>
                              <th className="py-1.5 px-2 font-medium text-right">Actual</th>
                              <th className="py-1.5 pl-2 font-medium text-right">Attainment</th>
                            </tr>
                          </thead>
                          <tbody>
                            {kra.kpis.map((kpi) => (
                              <tr key={kpi.metricKey + kpi.name} className="border-b last:border-b-0">
                                <td className="py-2 pr-3 min-w-0 break-words align-top">
                                  <div className="font-medium text-foreground break-words">{kpi.name}</div>
                                  {kpi.asOf && (
                                    <div className="text-[10px] text-muted-foreground">
                                      as of {new Date(kpi.asOf).toLocaleDateString()}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-2 text-right text-muted-foreground break-words align-top">
                                  {kpi.target} {kpi.unit}
                                </td>
                                <td className="py-2 px-2 text-right break-words align-top">
                                  {kpi.actual !== null ? (
                                    <span>
                                      {kpi.actual} {kpi.unit}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">no data yet</span>
                                  )}
                                </td>
                                <td className="py-2 pl-2 text-right align-top">
                                  <Badge
                                    variant="outline"
                                    className={cn('text-[10px] max-w-full whitespace-nowrap', kpiStatusClass(kpi.status))}
                                  >
                                    {kpi.attainment !== null ? `${kpi.attainment}%` : 'no data yet'}
                                  </Badge>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Working Style Card */}
              <div className="border rounded-lg p-4 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-sm font-semibold flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-primary" />
                    Working Style (ERP Usage &amp; Activity)
                  </h4>
                  <span className="text-[11px] text-muted-foreground">
                    Working style context — read alongside KRA output
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-2.5 rounded border bg-muted/20">
                    <p className="text-muted-foreground">Active Days</p>
                    <p className="text-base font-bold mt-0.5">{detailData.workingStyle.activeDays}</p>
                  </div>
                  <div className="p-2.5 rounded border bg-muted/20">
                    <p className="text-muted-foreground">Avg Active Min / Day</p>
                    <p className="text-base font-bold mt-0.5">
                      {detailData.workingStyle.avgActiveMinutesPerDay !== null
                        ? `${detailData.workingStyle.avgActiveMinutesPerDay} min`
                        : 'No data yet'}
                    </p>
                  </div>
                  <div className="p-2.5 rounded border bg-muted/20">
                    <p className="text-muted-foreground">Typical Start (IST)</p>
                    <p className="text-base font-bold mt-0.5">
                      {detailData.workingStyle.typicalFirstActivityTime || '—'}
                    </p>
                  </div>
                  <div className="p-2.5 rounded border bg-muted/20">
                    <p className="text-muted-foreground">Typical End (IST)</p>
                    <p className="text-base font-bold mt-0.5">
                      {detailData.workingStyle.typicalLastActivityTime || '—'}
                    </p>
                  </div>
                </div>

                {/* Peak Hours */}
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1.5 flex items-center gap-1">
                    <BarChart3 className="w-3.5 h-3.5" /> Peak Hours (IST)
                  </p>
                  {(() => {
                    const maxMin = Math.max(1, ...detailData.workingStyle.peakHours.map((h) => h.minutes));
                    return (
                      <div className="grid grid-cols-12 sm:grid-cols-24 gap-1 items-end h-16 border rounded p-2 bg-muted/10">
                        {detailData.workingStyle.peakHours.map((h) => (
                          <div key={h.hour} className="flex flex-col items-center justify-end h-full" title={`${h.hour}:00 — ${h.minutes} min`}>
                            <div
                              className="w-full bg-primary/70 rounded-t"
                              style={{ height: `${Math.max(h.minutes > 0 ? 8 : 2, (h.minutes / maxMin) * 100)}%` }}
                            />
                            <span className="text-[9px] text-muted-foreground mt-0.5">
                              {h.hour % 3 === 0 ? h.hour : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {/* Top Pages */}
                  <div className="border rounded p-3 space-y-1.5">
                    <p className="font-semibold">Top Pages</p>
                    {detailData.workingStyle.topPages.length === 0 ? (
                      <p className="text-muted-foreground">No usage data yet</p>
                    ) : (
                      detailData.workingStyle.topPages.map((p) => (
                        <div key={p.page} className="flex justify-between">
                          <span className="truncate pr-2">{p.page}</span>
                          <span className="font-medium shrink-0">{p.minutes} min</span>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Action Mix */}
                  <div className="border rounded p-3 space-y-1.5">
                    <p className="font-semibold">Action Mix</p>
                    {detailData.workingStyle.topActions.length === 0 ? (
                      <p className="text-muted-foreground">No actions logged yet</p>
                    ) : (
                      detailData.workingStyle.topActions.map((a) => (
                        <div key={a.entityType} className="flex justify-between">
                          <span className="truncate pr-2">{a.entityType}</span>
                          <span className="font-medium shrink-0">{a.count}</span>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Weekly Trend */}
                  <div className="border rounded p-3 space-y-1.5">
                    <p className="font-semibold">Weekly Active Trend</p>
                    {detailData.workingStyle.weeklyTrend.map((w) => (
                      <div key={w.week} className="flex justify-between">
                        <span className="text-muted-foreground">{w.week}</span>
                        <span className="font-medium">{w.minutes} min</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Last 6 Saved Snapshots */}
              <div className="border rounded-lg p-3.5 space-y-2">
                <h4 className="text-sm font-semibold">Saved Review History (Last 6 Months)</h4>
                {detailData.snapshots.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No saved review snapshots yet.</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                    {detailData.snapshots.map((s) => (
                      <div key={s.id} className="border rounded p-2 text-xs text-center bg-muted/20">
                        <p className="font-semibold">{s.period}</p>
                        <p className="text-sm font-bold mt-0.5">{s.overallScore}%</p>
                        <Badge variant="outline" className={cn('text-[10px] mt-1', bandBadgeClass(s.band))}>
                          {s.band}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* KRA/KPI Setup Dialog */}
      <Dialog open={setupOpen} onOpenChange={setSetupOpen}>
        <DialogContent className="w-[95vw] max-w-5xl sm:max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="pr-8">
            <DialogTitle>KRA / KPI Setup</DialogTitle>
            <DialogDescription>
              Configure performance KRAs and KPI targets per role group. Default targets are starting points to be set by the organisation.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs">Role Group:</Label>
                <Select value={setupGroup} onValueChange={setSetupGroup}>
                  <SelectTrigger className="w-40 h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="general">General</SelectItem>
                    <SelectItem value="sales">Sales</SelectItem>
                    <SelectItem value="hr">HR</SelectItem>
                    <SelectItem value="finance">Finance</SelectItem>
                    <SelectItem value="operations">Operations</SelectItem>
                  </SelectContent>
                </Select>
                {setupIsDefault && (
                  <Badge variant="outline" className="text-[10px]">Default template</Badge>
                )}
              </div>
              <div className={cn('text-xs font-semibold', totalWeight === 100 ? 'text-emerald-600' : 'text-rose-600')}>
                Weights total: {totalWeight} / 100
              </div>
            </div>

            {setupLoading ? (
              <div className="py-8 text-center text-sm text-muted-foreground">Loading template...</div>
            ) : (
              <div className="space-y-3 min-w-0">
                {setupKras.map((kra, kraIdx) => (
                  <div key={kraIdx} className="border rounded-lg p-3.5 space-y-3 bg-muted/10 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Input
                        value={kra.name}
                        onChange={(e) => {
                          const next = [...setupKras];
                          next[kraIdx] = { ...next[kraIdx], name: e.target.value };
                          setSetupKras(next);
                        }}
                        placeholder="KRA Name"
                        className="h-8 text-xs flex-1 min-w-0"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Label className="text-[11px] whitespace-nowrap">Weight %</Label>
                        <Input
                          type="number"
                          min={1}
                          max={100}
                          value={kra.weight}
                          onChange={(e) => {
                            const next = [...setupKras];
                            next[kraIdx] = { ...next[kraIdx], weight: Number(e.target.value) || 0 };
                            setSetupKras(next);
                          }}
                          className="h-8 w-20 text-xs"
                        />
                      </div>
                      {setupKras.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 w-8 p-0 text-rose-600 shrink-0"
                          onClick={() => setSetupKras(setupKras.filter((_, i) => i !== kraIdx))}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>

                    <div className="overflow-x-auto pl-2 border-l">
                      <div className="min-w-[680px] space-y-2">
                        <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.6fr)_90px_130px_40px] gap-2 items-center text-[11px] font-medium text-muted-foreground px-0.5">
                          <span>Metric</span>
                          <span>KPI name</span>
                          <span>Target</span>
                          <span>Direction</span>
                          <span />
                        </div>
                        {kra.kpis.map((kpi, kpiIdx) => (
                          <div
                            key={kpiIdx}
                            className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.6fr)_90px_130px_40px] gap-2 items-center"
                          >
                            <div className="min-w-0">
                              <Select
                                value={kpi.metricKey}
                                onValueChange={(val) => {
                                  const cat = catalog.find((c) => c.key === val);
                                  const next = [...setupKras];
                                  const kpis = [...next[kraIdx].kpis];
                                  kpis[kpiIdx] = {
                                    ...kpis[kpiIdx],
                                    metricKey: val,
                                    name: cat?.label || kpis[kpiIdx].name,
                                    unit: cat?.unit || '',
                                    direction: cat?.direction || 'higher',
                                  };
                                  next[kraIdx] = { ...next[kraIdx], kpis };
                                  setSetupKras(next);
                                }}
                              >
                                <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                                  <SelectValue placeholder="Select metric" />
                                </SelectTrigger>
                                <SelectContent>
                                  {catalog.map((c) => (
                                    <SelectItem key={c.key} value={c.key}>
                                      {c.label} ({c.unit})
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="min-w-0">
                              <Input
                                value={kpi.name}
                                onChange={(e) => {
                                  const next = [...setupKras];
                                  const kpis = [...next[kraIdx].kpis];
                                  kpis[kpiIdx] = { ...kpis[kpiIdx], name: e.target.value };
                                  next[kraIdx] = { ...next[kraIdx], kpis };
                                  setSetupKras(next);
                                }}
                                placeholder="KPI Label"
                                className="h-8 w-full min-w-0 text-xs"
                              />
                            </div>
                            <div className="min-w-0">
                              <Input
                                type="number"
                                min={0.1}
                                step="any"
                                value={kpi.target}
                                onChange={(e) => {
                                  const next = [...setupKras];
                                  const kpis = [...next[kraIdx].kpis];
                                  kpis[kpiIdx] = { ...kpis[kpiIdx], target: Number(e.target.value) || 0 };
                                  next[kraIdx] = { ...next[kraIdx], kpis };
                                  setSetupKras(next);
                                }}
                                placeholder="Target"
                                className="h-8 w-full min-w-0 text-xs"
                              />
                            </div>
                            <div className="min-w-0">
                              <Select
                                value={kpi.direction}
                                onValueChange={(val: 'higher' | 'lower') => {
                                  const next = [...setupKras];
                                  const kpis = [...next[kraIdx].kpis];
                                  kpis[kpiIdx] = { ...kpis[kpiIdx], direction: val };
                                  next[kraIdx] = { ...next[kraIdx], kpis };
                                  setSetupKras(next);
                                }}
                              >
                                <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="higher">Higher better</SelectItem>
                                  <SelectItem value="lower">Lower better</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="flex justify-center min-w-0">
                              {kra.kpis.length > 1 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 w-8 p-0"
                                  onClick={() => {
                                    const next = [...setupKras];
                                    next[kraIdx] = {
                                      ...next[kraIdx],
                                      kpis: next[kraIdx].kpis.filter((_, i) => i !== kpiIdx),
                                    };
                                    setSetupKras(next);
                                  }}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {kra.kpis.length < 6 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => {
                            const defaultMetric = catalog[0];
                            const next = [...setupKras];
                            next[kraIdx] = {
                              ...next[kraIdx],
                              kpis: [
                                ...next[kraIdx].kpis,
                                {
                                  name: defaultMetric?.label || 'New KPI',
                                  metricKey: defaultMetric?.key || 'attendance_present_pct',
                                  target: 80,
                                  direction: defaultMetric?.direction || 'higher',
                                  unit: defaultMetric?.unit || '%',
                                },
                              ],
                            };
                            setSetupKras(next);
                          }}
                        >
                          <Plus className="w-3 h-3 mr-1" /> Add KPI
                        </Button>
                      )}
                    </div>
                  </div>
                ))}

                {setupKras.length < 8 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const defaultMetric = catalog[0];
                      setSetupKras([
                        ...setupKras,
                        {
                          name: 'New KRA',
                          weight: Math.max(0, 100 - totalWeight),
                          kpis: [
                            {
                              name: defaultMetric?.label || 'Attendance Rate',
                              metricKey: defaultMetric?.key || 'attendance_present_pct',
                              target: 90,
                              direction: defaultMetric?.direction || 'higher',
                              unit: defaultMetric?.unit || '%',
                            },
                          ],
                        },
                      ]);
                    }}
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add KRA
                  </Button>
                )}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setSetupOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveTemplate} disabled={setupSaving || totalWeight !== 100}>
              {setupSaving ? 'Saving...' : 'Save Template'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
