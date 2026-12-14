import { useState, useEffect } from 'react';
import { 
  Users, 
  Briefcase, 
  Clock, 
  Heart, 
  Award, 
  ArrowRight,
  CheckCircle2,
  XCircle,
  RefreshCw,
  CalendarDays,
  Calendar,
  DollarSign,
  GitBranch,
  UserCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import api from '@/lib/api';
import { DashboardHero } from '@/components/dashboard/DashboardHero';
import { LeavesPanel } from '@/components/panels/LeavesPanel';
import { AttendancePanel } from '@/components/panels/AttendancePanel';
import { VacanciesPanel } from '@/components/panels/VacanciesPanel';
import { HolidaysPanel } from '@/components/panels/HolidaysPanel';
import { ComplaintsPanel } from '@/components/panels/ComplaintsPanel';
import { NotFoundPanel } from '@/components/ui/NotFoundPanel';
import { HRUsersPanel } from '@/components/panels/HRUsersPanel';
import { TasksPanel } from '@/components/panels/TasksPanel';
import { PayrollPanel } from '@/components/panels/PayrollPanel';
import { PayrollBatchesPanel } from '@/components/panels/PayrollBatchesPanel';
import { ManagerAssignmentPanel } from '@/components/panels/ManagerAssignmentPanel';
import { HRSettingsPanel } from '@/components/attendance/HRSettingsPanel';
import { AnnouncementsPanel } from '@/components/panels/AnnouncementsPanel';
import { SalaryConfigPanel } from '@/components/panels/SalaryConfigPanel';
import { LeaveAllocationPanel } from '@/components/panels/LeaveAllocationPanel';
import { PollsPanel } from '@/components/panels/PollsPanel';
import { OrgHierarchyPanel } from '@/components/panels/OrgHierarchyPanel';
import { NoticeBoardPanel } from '@/components/panels/NoticeBoardPanel';
import { EmployeeActivityReportPanel } from '@/components/panels/EmployeeActivityReportPanel';
import { EmployeePerformancePanel } from '@/components/panels/EmployeePerformancePanel';
import { SubDepartmentsPanel } from '@/components/panels/SubDepartmentsPanel';
import { HiringPanel } from '@/components/panels/hr/HiringPanel';
import { TeamPermissionsPanel } from '@/components/panels/TeamPermissionsPanel';
import { ShiftPanel } from '@/components/panels/hr/ShiftPanel';
import { MyDocumentsPanel } from '@/components/panels/hr/MyDocumentsPanel';
import { LeaveApprovalsPanel } from '@/components/panels/hr/LeaveApprovalsPanel';
import { AttendanceCalendarPanel } from '@/components/panels/hr/AttendanceCalendarPanel';
import { TADAClaimsPanel } from '@/components/panels/TADAClaimsPanel';
import { ReferPanel } from '@/components/panels/ReferPanel';
import { StaffMeetingRoomsPanel } from '@/components/panels/StaffMeetingRoomsPanel';
import { useAuth } from '@/hooks/useAuth';
import { canAccessPayroll } from '@/lib/payrollAccess';


export function ModernHRDashboard({ initialTab, onNavigate: _onNavigate }: { initialTab?: string, onNavigate?: (tab: string) => void }) {
  const { user } = useAuth();
  const hasPayrollAccess = canAccessPayroll(user);
  const [metrics, setMetrics] = useState<any>({});
  const [activeTab, setActiveTab] = useState(initialTab || 'overview');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    api.get('/dashboard/metrics').then(r => setMetrics(r.data.data || {})).catch(() => {});
  }, []);

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    if (_onNavigate) {
      _onNavigate(tab);
    }
  };

  const renderContent = () => {
    switch (activeTab) {
      case 'overview': return (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-3"><OverviewContent metrics={metrics} onNavigate={handleTabChange} hasPayrollAccess={hasPayrollAccess} /></div>
        </div>
      );
      case 'users':
      case 'employees':
        return <HRUsersPanel key="users" />;
      case 'resigned-staff': return <HRUsersPanel key="resigned-staff" defaultStatus="resigned" />;
      case 'leaves': return <LeavesPanel key="leaves" />;
      case 'leave_approvals':
      case 'leave-approvals': return <LeaveApprovalsPanel key="leave-approvals" />;
      case 'attendance': return <AttendancePanel key="attendance" />;
      case 'attendance-calendar': return <AttendanceCalendarPanel key="attendance-calendar" />;
      case 'hiring': return <HiringPanel key="hiring" />;
      case 'vacancies': return <VacanciesPanel key="vacancies" />;
      case 'holidays': return <HolidaysPanel key="holidays" />;
      case 'complaints': return <ComplaintsPanel key="complaints" />;
      case 'tasks': return <TasksPanel key="tasks" />;
      case 'refer': return <ReferPanel />;
      case 'meeting_rooms': return <StaffMeetingRoomsPanel />;
      case 'payroll':
      case 'payroll-batches':
      case 'salary-config':
      case 'salary_config':
        if (!hasPayrollAccess) {
          return (
            <Card className="border-border/70">
              <CardContent className="py-12 text-center text-muted-foreground">
                Payroll module access is restricted exclusively to authorized Finance leadership (Shaju Sir &amp; Pramod Sir).
              </CardContent>
            </Card>
          );
        }
        if (activeTab === 'payroll') return <PayrollPanel key="payroll" />;
        if (activeTab === 'payroll-batches') return <PayrollBatchesPanel key="payroll-batches" />;
        return <SalaryConfigPanel key="salary-config" />;
      case 'leave-alloc': return <LeaveAllocationPanel key="leave-alloc" />;
      case 'announcements': return <AnnouncementsPanel key="announcements" />;
      case 'polls': return <PollsPanel key="polls" />;
      case 'org-chart': return <OrgHierarchyPanel key="org-chart" />;
      case 'managers': return <ManagerAssignmentPanel key="managers" />;
      case 'att-settings': return <HRSettingsPanel key="att-settings" />;
      case 'shift-settings': return <ShiftPanel key="shift-settings" />;
      case 'activity_report': return <EmployeeActivityReportPanel key="activity_report" />;
      case 'employee_performance': return <EmployeePerformancePanel key="employee_performance" />;
      case 'my_leaves': return <LeavesPanel key="my_leaves" isPersonalView />;
      case 'my_attendance': return <AttendancePanel key="my_attendance" isPersonalView />;
      case 'payslips':
      case 'my_payslips': return <PayrollPanel key="my_payslips" isEmployeeView />;
      case 'my_documents': return <MyDocumentsPanel key="my_documents" />;
      case 'tada-approvals':
      case 'tada_approvals': return <TADAClaimsPanel key="tada-approvals" mode="hr" />;
      case 'my_tada':
      case 'my-tada': return <TADAClaimsPanel key="my_tada" mode="employee" />;
      case 'subdepartments': return <SubDepartmentsPanel key="subdepartments" />;
      case 'notice-board': return <NoticeBoardPanel key="notice-board" />;
      case 'team-permissions':
        return user?.role === 'hr_admin' ? <TeamPermissionsPanel key="team-permissions" /> : <NotFoundPanel />;
      default: return <NotFoundPanel onGoHome={() => handleTabChange('overview')} />;
    }
  };

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-700">
      {renderContent()}
    </div>
  );
}

export function getHRNavItems(user?: any) {
  const showPayroll = canAccessPayroll(user);
  return [
    { id: 'overview', label: 'Overview' },
    // People
    { id: 'users', label: 'Users', group: 'People' },
    { id: 'resigned-staff', label: 'Resigned Staff', group: 'People' },
    { id: 'managers', label: 'Managers', group: 'People' },
    { id: 'org-chart', label: 'Org Chart', group: 'People' },
    { id: 'subdepartments', label: 'Sub-Departments', group: 'People' },
    ...(user?.role === 'hr_admin' ? [{ id: 'employee_performance', label: 'Employee Performance', group: 'People' }] : []),
    { id: 'hiring', label: 'Hiring & Recruitment', group: 'People' },
    { id: 'vacancies', label: 'Vacancies', group: 'People' },
    // Time & Leave
    { id: 'attendance', label: 'Attendance', group: 'Time & Leave' },
    { id: 'attendance-calendar', label: 'Monthly Attendance Calendar', group: 'Time & Leave' },
    { id: 'leaves', label: 'Leave Requests', group: 'Time & Leave' },
    { id: 'leave-approvals', label: 'Leave Approvals', group: 'Time & Leave' },
    { id: 'leave-alloc', label: 'Leave Allocation', group: 'Time & Leave' },
    { id: 'att-settings', label: 'Att. Settings', group: 'Time & Leave' },
    { id: 'shift-settings', label: 'Shift Settings', group: 'Time & Leave' },
    ...(user?.role === 'hr_admin' ? [{ id: 'team-permissions', label: 'Team Permissions', group: 'Time & Leave' }] : []),
    // Payroll
    ...(showPayroll ? [
      { id: 'payroll', label: 'Payroll', group: 'Payroll' },
      { id: 'payroll-batches', label: 'Payroll Batches', group: 'Payroll' },
      { id: 'salary-config', label: 'Salary Config', group: 'Payroll' },
    ] : []),
    // HR Operations
    { id: 'tada-approvals', label: 'TA/DA Verification', group: 'HR Operations' },
    { id: 'holidays', label: 'Holidays', group: 'HR Operations' },
    { id: 'complaints', label: 'Complaints', group: 'HR Operations' },
    { id: 'tasks', label: 'Tasks', group: 'HR Operations' },
    { id: 'announcements', label: 'Announcements', group: 'HR Operations' },
    { id: 'polls', label: 'Polls', group: 'HR Operations' },
    { id: 'activity_report', label: 'Activity Report', group: 'HR Operations' },
    // My Space
    { id: 'my_leaves', label: 'My Leaves', group: 'My Space' },
    { id: 'my_attendance', label: 'My Attendance', group: 'My Space' },
    { id: 'my_tada', label: 'My TA/DA Claims', group: 'My Space' },
    { id: 'my_payslips', label: 'Pay Slips', group: 'My Space' },
    { id: 'my_documents', label: 'My Documents', group: 'My Space' },
    { id: 'notice-board', label: 'Notice Board', group: 'My Space' },
  ];
}

function OverviewContent({ metrics, onNavigate, hasPayrollAccess }: { metrics: any; onNavigate: (tab: string) => void; hasPayrollAccess?: boolean }) {
  const [vacancies, setVacancies] = useState<any[]>([]);
  const [pendingLeaves, setPendingLeaves] = useState<any[]>([]);

  const [loadingVacancies, setLoadingVacancies] = useState(true);
  const [loadingLeaves, setLoadingLeaves] = useState(true);

  const fetchOverviewData = () => {
    setLoadingVacancies(true);
    setLoadingLeaves(true);
    api.get('/hr/vacancies?status=open')
      .then(r => setVacancies(r.data.data || []))
      .catch(() => setVacancies([]))
      .finally(() => setLoadingVacancies(false));
    api.get('/hr/leaves?status=pending')
      .then(r => setPendingLeaves(r.data.data || []))
      .catch(() => setPendingLeaves([]))
      .finally(() => setLoadingLeaves(false));
  };

  useEffect(() => { fetchOverviewData(); }, []);

  const highPriorityVacancies = vacancies.filter(v => v.priority === 'high' || v.priority === 'urgent');

  return (
    <div className="space-y-6">
      {/* Dashboard Hero Header */}
      <DashboardHero
        title="Human Resources Command Center"
        badge="HR Management Live"
        subtitle="Real-time staff directory, live biometric punches, leave approval workflows, and talent recruitment pipeline across all operational wings."
        stats={[
          { label: 'Total Headcount', value: metrics.totalEmployees ?? '—', icon: Users },
          { label: 'Present Today', value: metrics.presentToday ?? '—', icon: Heart, change: metrics.onLeave != null ? `${metrics.onLeave} on leave` : undefined, isPositive: true },
          { label: 'Pending Leaves', value: pendingLeaves.length, icon: Calendar, change: pendingLeaves.length > 0 ? 'Action needed' : 'All clear', isPositive: pendingLeaves.length === 0 },
          { label: 'Open Positions', value: vacancies.length, icon: Briefcase },
        ]}
        primaryAction={{
          label: 'View Attendance',
          onClick: () => onNavigate('attendance'),
          icon: Clock
        }}
        secondaryAction={{
          label: 'Manage Users',
          onClick: () => onNavigate('users'),
          icon: Users
        }}
      />

      {/* HR Core Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-4 gap-5">
        <HRMetricCard 
          title="Total Headcount" 
          value={metrics.totalEmployees ?? '—'} 
          icon={<Users className="w-5 h-5" />}
          subtext="Active staff across all wings"
          color="primary"
          onClick={() => onNavigate('users')}
        />
        <HRMetricCard 
          title="Open Vacancies" 
          value={metrics.totalVacancies ?? vacancies.length} 
          icon={<Briefcase className="w-5 h-5" />}
          subtext={highPriorityVacancies.length > 0 ? `${highPriorityVacancies.length} high priority openings` : 'All roles progressing normally'}
          color="info"
          onClick={() => onNavigate('vacancies')}
        />
        <HRMetricCard 
          title="Absent Today" 
          value={metrics.absentToday ?? 0} 
          icon={<Clock className="w-5 h-5" />}
          subtext={metrics.absentToday > 0 ? `${metrics.absentToday} not checked in yet` : 'Full attendance registered'}
          color="warning"
          onClick={() => onNavigate('attendance')}
        />
        <HRMetricCard 
          title="Present Today" 
          value={metrics.presentToday ?? '—'} 
          icon={<Heart className="w-5 h-5" />}
          subtext={metrics.onLeave != null ? `${metrics.onLeave} on approved leave` : 'Live attendance tracking'}
          color="success"
          onClick={() => onNavigate('attendance')}
        />
      </div>

      {/* Quick Feature Navigation Hub */}
      <div className="glass-card rounded-2xl p-5 shadow-xs border border-border/70">
        <div className="flex items-center justify-between mb-3.5">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest">
            Quick Navigation & Management Hub
          </p>
          <span className="text-[11px] text-muted-foreground">7 Core Tools</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {[
            { id: 'users', label: 'HR Users', icon: Users, desc: 'Roles & Codes', color: 'hover:border-indigo-500/40 hover:bg-indigo-500/5 hover:text-indigo-600' },
            { id: 'attendance', label: 'Attendance', icon: Clock, desc: 'Punches & Export', color: 'hover:border-emerald-500/40 hover:bg-emerald-500/5 hover:text-emerald-600' },
            { id: 'attendance-calendar', label: 'Calendar', icon: CalendarDays, desc: 'SalaryBox View', color: 'hover:border-teal-500/40 hover:bg-teal-500/5 hover:text-teal-600' },
            hasPayrollAccess
              ? { id: 'salary-config', label: 'Salary Config', icon: DollarSign, desc: 'Statutory & Late', color: 'hover:border-amber-500/40 hover:bg-amber-500/5 hover:text-amber-600' }
              : { id: 'shift-settings', label: 'Shifts & Grace', icon: Clock, desc: 'Shift & Late Rules', color: 'hover:border-amber-500/40 hover:bg-amber-500/5 hover:text-amber-600' },
            { id: 'leaves', label: 'Leaves', icon: Calendar, desc: 'Requests & Docs', color: 'hover:border-rose-500/40 hover:bg-rose-500/5 hover:text-rose-600' },
            { id: 'vacancies', label: 'Vacancies', icon: Briefcase, desc: 'Hiring & Openings', color: 'hover:border-purple-500/40 hover:bg-purple-500/5 hover:text-purple-600' },
            { id: 'org-chart', label: 'Org Chart', icon: GitBranch, desc: 'Full Hierarchy', color: 'hover:border-sky-500/40 hover:bg-sky-500/5 hover:text-sky-600' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={cn(
                "flex flex-col items-center justify-center p-3.5 rounded-xl border border-border/50 bg-background/60 backdrop-blur-md transition-all duration-200 text-center group cursor-pointer hover:-translate-y-0.5 hover:shadow-md",
                item.color
              )}
            >
              <div className="p-2 rounded-xl bg-muted/60 mb-2 group-hover:scale-110 transition-transform duration-200">
                <item.icon className="w-5 h-5 text-muted-foreground group-hover:text-inherit transition-colors" />
              </div>
              <span className="text-xs font-bold tracking-tight">{item.label}</span>
              <span className="text-[10px] text-muted-foreground mt-0.5">{item.desc}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recruitment Pipeline — live vacancies */}
        <Card className="lg:col-span-3 border border-border/80 shadow-sm bg-card">
          <CardHeader className="flex flex-row items-center justify-between">
            <div className="cursor-pointer" onClick={() => onNavigate('vacancies')}>
              <CardTitle className="hover:text-primary transition-colors">Open Vacancies</CardTitle>
              <CardDescription>Live hiring positions across departments</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={fetchOverviewData}>
                <RefreshCw className="w-3.5 h-3.5" />
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onNavigate('vacancies')}>
                View All <ArrowRight className="w-3.5 h-3.5 ml-1" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {loadingVacancies ? (
              <div className="space-y-4">
                {[1,2,3].map(i => <div key={i} className="h-12 bg-muted rounded-lg animate-pulse" />)}
              </div>
            ) : vacancies.length === 0 ? (
              <button
                className="w-full text-center py-10 text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => onNavigate('vacancies')}
              >
                <Briefcase className="w-8 h-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm">No open vacancies — click to add one</p>
              </button>
            ) : (
              <div className="space-y-5">
                {vacancies.slice(0, 5).map(v => (
                  <VacancyItem key={v.id} vacancy={v} onClick={() => onNavigate('vacancies')} />
                ))}
                {vacancies.length > 5 && (
                  <button
                    className="w-full text-xs text-primary hover:underline text-center"
                    onClick={() => onNavigate('vacancies')}
                  >
                    +{vacancies.length - 5} more vacancies — view all
                  </button>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right column */}
        <div className="space-y-6">
          <Card className="border border-border/80 shadow-sm bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-base cursor-pointer hover:text-primary transition-colors" onClick={() => onNavigate('leaves')}>
                Leave Summary
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {[
                  { label: 'Pending Requests', value: metrics.pendingLeaves ?? pendingLeaves.length, color: 'bg-yellow-500', tab: 'leaves' },
                  { label: 'Present Today', value: metrics.presentToday ?? '—', color: 'bg-green-500', tab: 'attendance' },
                  { label: 'On Leave', value: metrics.onLeave ?? 0, color: 'bg-blue-500', tab: 'leaves' },
                  { label: 'Total Absent', value: metrics.absentToday ?? 0, color: 'bg-red-500', tab: 'attendance' },
                ].map(item => (
                  <button
                    key={item.label}
                    className="w-full flex items-center gap-3 p-1.5 rounded-lg hover:bg-muted/50 transition-colors text-left"
                    onClick={() => onNavigate(item.tab)}
                  >
                    <div className={cn('w-2 h-2 rounded-full shrink-0', item.color)} />
                    <span className="text-sm text-muted-foreground flex-1">{item.label}</span>
                    <span className="text-sm font-bold">{item.value}</span>
                    <ArrowRight className="w-3 h-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="border-none shadow-lg bg-success text-success-foreground">
            <CardContent className="pt-6">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-white/20">
                  <Award className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Employee of the Month</h4>
                  <p className="text-xs text-white/80 mt-0.5">Recognizing excellence in your team.</p>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between">
                <div className="flex -space-x-2">
                  <div className="w-8 h-8 rounded-full border-2 border-white bg-slate-200" />
                  <div className="w-8 h-8 rounded-full border-2 border-white bg-slate-300" />
                  <div className="w-8 h-8 rounded-full border-2 border-white bg-slate-400" />
                </div>
                <Button
                  variant="ghost"
                  className="h-8 text-xs font-bold text-white hover:bg-white/10 p-0"
                  onClick={() => onNavigate('employees')}
                >
                  Nominate <ArrowRight className="w-3 h-3 ml-2" />
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Pending Leave Approvals — live data */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle
            className="text-lg cursor-pointer hover:text-primary transition-colors"
            onClick={() => onNavigate('leaves')}
          >
            Pending Leave Approvals
          </CardTitle>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-xs">{pendingLeaves.length} pending</Badge>
            {pendingLeaves.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => onNavigate('leaves')}>
                View All <ArrowRight className="w-3.5 h-3.5 ml-1" />
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loadingLeaves ? (
            <div className="space-y-3">
              {[1,2,3].map(i => <div key={i} className="h-14 bg-muted rounded-xl animate-pulse" />)}
            </div>
          ) : pendingLeaves.length === 0 ? (
            <button
              className="w-full text-center py-8 text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => onNavigate('leaves')}
            >
              <CheckCircle2 className="w-8 h-8 mx-auto mb-2 opacity-30" />
              <p className="text-sm">No pending leave requests — click to view all leaves</p>
            </button>
          ) : (
            <div className="space-y-3">
              {pendingLeaves.slice(0, 5).map(leave => (
                <LiveLeaveItem key={leave.id} leave={leave} onRefresh={fetchOverviewData} onViewAll={() => onNavigate('leaves')} />
              ))}
              {pendingLeaves.length > 5 && (
                <button
                  className="w-full text-xs text-primary hover:underline text-center py-1"
                  onClick={() => onNavigate('leaves')}
                >
                  +{pendingLeaves.length - 5} more pending — view all
                </button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function HRMetricCard({ title, value, icon, subtext, color, onClick }: any) {
  const colorMap: any = {
    primary: {
      bg: "bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground",
      glow: "stat-glow-indigo",
      border: "group-hover:border-primary/40",
    },
    info: {
      bg: "bg-sky-500/10 text-sky-600 dark:text-sky-400 group-hover:bg-sky-600 group-hover:text-white",
      glow: "stat-glow-cyan",
      border: "group-hover:border-sky-500/40",
    },
    warning: {
      bg: "bg-amber-500/10 text-amber-600 dark:text-amber-400 group-hover:bg-amber-600 group-hover:text-white",
      glow: "stat-glow-amber",
      border: "group-hover:border-amber-500/40",
    },
    success: {
      bg: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 group-hover:bg-emerald-600 group-hover:text-white",
      glow: "stat-glow-emerald",
      border: "group-hover:border-emerald-500/40",
    },
  };

  const style = colorMap[color] || colorMap.primary;

  return (
    <Card
      className={cn(
        "group relative overflow-hidden transition-all duration-300 cursor-pointer rounded-2xl border border-border/80 bg-card shadow-sm hover:-translate-y-1 hover:shadow-md hover:border-primary/35",
        style.glow,
        style.border
      )}
      onClick={onClick}
    >
      <CardContent className="p-5 sm:p-6">
        <div className="flex items-center justify-between mb-3.5">
          <div className={cn("p-3 rounded-2xl transition-all duration-300 shadow-xs border border-border/40", style.bg)}>
            <div className="w-5 h-5 transition-transform duration-300 group-hover:scale-110 flex items-center justify-center">
              {icon}
            </div>
          </div>
          <div className="p-1 rounded-lg text-muted-foreground/40 group-hover:text-primary group-hover:bg-primary/10 transition-colors">
            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider group-hover:text-foreground/70 transition-colors">
            {title}
          </p>
          <div className="flex items-baseline gap-2">
            <p className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground font-feature-settings-tnum">
              {value}
            </p>
          </div>
          <p className="text-[11px] text-muted-foreground group-hover:text-foreground/60 transition-colors truncate pt-0.5">
            {subtext}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

const STAGE_PROGRESS: Record<string, number> = {
  open: 5,
  shortlisting: 20,
  interviewing: 50,
  'technical review': 65,
  'offer extended': 90,
  closed: 100,
};

function VacancyItem({ vacancy, onClick }: { vacancy: any; onClick?: () => void }) {
  const stage = vacancy.stage || vacancy.status || 'open';
  const progress = STAGE_PROGRESS[stage.toLowerCase()] ?? 10;
  const deptName = vacancy.department?.name || (typeof vacancy.departmentId === 'object' ? vacancy.departmentId?.name : 'General');
  const filled = vacancy.filled ?? 0;
  const total = vacancy.count ?? vacancy.positions ?? 1;
  const title = vacancy.designation || vacancy.title || 'Open Position';

  return (
    <div className="space-y-2 cursor-pointer group" onClick={onClick}>
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          <h5 className="text-sm font-bold truncate group-hover:text-primary transition-colors">{title}</h5>
          <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-widest">
            {deptName} • {Math.max(0, total - filled)} position{total - filled !== 1 ? 's' : ''} open
          </p>
        </div>
        <Badge variant="outline" className="text-[10px] bg-muted py-0.5 font-bold uppercase capitalize shrink-0 ml-2">
          {stage}
        </Badge>
      </div>
      <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
        <div className="h-full bg-primary rounded-full transition-all duration-1000" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

function LiveLeaveItem({ leave, onRefresh, onViewAll }: { leave: any; onRefresh: () => void; onViewAll?: () => void }) {
  const [acting, setActing] = useState(false);

  const handleQuickAction = async (action: 'approve' | 'reject') => {
    setActing(true);
    try {
      await api.patch(`/hr/leaves/${leave.id}/dept-approve`, { action, remarks: action === 'approve' ? 'Approved from overview' : 'Rejected from overview' });
      toast.success(action === 'approve' ? 'Leave approved' : 'Leave rejected');
      onRefresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Action failed');
    } finally {
      setActing(false);
    }
  };

  const name = leave.employeeId?.name || 'Employee';
  const type = leave.type ? leave.type.charAt(0).toUpperCase() + leave.type.slice(1) + ' Leave' : 'Leave';
  const start = new Date(leave.startDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const end = new Date(leave.endDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const dateStr = start === end ? start : `${start} – ${end}`;

  return (
    <div
      className="flex items-center justify-between p-2 rounded-xl border border-transparent hover:border-border hover:bg-muted/30 transition-all group cursor-pointer"
      onClick={onViewAll}
    >
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-full bg-slate-200 flex items-center justify-center text-xs font-bold text-slate-600">
          {(name || '?').charAt(0).toUpperCase()}
        </div>
        <div>
          <p className="text-sm font-bold group-hover:text-primary transition-colors">{name}</p>
          <p className="text-[11px] text-muted-foreground">{type} • {dateStr}</p>
        </div>
      </div>
      <div className="flex items-center gap-1">
        <Badge className="text-[10px] py-0.5 uppercase font-bold bg-warning/10 text-warning">Pending</Badge>
        <Button
          variant="ghost" size="icon-sm"
          className="opacity-0 group-hover:opacity-100 h-7 w-7 text-green-600 hover:bg-green-50"
          disabled={acting}
          onClick={(e) => { e.stopPropagation(); handleQuickAction('approve'); }}
          title="Quick approve"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost" size="icon-sm"
          className="opacity-0 group-hover:opacity-100 h-7 w-7 text-red-500 hover:bg-red-50"
          disabled={acting}
          onClick={(e) => { e.stopPropagation(); handleQuickAction('reject'); }}
          title="Quick reject"
        >
          <XCircle className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}
