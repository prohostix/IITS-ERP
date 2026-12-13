import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw, Search, Tag, UserCheck, Users } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface HandlerUser {
  id: string;
  name: string;
  email: string;
  role: string;
  designation?: string | null;
  status?: string;
}

interface UniversityAssignmentRow {
  id: string;
  name: string;
  code: string;
  category: string;
  status: string;
  accountHandlerId?: string | null;
  accountHandlerTeamLabel?: string | null;
  accountHandlerEligible?: boolean | null;
  accountHandler?: HandlerUser | null;
}

const ELIGIBLE_HANDLER_ROLES = new Set(['finance_admin', 'finance_sub_admin']);

function isCurrentHandlerEligible(row: UniversityAssignmentRow): boolean {
  if (!row.accountHandlerId || !row.accountHandler) return true;
  if (typeof row.accountHandlerEligible === 'boolean') {
    return row.accountHandlerEligible;
  }
  return (
    row.accountHandler.status === 'active' &&
    ELIGIBLE_HANDLER_ROLES.has(row.accountHandler.role)
  );
}

const CATEGORY_LABELS: Record<string, string> = {
  team_lease: 'Team Lease',
  direct_iits: 'Direct IITS',
  premium: 'Premium',
};

const CATEGORY_STYLES: Record<string, string> = {
  team_lease: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
  direct_iits: 'bg-primary/10 text-primary border-primary/25',
  premium: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
};

function formatCategory(cat?: string | null): string {
  if (!cat) return 'Uncategorized';
  return CATEGORY_LABELS[cat] || cat.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function formatRole(role?: string | null): string {
  if (!role) return '';
  return role.replace(/_/g, ' ');
}

export function UniversityAccountsAssignmentPanel() {
  const { user } = useAuth();
  const [rows, setRows] = useState<UniversityAssignmentRow[]>([]);
  const [eligibleStaff, setEligibleStaff] = useState<HandlerUser[]>([]);
  const [serverCanEdit, setServerCanEdit] = useState<boolean>(user?.role === 'finance_admin');
  const [loading, setLoading] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [handlerFilter, setHandlerFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Assignment Dialog
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedUni, setSelectedUni] = useState<UniversityAssignmentRow | null>(null);
  const [assignmentType, setAssignmentType] = useState<'staff' | 'team_label'>('staff');
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [teamLabelInput, setTeamLabelInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [clearingId, setClearingId] = useState<string | null>(null);

  const canEdit = user?.role === 'finance_admin' && serverCanEdit;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [assignRes, staffRes] = await Promise.all([
        api.get('/finance/university-accounts-assignments'),
        api.get('/finance/university-accounts-assignments/staff'),
      ]);
      setRows(assignRes.data?.data || []);
      setServerCanEdit(Boolean(assignRes.data?.canEdit));
      setEligibleStaff(staffRes.data?.data || []);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not load university account assignments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Live counts computed directly from the loaded data
  const counts = useMemo(() => {
    let staffAssigned = 0;
    let teamLabelOnly = 0;
    let unassigned = 0;
    for (const r of rows) {
      if (r.accountHandlerId && r.accountHandler) {
        staffAssigned += 1;
      } else if (!r.accountHandlerId && r.accountHandlerTeamLabel?.trim()) {
        teamLabelOnly += 1;
      } else {
        unassigned += 1;
      }
    }
    return { total: rows.length, staffAssigned, teamLabelOnly, unassigned };
  }, [rows]);

  // Dynamic handler filter options from live data
  const handlerFilterOptions = useMemo(() => {
    const staffMap = new Map<string, string>();
    const labels = new Set<string>();
    for (const r of rows) {
      if (r.accountHandlerId && r.accountHandler?.name) {
        staffMap.set(r.accountHandlerId, r.accountHandler.name);
      } else if (!r.accountHandlerId && r.accountHandlerTeamLabel?.trim()) {
        labels.add(r.accountHandlerTeamLabel.trim());
      }
    }
    return {
      staff: Array.from(staffMap.entries()).sort((a, b) => a[1].localeCompare(b[1])),
      labels: Array.from(labels).sort((a, b) => a.localeCompare(b)),
    };
  }, [rows]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(['team_lease', 'direct_iits', 'premium']);
    for (const r of rows) {
      if (r.category) set.add(r.category);
    }
    return Array.from(set);
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (q) {
        const matchName = r.name.toLowerCase().includes(q);
        const matchCode = r.code.toLowerCase().includes(q);
        if (!matchName && !matchCode) return false;
      }
      if (categoryFilter !== 'all' && r.category !== categoryFilter) {
        return false;
      }
      const hasStaff = Boolean(r.accountHandlerId && r.accountHandler);
      const hasLabel = !r.accountHandlerId && Boolean(r.accountHandlerTeamLabel?.trim());
      if (handlerFilter === 'unassigned') return !hasStaff && !hasLabel;
      if (handlerFilter === 'staff_only') return hasStaff;
      if (handlerFilter === 'team_label_only') return hasLabel;
      if (handlerFilter.startsWith('staff:')) {
        return r.accountHandlerId === handlerFilter.slice(6);
      }
      if (handlerFilter.startsWith('label:')) {
        return !r.accountHandlerId && (r.accountHandlerTeamLabel?.trim() || '') === handlerFilter.slice(6);
      }
      return true;
    });
  }, [rows, search, handlerFilter, categoryFilter]);

  const openAssignDialog = (row: UniversityAssignmentRow) => {
    setSelectedUni(row);
    if (!row.accountHandlerId && row.accountHandlerTeamLabel?.trim()) {
      setAssignmentType('team_label');
      setSelectedStaffId('');
      setTeamLabelInput(row.accountHandlerTeamLabel.trim());
    } else {
      setAssignmentType('staff');
      setSelectedStaffId(
        row.accountHandlerId && isCurrentHandlerEligible(row) ? row.accountHandlerId : ''
      );
      setTeamLabelInput('');
    }
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!selectedUni) return;
    if (assignmentType === 'staff' && !selectedStaffId) {
      toast.error('Please select an eligible staff member.');
      return;
    }
    if (assignmentType === 'team_label' && !teamLabelInput.trim()) {
      toast.error('Please enter a team label.');
      return;
    }

    setSaving(true);
    try {
      const payload =
        assignmentType === 'staff'
          ? { mode: 'staff', handlerUserId: selectedStaffId }
          : { mode: 'team_label', teamLabel: teamLabelInput.trim() };

      const res = await api.put(
        `/finance/university-accounts-assignments/${selectedUni.id}`,
        payload
      );
      const updated: UniversityAssignmentRow | undefined = res.data?.data;
      if (updated) {
        setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      } else {
        await loadData();
      }
      toast.success(
        assignmentType === 'staff'
          ? `Assigned staff handler for ${selectedUni.name}.`
          : `Saved team label for ${selectedUni.name}.`
      );
      setDialogOpen(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not save handler assignment.');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async (row: UniversityAssignmentRow, closeModal = false) => {
    setClearingId(row.id);
    try {
      const res = await api.put(`/finance/university-accounts-assignments/${row.id}`, {
        mode: 'clear',
      });
      const updated: UniversityAssignmentRow | undefined = res.data?.data;
      if (updated) {
        setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      } else {
        await loadData();
      }
      toast.success(`Cleared handler for ${row.name}.`);
      if (closeModal) setDialogOpen(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not clear handler assignment.');
    } finally {
      setClearingId(null);
    }
  };

  const isRowAssigned = (r: UniversityAssignmentRow) =>
    Boolean((r.accountHandlerId && r.accountHandler) || r.accountHandlerTeamLabel?.trim());

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2 text-foreground">
              <UserCheck className="w-6 h-6 text-primary" />
              University Accounts Assignment
            </h2>
            {counts.unassigned > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-0.5 text-xs font-semibold text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5" />
                {counts.unassigned} Unassigned
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Assign an eligible staff member or a tracking-only team label to each university&apos;s fee accounts.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadData} disabled={loading} className="gap-1.5">
          <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      {/* Live Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-card border-border/80 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Total Universities
            </p>
            <p className="text-2xl font-extrabold text-foreground mt-1">{counts.total}</p>
            <p className="text-xs text-muted-foreground mt-0.5">Scoped to current organisation</p>
          </CardContent>
        </Card>

        <Card className="bg-card border-border/80 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Staff Assigned
            </p>
            <p className="text-2xl font-extrabold text-primary mt-1">{counts.staffAssigned}</p>
            <p className="text-xs text-muted-foreground mt-0.5">Active eligible staff handlers</p>
          </CardContent>
        </Card>

        <Card className="bg-card border-border/80 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Team Label Only
            </p>
            <p className="text-2xl font-extrabold text-blue-600 dark:text-blue-400 mt-1">
              {counts.teamLabelOnly}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">Tracking label — grants no access</p>
          </CardContent>
        </Card>

        <Card
          className={cn(
            'shadow-sm',
            counts.unassigned > 0
              ? 'border-amber-200 bg-amber-50/40 dark:border-amber-800/60 dark:bg-amber-950/20'
              : 'bg-card border-border/80'
          )}
        >
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              Unassigned
            </p>
            <p className="text-2xl font-extrabold text-amber-700 dark:text-amber-300 mt-1">
              {counts.unassigned}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">Awaiting Finance Admin decision</p>
          </CardContent>
        </Card>
      </div>

      {/* Main Table Card */}
      <Card className="bg-card border-border/80 shadow-sm">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4">
          <CardTitle className="text-lg flex items-center gap-2">
            <Users className="w-5 h-5 text-primary" />
            University Handlers
          </CardTitle>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium w-fit',
              canEdit
                ? 'bg-primary/10 text-primary border-primary/25'
                : 'bg-muted text-muted-foreground border-border'
            )}
          >
            {canEdit ? 'Finance Admin Edit Access' : 'View Only (Finance Admin required to edit)'}
          </span>
        </CardHeader>

        <CardContent>
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search university name or code..."
                className="pl-9"
              />
            </div>

            <Select value={handlerFilter} onValueChange={setHandlerFilter}>
              <SelectTrigger className="w-full sm:w-[220px]">
                <SelectValue placeholder="All Handlers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Handlers</SelectItem>
                <SelectItem value="unassigned">Unassigned Only</SelectItem>
                <SelectItem value="staff_only">Staff Assigned</SelectItem>
                <SelectItem value="team_label_only">Team Label Only</SelectItem>
                {handlerFilterOptions.staff.map(([id, name]) => (
                  <SelectItem key={`staff:${id}`} value={`staff:${id}`}>
                    Staff: {name}
                  </SelectItem>
                ))}
                {handlerFilterOptions.labels.map((label) => (
                  <SelectItem key={`label:${label}`} value={`label:${label}`}>
                    Label: {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-full sm:w-[175px]">
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {categoryOptions.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {formatCategory(cat)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {loading ? (
            <p className="text-sm text-muted-foreground py-8 text-center">Loading universities...</p>
          ) : filteredRows.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              No universities match the current filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-muted-foreground border-b">
                    <th className="py-2.5 pr-3 font-medium">University Name</th>
                    <th className="py-2.5 pr-3 font-medium">Code</th>
                    <th className="py-2.5 pr-3 font-medium">Category</th>
                    <th className="py-2.5 pr-3 font-medium">Current Handler</th>
                    <th className="py-2.5 pr-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => {
                    const hasStaff = Boolean(row.accountHandlerId && row.accountHandler);
                    const hasLabel = !row.accountHandlerId && Boolean(row.accountHandlerTeamLabel?.trim());
                    const assigned = hasStaff || hasLabel;

                    return (
                      <tr
                        key={row.id}
                        className={cn(
                          'border-b last:border-0 align-middle transition-colors hover:bg-muted/30',
                          !assigned && 'bg-amber-50/30 dark:bg-amber-950/10'
                        )}
                      >
                        <td className="py-3 pr-3 font-medium text-foreground">{row.name}</td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground/80">
                            {row.code}
                          </span>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
                              CATEGORY_STYLES[row.category] || 'bg-muted text-foreground border-border'
                            )}
                          >
                            {formatCategory(row.category)}
                          </span>
                        </td>
                        <td className="py-3 pr-3">
                          {hasStaff && row.accountHandler ? (
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                                    isCurrentHandlerEligible(row)
                                      ? 'border-green-200 bg-green-50 text-green-700 dark:border-green-800/60 dark:bg-green-950/40 dark:text-green-300'
                                      : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300'
                                  )}
                                >
                                  <span
                                    className={cn(
                                      'w-1.5 h-1.5 rounded-full',
                                      isCurrentHandlerEligible(row) ? 'bg-green-500' : 'bg-amber-500'
                                    )}
                                  />
                                  {row.accountHandler.name}
                                </span>
                                {!isCurrentHandlerEligible(row) && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200">
                                    <AlertTriangle className="w-3 h-3" />
                                    Not eligible for new assignments
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-muted-foreground mt-0.5 capitalize">
                                {row.accountHandler.designation || formatRole(row.accountHandler.role)}
                                {row.accountHandler.email ? ` · ${row.accountHandler.email}` : ''}
                              </div>
                            </div>
                          ) : hasLabel ? (
                            <div>
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
                                <Tag className="w-3 h-3" />
                                Team Label: {row.accountHandlerTeamLabel}
                              </span>
                              <div className="text-xs text-muted-foreground mt-0.5">
                                Label only — grants no access
                              </div>
                            </div>
                          ) : (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                                <AlertTriangle className="w-3 h-3" />
                                Unassigned
                              </span>
                              <div className="text-xs text-muted-foreground mt-0.5">
                                Pending Finance Admin assignment
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-right whitespace-nowrap">
                          {canEdit ? (
                            assigned ? (
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-primary hover:text-primary"
                                  onClick={() => openAssignDialog(row)}
                                  disabled={clearingId === row.id}
                                >
                                  Reassign
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                  onClick={() => handleClear(row)}
                                  disabled={clearingId === row.id}
                                >
                                  {clearingId === row.id ? 'Clearing...' : 'Clear'}
                                </Button>
                              </div>
                            ) : (
                              <Button
                                size="sm"
                                onClick={() => openAssignDialog(row)}
                                disabled={clearingId === row.id}
                              >
                                Assign
                              </Button>
                            )
                          ) : (
                            <span className="text-xs text-muted-foreground">View only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Assign / Reassign Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {selectedUni && isRowAssigned(selectedUni) ? 'Reassign Handler' : 'Assign Handler'}
              {selectedUni ? ` — ${selectedUni.name}` : ''}
            </DialogTitle>
            <DialogDescription>
              {selectedUni
                ? `Code: ${selectedUni.code} · Category: ${formatCategory(selectedUni.category)}`
                : 'Choose an eligible staff member or a tracking-only team label.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Assignment Type</Label>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted p-1 border border-border">
                <button
                  type="button"
                  onClick={() => setAssignmentType('staff')}
                  className={cn(
                    'rounded-md py-1.5 text-xs font-semibold transition-all',
                    assignmentType === 'staff'
                      ? 'bg-card text-primary shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  Eligible Staff
                </button>
                <button
                  type="button"
                  onClick={() => setAssignmentType('team_label')}
                  className={cn(
                    'rounded-md py-1.5 text-xs font-semibold transition-all',
                    assignmentType === 'team_label'
                      ? 'bg-card text-primary shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  Team Label
                </button>
              </div>
            </div>

            {assignmentType === 'staff' ? (
              <div className="space-y-2">
                {selectedUni?.accountHandlerId &&
                  selectedUni.accountHandler &&
                  !isCurrentHandlerEligible(selectedUni) && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                      Current handler <strong>{selectedUni.accountHandler.name}</strong> is{' '}
                      <strong>Not eligible for new assignments</strong>. Choose an active Finance
                      Admin or Finance Sub Admin to reassign, or cancel to leave it unchanged.
                    </div>
                  )}
                <Label>Eligible Finance Staff</Label>
                <Select
                  value={selectedStaffId || undefined}
                  onValueChange={setSelectedStaffId}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select an active Finance Admin or Finance Sub Admin..." />
                  </SelectTrigger>
                  <SelectContent>
                    {eligibleStaff.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.designation || formatRole(s.role)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {eligibleStaff.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No active Finance Admin or Finance Sub Admin users available in this organization.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <Label>Team Label</Label>
                <Input
                  value={teamLabelInput}
                  onChange={(e) => setTeamLabelInput(e.target.value)}
                  placeholder="e.g. South Accounts Desk"
                  maxLength={100}
                />
              </div>
            )}

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300">
              <strong>Note:</strong> A team label is for tracking only and grants no system access or report visibility. Saving one assignment type automatically replaces the other.
            </div>
          </div>

          <DialogFooter className="flex-row items-center justify-between sm:justify-between gap-2">
            <div>
              {selectedUni && isRowAssigned(selectedUni) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-rose-600 hover:text-rose-700 dark:text-rose-400 px-2"
                  disabled={saving || clearingId === selectedUni.id}
                  onClick={() => handleClear(selectedUni, true)}
                >
                  {clearingId === selectedUni.id ? 'Clearing...' : 'Clear Handler'}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={saving}>
                {saving ? 'Saving...' : 'Save'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
