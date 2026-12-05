import { useState, useEffect } from 'react';
import { Plus, Trash2, CheckCircle, XCircle, Clock, RefreshCw, ChevronDown, ChevronUp, Paperclip, Upload, HeartPulse, CalendarCheck2, Award, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { openPrivateUpload } from '@/lib/privateUploads';

interface LeaveRequest {
  id: string;
  employeeId: { id: string; name: string; email: string; designation?: string } | null;
  departmentId?: { id: string; name: string } | null;
  type: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: 'pending' | 'dept_approved' | 'approved' | 'rejected';
  deptAdminRemarks?: string;
  hrRemarks?: string;
  deptApprovedBy?: { name: string } | null;
  hrApprovedBy?: { name: string } | null;
  attachmentUrl?: string;
  appliedAt: string;
  createdAt: string;
}

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  pending:      { label: 'Pending',          color: 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20' },
  dept_approved:{ label: 'Dept Approved',    color: 'bg-blue-500/10 text-blue-600 border-blue-500/20' },
  approved:     { label: 'Fully Approved',   color: 'bg-green-500/10 text-green-600 border-green-500/20' },
  rejected:     { label: 'Rejected',         color: 'bg-red-500/10 text-red-600 border-red-500/20' },
};

const DEPT_MANAGER_ROLES = [
  'ops_admin', 'ops_sub_admin',
  'finance_admin', 'finance_sub_admin', 'finance',
  'sales_admin', 'sales_sub_admin',
  'center_admin', 'branch_manager',
  'hr_admin', 'hr_sub_admin',
  'org_admin', 'superadmin', 'ceo', 'general_manager'
];

interface LeaveTypeBalance {
  allocated: number;
  isMonthlyQuota: boolean;
  carriedForward?: number;
  expiredDays?: number;
  expiringEndOfMonth?: number;
  usedThisMonth: number;
  pendingThisMonth: number;
  availableThisMonth: number;
  remainingAfterApproved: number;
  usedThisYear: number;
  pendingThisYear: number;
}

interface LeaveBalanceResponse {
  year: number;
  month: number;
  monthLabel: string;
  sick: LeaveTypeBalance;
  casual: LeaveTypeBalance;
  earned: LeaveTypeBalance;
  compensatory: LeaveTypeBalance;
}

export function LeavesPanel({ isPersonalView = false }: { isPersonalView?: boolean }) {
  const { user } = useAuth();
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [leaveBalance, setLeaveBalance] = useState<LeaveBalanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('all');

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ type: 'sick', startDate: '', endDate: '', reason: '', isHalfDay: false, attachmentUrl: '' });
  const [submitting, setSubmitting] = useState(false);

  // Action dialog (approve/reject with remarks)
  const [actionDialog, setActionDialog] = useState(false);
  const [actionLeave, setActionLeave] = useState<LeaveRequest | null>(null);
  const [actionType, setActionType] = useState<'dept' | 'hr'>('dept');
  const [actionMode, setActionMode] = useState<'approve' | 'reject'>('approve');
  const [remarks, setRemarks] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);

  // Delete dialog
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteLeave, setDeleteLeave] = useState<LeaveRequest | null>(null);

  // Expanded card for remarks
  const [expanded, setExpanded] = useState<string | null>(null);

  const role = user?.role || '';
  const userId = user?.id?.toString() || '';
  const isBranchManager = Boolean((user as any)?.branchId);
  const isGodMode = ['org_admin', 'superadmin', 'ceo', 'general_manager'].includes(role);
  const isHR = ['hr_admin', 'hr_sub_admin', 'org_admin', 'superadmin', 'ceo', 'general_manager'].includes(role) && !isPersonalView;
  const isAssignedDeptManager = Boolean((user as any)?.department?.managerId && (user as any).department.managerId === userId) ||
    Boolean((user as any)?.managedDepartments?.length > 0) ||
    Boolean((user as any)?.isDepartmentManager);
  const isDeptManager = (DEPT_MANAGER_ROLES.includes(role) || isAssignedDeptManager || isBranchManager || Boolean((user as any)?.subDepartmentId) || isHR) && !isPersonalView;
  const isEmployee = (!isDeptManager && !isHR && !isGodMode) || isPersonalView;
  const canApproveLeaves = DEPT_MANAGER_ROLES.includes(role) || isAssignedDeptManager || isBranchManager || Boolean((user as any)?.subDepartmentId);

  const fetchLeaves = async () => {
    setLoading(true);
    try {
      // Employees only see their own leaves; managers/HR see all
      const endpoint = (isEmployee) ? '/hr/leaves/my' : '/hr/leaves';
      const [res, balRes] = await Promise.all([
        api.get(endpoint),
        api.get('/hr/leaves/my-balance').catch(() => null),
      ]);
      setLeaves(res.data.data || []);
      if (res.data.balance) {
        setLeaveBalance(res.data.balance);
      } else if (balRes?.data?.data) {
        setLeaveBalance(balRes.data.data);
      }
    } catch {
      toast.error('Failed to fetch leave requests');
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchLeaves(); }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.post('/hr/leaves', form);
      toast.success('Leave request submitted. Your department manager will review it.');
      setCreateOpen(false);
      setForm({ type: 'sick', startDate: '', endDate: '', reason: '', isHalfDay: false, attachmentUrl: '' });
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to submit leave request');
    } finally {
      setSubmitting(false);
    }
  };

  const openAction = (leave: LeaveRequest, type: 'dept' | 'hr', mode: 'approve' | 'reject') => {
    setActionLeave(leave);
    setActionType(type);
    setActionMode(mode);
    setRemarks('');
    setActionDialog(true);
  };

  const handleAction = async () => {
    if (!actionLeave) return;
    if (actionMode === 'reject' && !remarks.trim()) {
      toast.error('Please provide a reason for rejection');
      return;
    }
    setActionSubmitting(true);
    try {
      const endpoint = actionType === 'dept'
        ? `/hr/leaves/${actionLeave.id}/dept-approve`
        : `/hr/leaves/${actionLeave.id}/hr-approve`;
      await api.patch(endpoint, { action: actionMode, remarks });
      toast.success(actionMode === 'approve' ? 'Leave approved' : 'Leave rejected');
      setActionDialog(false);
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Action failed');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteLeave) return;
    try {
      await api.delete(`/hr/leaves/${deleteLeave.id}`);
      toast.success('Leave request deleted');
      setDeleteOpen(false);
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete');
    }
  };

  // Filter tabs
  const filtered = leaves.filter(l => {
    if (activeTab === 'all') return true;
    if (activeTab === 'mine') return l.employeeId?.id === userId;
    return l.status === activeTab;
  });

  const counts = {
    all: leaves.length,
    pending: leaves.filter(l => l.status === 'pending').length,
    dept_approved: leaves.filter(l => l.status === 'dept_approved').length,
    approved: leaves.filter(l => l.status === 'approved').length,
    rejected: leaves.filter(l => l.status === 'rejected').length,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">
            {isPersonalView ? 'My Leaves & Applications' : isDeptManager || isHR ? 'Leave Requests Management' : 'My Leave Requests'}
          </h2>
          <p className="text-muted-foreground text-sm mt-1">
            {isPersonalView 
              ? 'Apply for leaves, attach medical supporting documents, and track approval progress.' 
              : isDeptManager
              ? 'Review and approve leave requests from your department.'
              : isHR
              ? 'Final approval for department-approved leave requests.'
              : 'Submit and track your leave requests.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchLeaves} disabled={loading}>
            <RefreshCw className={cn('w-4 h-4 mr-2', loading && 'animate-spin')} />
            Refresh
          </Button>
          {/* Employees and managers can submit leaves */}
          {!isHR && (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-4 h-4 mr-2" />
              New Request
            </Button>
          )}
        </div>
      </div>

      {/* Available Leave Balances for Current Month */}
      {leaveBalance && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Available Leave Balance — {leaveBalance.monthLabel}
            </h3>
            <span className="text-xs text-muted-foreground">
              Monthly Quota & Usage
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Sick Leave Card */}
            <Card className="border-rose-500/20 bg-gradient-to-br from-rose-500/5 to-transparent">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-rose-500/10 text-rose-600 flex items-center justify-center">
                      <HeartPulse className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground">Sick Leave</p>
                      <p className="text-[11px] text-muted-foreground">Available this month</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-2xl font-bold text-rose-600 dark:text-rose-400">
                      {leaveBalance.sick.availableThisMonth}
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">
                      {' '}/ {leaveBalance.sick.allocated}
                    </span>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground border-t border-border/50 pt-2">
                  <span>Used this month: <strong className="text-foreground">{leaveBalance.sick.usedThisMonth}</strong></span>
                  {Number(leaveBalance.sick.carriedForward || 0) > 0 && (
                    <span className="text-indigo-600 dark:text-indigo-400 font-medium">+{leaveBalance.sick.carriedForward} CF</span>
                  )}
                  {leaveBalance.sick.pendingThisMonth > 0 ? (
                    <span className="text-amber-600 font-medium">Pending: {leaveBalance.sick.pendingThisMonth}</span>
                  ) : (
                    <span>Remaining: <strong className="text-emerald-600">{leaveBalance.sick.availableThisMonth}</strong></span>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Casual Leave Card */}
            <Card className="border-blue-500/20 bg-gradient-to-br from-blue-500/5 to-transparent">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 flex items-center justify-center">
                      <CalendarCheck2 className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground">Casual Leave</p>
                      <p className="text-[11px] text-muted-foreground">Available this month</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                      {leaveBalance.casual.availableThisMonth}
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">
                      {' '}/ {leaveBalance.casual.allocated}
                    </span>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground border-t border-border/50 pt-2">
                  <span>Used this month: <strong className="text-foreground">{leaveBalance.casual.usedThisMonth}</strong></span>
                  {Number(leaveBalance.casual.carriedForward || 0) > 0 && (
                    <span className="text-indigo-600 dark:text-indigo-400 font-medium">+{leaveBalance.casual.carriedForward} CF</span>
                  )}
                  {leaveBalance.casual.pendingThisMonth > 0 ? (
                    <span className="text-amber-600 font-medium">Pending: {leaveBalance.casual.pendingThisMonth}</span>
                  ) : (
                    <span>Remaining: <strong className="text-emerald-600">{leaveBalance.casual.availableThisMonth}</strong></span>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Earned Leave Card */}
            <Card className="border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 to-transparent">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                      <Award className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground">Earned Leave</p>
                      <p className="text-[11px] text-muted-foreground">Available balance</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                      {leaveBalance.earned.availableThisMonth}
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">
                      {' '}/ {leaveBalance.earned.allocated}
                    </span>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground border-t border-border/50 pt-2">
                  <span>Used this month: <strong className="text-foreground">{leaveBalance.earned.usedThisMonth}</strong></span>
                  {Number(leaveBalance.earned.carriedForward || 0) > 0 && (
                    <span className="text-indigo-600 dark:text-indigo-400 font-medium">+{leaveBalance.earned.carriedForward} CF</span>
                  )}
                  <span>Remaining: <strong className="text-emerald-600">{leaveBalance.earned.availableThisMonth}</strong></span>
                </div>
              </CardContent>
            </Card>

            {/* Compensatory Leave Card */}
            <Card className="border-purple-500/20 bg-gradient-to-br from-purple-500/5 to-transparent">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-purple-500/10 text-purple-600 flex items-center justify-center">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground">Compensatory Off</p>
                      <p className="text-[11px] text-muted-foreground">Available balance</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-2xl font-bold text-purple-600 dark:text-purple-400">
                      {leaveBalance.compensatory.availableThisMonth}
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">
                      {' '}/ {leaveBalance.compensatory.allocated}
                    </span>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground border-t border-border/50 pt-2">
                  <span>Used this month: <strong className="text-foreground">{leaveBalance.compensatory.usedThisMonth}</strong></span>
                  {Number(leaveBalance.compensatory.carriedForward || 0) > 0 && (
                    <span className="text-indigo-600 dark:text-indigo-400 font-medium">+{leaveBalance.compensatory.carriedForward} CF</span>
                  )}
                  <span>Remaining: <strong className="text-emerald-600">{leaveBalance.compensatory.availableThisMonth}</strong></span>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Pending', count: counts.pending, color: 'text-yellow-600' },
          { label: 'Dept Approved', count: counts.dept_approved, color: 'text-blue-600' },
          { label: 'Approved', count: counts.approved, color: 'text-green-600' },
          { label: 'Rejected', count: counts.rejected, color: 'text-red-600' },
        ].map(({ label, count, color }) => (
          <Card key={label}>
            <CardContent className="pt-4 pb-4">
              <p className={cn('text-2xl font-bold', color)}>{count}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex-wrap h-auto gap-1">
          <TabsTrigger value="all">All ({counts.all})</TabsTrigger>
          <TabsTrigger value="pending">Pending ({counts.pending})</TabsTrigger>
          <TabsTrigger value="dept_approved">Dept Approved ({counts.dept_approved})</TabsTrigger>
          <TabsTrigger value="approved">Approved ({counts.approved})</TabsTrigger>
          <TabsTrigger value="rejected">Rejected ({counts.rejected})</TabsTrigger>
          {!isEmployee && <TabsTrigger value="mine">My Requests</TabsTrigger>}
        </TabsList>

        <TabsContent value={activeTab} className="mt-4">
          {loading ? (
            <div className="space-y-3">
              {[1,2,3].map(i => <div key={i} className="h-28 bg-muted rounded-xl animate-pulse" />)}
            </div>
          ) : filtered.length === 0 ? (
            <Card>
              <CardContent className="py-16 text-center text-muted-foreground">
                <Clock className="w-10 h-10 mx-auto mb-3 opacity-30" />
                <p>No leave requests found</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filtered.map(leave => {
                const cfg = STATUS_CONFIG[leave.status] || STATUS_CONFIG.pending;
                const isExpanded = expanded === leave.id;
                const isOwner = leave.employeeId?.id === userId;
                
                const rawUserDept = (user as any)?.departmentId || (user as any)?.department;
                const userDeptId = typeof rawUserDept === 'object' ? rawUserDept?.id : rawUserDept;
                const leaveDeptId = leave.departmentId?.id || leave.departmentId;
                const isSameDept = Boolean(leaveDeptId && userDeptId && String(leaveDeptId) === String(userDeptId));
                const isManagerOfLeaveDept = Boolean(leaveDeptId && ((user as any)?.managedDepartments || []).some((d: any) => String(d.id) === String(leaveDeptId)));
                const canDeptAct = (!isOwner || isGodMode) && isDeptManager && canApproveLeaves && leave.status === 'pending' && (isGodMode || isBranchManager || isSameDept || isManagerOfLeaveDept || !userDeptId);
                const canHRAct = (!isOwner || isGodMode) && isHR && canApproveLeaves && leave.status === 'dept_approved';

                return (
                  <Card key={leave.id} className="hover:border-primary/30 transition-colors">
                    <CardContent className="p-5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          {/* Top row */}
                          <div className="flex items-center gap-2 flex-wrap mb-2">
                            <Badge className={cn('text-[10px] font-bold uppercase border', cfg.color)}>
                              {cfg.label}
                            </Badge>
                            <Badge variant="outline" className="text-[10px] capitalize">{leave.type}</Badge>
                            {leave.departmentId && (
                              <Badge variant="outline" className="text-[10px]">{leave.departmentId.name}</Badge>
                            )}
                          </div>

                          {/* Employee name */}
                          <p className="font-semibold text-sm">
                            {leave.employeeId?.name || 'Employee'}
                            {leave.employeeId?.designation && (
                              <span className="text-muted-foreground font-normal ml-1 text-xs">· {leave.employeeId.designation}</span>
                            )}
                          </p>

                          {/* Dates + reason */}
                          <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-xs text-muted-foreground">
                            <span>{new Date(leave.startDate).toLocaleDateString()} → {new Date(leave.endDate).toLocaleDateString()}</span>
                            <span className="line-clamp-1">{leave.reason}</span>
                          </div>

                          {/* Attached document link */}
                          {leave.attachmentUrl && (
                            <div className="mt-1.5">
                              <button
                                type="button"
                                onClick={() => openPrivateUpload(leave.attachmentUrl)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline bg-primary/10 px-2 py-0.5 rounded transition-colors"
                              >
                                <Paperclip className="w-3 h-3" /> Supporting Document
                              </button>
                            </div>
                          )}

                          {/* Expandable remarks/approver details */}
                          {(leave.deptAdminRemarks || leave.hrRemarks || leave.deptApprovedBy || leave.hrApprovedBy) && (
                            <button
                              className="flex items-center gap-1 mt-2 text-xs text-primary hover:underline"
                              onClick={() => setExpanded(isExpanded ? null : leave.id)}
                            >
                              {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                              {isExpanded ? 'Hide details' : 'View details'}
                            </button>
                          )}

                          {isExpanded && (
                            <div className="mt-3 space-y-2 text-xs border-t pt-3">
                              {(leave.deptAdminRemarks || leave.deptApprovedBy) && (
                                <div>
                                  <span className="font-semibold text-foreground/70">Dept Manager:</span>
                                  {leave.deptAdminRemarks ? (
                                    <span className="ml-1 text-muted-foreground">{leave.deptAdminRemarks}</span>
                                  ) : (
                                    <span className="ml-1 text-muted-foreground italic">No remarks</span>
                                  )}
                                  {leave.deptApprovedBy && (
                                    <span className="ml-1 text-muted-foreground/60">— {(leave.deptApprovedBy).name}</span>
                                  )}
                                </div>
                              )}
                              {(leave.hrRemarks || leave.hrApprovedBy) && (
                                <div>
                                  <span className="font-semibold text-foreground/70">HR:</span>
                                  {leave.hrRemarks ? (
                                    <span className="ml-1 text-muted-foreground">{leave.hrRemarks}</span>
                                  ) : (
                                    <span className="ml-1 text-muted-foreground italic">No remarks</span>
                                  )}
                                  {leave.hrApprovedBy && (
                                    <span className="ml-1 text-muted-foreground/60">— {(leave.hrApprovedBy).name}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Action buttons */}
                        <div className="flex flex-col gap-2 shrink-0">
                          {canDeptAct && (
                            <>
                              <Button size="sm" className="h-8 text-xs bg-green-600 hover:bg-green-700 text-white" onClick={() => openAction(leave, 'dept', 'approve')}>
                                <CheckCircle className="w-3 h-3 mr-1" /> Approve
                              </Button>
                              <Button size="sm" variant="outline" className="h-8 text-xs text-red-600 border-red-200 hover:bg-red-50" onClick={() => openAction(leave, 'dept', 'reject')}>
                                <XCircle className="w-3 h-3 mr-1" /> Reject
                              </Button>
                            </>
                          )}
                          {canHRAct && (
                            <>
                              <Button size="sm" className="h-8 text-xs bg-green-600 hover:bg-green-700 text-white" onClick={() => openAction(leave, 'hr', 'approve')}>
                                <CheckCircle className="w-3 h-3 mr-1" /> Final Approve
                              </Button>
                              <Button size="sm" variant="outline" className="h-8 text-xs text-red-600 border-red-200 hover:bg-red-50" onClick={() => openAction(leave, 'hr', 'reject')}>
                                <XCircle className="w-3 h-3 mr-1" /> Reject
                              </Button>
                            </>
                          )}
                          {/* Owner can withdraw pending requests */}
                          {isOwner && leave.status === 'pending' && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-muted-foreground italic">(Your Request)</span>
                              <Button size="sm" variant="ghost" className="h-8 text-xs text-destructive hover:bg-destructive/10" onClick={() => { setDeleteLeave(leave); setDeleteOpen(true); }} title="Withdraw leave request">
                                <Trash2 className="w-3.5 h-3.5 mr-1" /> Withdraw
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Workflow progress bar */}
                      <div className="mt-4 flex items-center gap-2 text-[10px] text-muted-foreground">
                        <StepDot active={true} done={true} label="Submitted" />
                        <div className={cn('flex-1 h-px', leave.status !== 'pending' ? 'bg-primary' : 'bg-muted')} />
                        <StepDot
                          active={leave.status !== 'pending'}
                          done={['dept_approved', 'approved'].includes(leave.status)}
                          rejected={leave.status === 'rejected' && !!leave.deptAdminRemarks && !leave.hrRemarks}
                          label="Dept Manager"
                        />
                        <div className={cn('flex-1 h-px', leave.status === 'approved' ? 'bg-primary' : 'bg-muted')} />
                        <StepDot
                          active={leave.status === 'approved' || (leave.status === 'rejected' && !!leave.hrRemarks)}
                          done={leave.status === 'approved'}
                          rejected={leave.status === 'rejected' && !!leave.hrRemarks}
                          label="HR Admin"
                        />
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Create Leave Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Submit Leave Request</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4 pt-2">
            <div className="space-y-2">
              <Label>Leave Type</Label>
              <Select value={form.type} onValueChange={v => setForm(f => ({ ...f, type: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="sick">
                    Sick Leave {leaveBalance ? `(${leaveBalance.sick.availableThisMonth} available this month)` : ''}
                  </SelectItem>
                  <SelectItem value="casual">
                    Casual Leave {leaveBalance ? `(${leaveBalance.casual.availableThisMonth} available this month)` : ''}
                  </SelectItem>
                  <SelectItem value="earned">
                    Earned Leave {leaveBalance ? `(${leaveBalance.earned.availableThisMonth} available)` : ''}
                  </SelectItem>
                  <SelectItem value="unpaid">Unpaid Leave</SelectItem>
                  <SelectItem value="compensatory">
                    Compensatory Off {leaveBalance ? `(${leaveBalance.compensatory.availableThisMonth} available)` : ''}
                  </SelectItem>
                  <SelectItem value="bereavement">Bereavement Leave</SelectItem>
                </SelectContent>
              </Select>
              {leaveBalance && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  <Badge variant="outline" className="bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20">
                    Sick Available: {leaveBalance.sick.availableThisMonth} / {leaveBalance.sick.allocated}
                  </Badge>
                  <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20">
                    Casual Available: {leaveBalance.casual.availableThisMonth} / {leaveBalance.casual.allocated}
                  </Badge>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>Start Date</Label>
                <Input type="date" required value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} />
              </div>
              <div>
                <Label>End Date</Label>
                <Input type="date" required disabled={form.isHalfDay} value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" id="isHalfDay" checked={form.isHalfDay} onChange={e => setForm({ ...form, isHalfDay: e.target.checked, endDate: form.startDate })} />
              <Label htmlFor="isHalfDay">Half Day</Label>
            </div>
            <div className="space-y-1.5">
              <Label>Supporting Document (Optional{form.type === 'sick' ? ' - e.g. Medical Certificate' : ''})</Label>
              <div className="flex items-center gap-2">
                <label className="flex items-center justify-center gap-1.5 px-3 py-1.5 border border-dashed rounded-md cursor-pointer hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground transition-colors">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Choose File</span>
                  <input
                    type="file"
                    className="hidden"
                    accept=".pdf,image/*,.doc,.docx"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const toastId = toast.loading('Uploading document...');
                      try {
                        const fd = new FormData();
                        fd.append('file', file);
                        const res = await api.post('/enrollment/upload', fd, {
                          headers: { 'Content-Type': 'multipart/form-data' }
                        });
                        const uploadedUrl = res.data.fileUrl || res.data.url;
                        setForm(f => ({ ...f, attachmentUrl: uploadedUrl }));
                        toast.success('Document uploaded successfully', { id: toastId });
                      } catch {
                        toast.error('Failed to upload document', { id: toastId });
                      }
                    }}
                  />
                </label>
                <Input
                  className="text-xs h-8 flex-1"
                  placeholder="Or paste URL (Google Drive, Doc link)"
                  value={form.attachmentUrl}
                  onChange={e => setForm({ ...form, attachmentUrl: e.target.value })}
                />
              </div>
              {form.attachmentUrl && (
                <p className="text-[11px] text-green-600 truncate flex items-center gap-1">
                  <CheckCircle className="w-3 h-3 inline shrink-0" />
                  <span className="truncate">Attached: {form.attachmentUrl}</span>
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Reason</Label>
              <Textarea value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder="Explain the reason for your leave..." rows={3} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={submitting}>{submitting ? 'Submitting...' : 'Submit Request'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Approve/Reject Action Dialog */}
      <Dialog open={actionDialog} onOpenChange={setActionDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {actionMode === 'approve' ? 'Approve' : 'Reject'} Leave Request
              <span className="text-muted-foreground font-normal text-sm ml-2">
                ({actionType === 'dept' ? 'Department' : 'HR'} Review)
              </span>
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            {actionLeave && (
              <div className="p-3 rounded-lg bg-muted text-sm space-y-1">
                <p className="font-semibold">{actionLeave.employeeId?.name}</p>
                <p className="text-muted-foreground capitalize">{actionLeave.type} leave · {new Date(actionLeave.startDate).toLocaleDateString()} → {new Date(actionLeave.endDate).toLocaleDateString()}</p>
                <p className="text-muted-foreground text-xs">{actionLeave.reason}</p>
              </div>
            )}
            <div className="space-y-2">
              <Label>
                {actionMode === 'reject' ? 'Rejection Reason' : 'Remarks'}{' '}
                {actionMode === 'reject' && <span className="text-destructive">*</span>}
              </Label>
              <Textarea
                value={remarks}
                onChange={e => setRemarks(e.target.value)}
                placeholder={actionMode === 'reject' ? 'Explain why this leave is being rejected...' : 'Optional remarks...'}
                rows={3}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setActionDialog(false)}>Cancel</Button>
              <Button
                onClick={handleAction}
                disabled={actionSubmitting}
                className={actionMode === 'approve' ? 'bg-green-600 hover:bg-green-700 text-white' : 'bg-red-600 hover:bg-red-700 text-white'}
              >
                {actionSubmitting ? 'Processing...' : actionMode === 'approve' ? 'Confirm Approval' : 'Confirm Rejection'}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Leave Request</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">Are you sure you want to withdraw this leave request?</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StepDot({ active, done, rejected, label }: { active: boolean; done: boolean; rejected?: boolean; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div className={cn(
        'w-4 h-4 rounded-full border-2 flex items-center justify-center',
        done ? 'bg-green-500 border-green-500' :
        rejected ? 'bg-red-500 border-red-500' :
        active ? 'bg-primary border-primary' :
        'bg-muted border-muted-foreground/30'
      )}>
        {(done || rejected) && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
      </div>
      <span className="text-[9px] text-muted-foreground whitespace-nowrap">{label}</span>
    </div>
  );
}
