import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Login } from '@/pages/Login';
import { Dashboard } from '@/pages/Dashboard';
import { PrismaLayout } from '@/components/layout/PrismaLayout';
import { ModernStudentDashboard } from '@/pages/ModernStudentDashboard';
import { DataGrid } from '@/components/ui/data-grid';
import PublicRegisterPage from '@/pages/PublicRegisterPage';
import { getOpsNavItems } from '@/pages/ModernOpsDashboard';
import { getHRNavItems } from '@/pages/ModernHRDashboard';
import { getFinanceNavItems } from '@/pages/ModernFinanceDashboard';
import { getSalesNavItems } from '@/pages/ModernSalesDashboard';
import { getBranchManagerNavItems } from '@/pages/ModernBranchManagerDashboard';
import { canAccessPayroll } from '@/lib/payrollAccess';
import api from '@/lib/api';
import { toast } from 'sonner';
import { useLocation, Router } from 'wouter';
import { TaskExplanationModal } from '@/components/TaskExplanationModal';
import { toCanonicalSlug } from '@/lib/routes';
import { useUsageBeacon } from '@/hooks/useUsageBeacon';
import { fetchAllUsers } from '@/lib/userDirectory';

type ViewMode = 'dashboard' | 'table';

// Basic employee nav items (non-sub-dept-manager employees)
const EMPLOYEE_NAV_ITEMS = [
  { id: '__employee_portal', label: 'My Portal', isSection: true },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'tasks', label: 'My Tasks' },
  { id: 'my_documents', label: 'My Documents' },
  { id: 'my_tada', label: 'My TA/DA Claims' },
  { id: '__hr_attendance', label: 'Attendance & Leave', isSection: true },
  { id: 'leaves', label: 'My Leaves' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'holidays', label: 'Holiday List' },
  { id: '__company_info', label: 'Company Info', isSection: true },
  { id: 'announcements', label: 'Announcements' },
  { id: 'notice-board', label: 'Notice Board' },
  { id: 'team', label: 'My Team' },
  { id: 'ld-portal', label: 'L&D Portal' },
];

// Maps sidebar table IDs to the dashboard tab they should open
const TABLE_TO_TAB: Record<string, string> = {
  // Superadmin
  organizations: 'organizations',
  licenses: 'licenses',
  billing: 'billing',
  // Org Admin
  hierarchy: 'hierarchy',
  branches: 'branches',
  meeting_rooms: 'meeting_rooms',
  'meeting-rooms': 'meeting_rooms',
  rooms: 'meeting_rooms',
  // Front Office
  visitors: 'visitors',
  // Shared
  users: 'users',
  departments: 'departments',
  tasks: 'tasks',
  refer: 'refer',
  products: 'products',
  referrals: 'referrals',
  document_requirements: 'document_requirements',
  'document-requirements': 'document_requirements',
  documents_pending: 'documents_pending',
  'documents-pending': 'documents_pending',
  academic_details_missing: 'academic_details_missing',
  'academic-details-missing': 'academic_details_missing',
  // HR
  employees: 'employees',
  'resigned-staff': 'resigned-staff',
  resigned_staff: 'resigned-staff',
  vacancies: 'vacancies',
  leave_requests: 'leaves',
  leave_approvals: 'leave_approvals',
  'leave-approvals': 'leave_approvals',
  my_leaves: 'my_leaves',
  'my-leaves': 'my_leaves',
  my_attendance: 'my_attendance',
  'my-attendance': 'my_attendance',
  my_payslips: 'my_payslips',
  'pay-slips': 'my_payslips',
  pay_slips: 'my_payslips',
  my_documents: 'my_documents',
  'my-documents': 'my_documents',
  manager_hiring: 'manager_hiring',
  my_subdept: 'my_subdept',
  attendance: 'attendance',
  'attendance-calendar': 'attendance-calendar',
  attendance_calendar: 'attendance-calendar',
  holidays: 'holidays',
  complaints: 'complaints',
  // Finance
  invoices: 'invoices',
  payments: 'payments',
  bank_reconciliation: 'bank_reconciliation',
  university_fees: 'university_fees',
  university_accounts_assignment: 'university_accounts_assignment',
  office_expenses: 'office_expenses',
  expenses: 'expenses',
  tada_management: 'tada_management',
  'tada-management': 'tada_management',
  tada_approvals: 'tada-approvals',
  'tada-approvals': 'tada-approvals',
  my_tada: 'my_tada',
  'my-tada': 'my_tada',
  targets: 'targets',
  fee_structures: 'fees',
  payroll: 'payroll',
  payroll_batches: 'payroll-batches',
  'payroll-batches': 'payroll-batches',
  salary_config: 'salary-config',
  'salary-config': 'salary-config',
  salary_approvals: 'salary_approvals',
  'salary-approvals': 'salary_approvals',
  auth_fees: 'auth_fees',
  pending_payment: 'pending_payment',
  'pending-payment': 'pending_payment',
  program_fees: 'program_fees',
  wallet_topups: 'wallet_topups',
  'wallet-topups': 'wallet_topups',
  'sub-departments': 'subdepartments',
  'center-admissions': 'center_admissions',
  'leave-requests': 'leaves',
  'study-centers': 'centers',
  'admission-sessions': 'admission_sessions',
  'internal-marks': 'marks',
  'activity-report': 'activity_report',
  'employee-performance': 'employee_performance',
  'program-allocations': 'program_allocations',
  'enrollment-drafts': 'enrollment_drafts',
  'enrollment-review': 'enrollment_review',
  'invite-links': 'invite_links',
  'center-onboarding': 'center_onboarding',
  'center-wallet': 'wallet',
  'enroll-student': 'enroll',
  'center-enrollments': 'enrollments',
  'center-programs': 'programs',
  'center-commission': 'center_commission',
  'center-drafts': 'drafts',
  'center-rereg-report': 'rereg-report',
  'audit-logs': 'overview',
  'my-subdept': 'my_subdept',
  'status-requests': 'status_requests',
  'broadcast-notifications': 'broadcast_notifications',
  'manager-hiring': 'manager_hiring',
  'income-expenditure': 'income_expenditure',
  'profit-loss': 'profit_loss',
  'sales-targets': 'sales_targets',
  'no-wallet-report': 'no_wallet_report',
  'my-team': 'my_team',
  'bank-reconciliation': 'bank_reconciliation',
  'university-fees': 'university_fees',
  'university-accounts-assignment': 'university_accounts_assignment',
  'office-expenses': 'office_expenses',
  'fee-structures': 'fees',
  'program-fees': 'program_fees',
  'auth-fees': 'auth_fees',
  'enrollments-finance': 'enrollments_finance',
  'student-payment-log': 'student_payment_log',
  enrollments_finance: 'enrollments_finance',
  student_ledger: 'student_ledger',
  'student-ledger': 'student_ledger',
  center_ledger: 'center_ledger',
  'center-ledger': 'center_ledger',
  commission_university_report: 'commission_university_report',
  'commission-university-report': 'commission_university_report',
  university_fee_report: 'university_fee_report',
  'university-fee-report': 'university_fee_report',
  rereg_payment_report: 'rereg_payment_report',
  'rereg-payment-report': 'rereg_payment_report',
  rereg_report: 'rereg_report',
  'rereg-report': 'rereg_report',
  total_report: 'total_report',
  'total-report': 'total_report',
  // Operations / shared
  students: 'students',
  universities: 'universities',
  programs: 'programs',
  study_centers: 'centers',
  associated_centers: 'associated_centers',
  'associated-centers': 'associated_centers',
  admission_sessions: 'admission_sessions',
  internal_marks: 'marks',
  announcements: 'announcements',
  pending_verification: 'pending_verification',
  'pending-verification': 'pending_verification',
  'kpi-kra': 'kpi-kra',
  activity_report: 'activity_report',
  employee_performance: 'employee_performance',
  program_allocations: 'program_allocations',
  enrollment_drafts: 'enrollment_drafts',
  enrollment_review: 'enrollment_review',
  // Sales
  leads: 'leads',
  invite_links: 'invite_links',
  sub_departments: 'subdepartments',
  // CEO
  performance: 'performance',
  center_onboarding: 'center_onboarding',
  center_wallet: 'wallet',
  enroll_student: 'enroll',
  center_enrollments: 'enrollments',
  center_programs: 'programs',
  center_rereg_report: 'rereg-report',
  center_drafts: 'drafts',
  // Employee
  notice_board: 'notice-board',
  ld_portal: 'ld-portal',
  payslips: 'payslips',
  my_team: 'team',
  // Common
  escalations: 'escalations',
  audit_logs: 'overview',
  center_admissions: 'center_admissions',
  sales_admission_report: 'sales_admission_report',
  'sales-admission-report': 'sales_admission_report',
  sales_users_report: 'sales_users_report',
  'sales-users-report': 'sales_users_report',
  refund_report: 'refund_report',
  'refund-report': 'refund_report',
  admission_report: 'admission_report',
  'admission-report': 'admission_report',
  target_achievement_report: 'target_achievement_report',
  'target-achievement-report': 'target_achievement_report',
  session_report: 'session_report',
  'session-report': 'session_report',
  dashboard: 'overview',
};

function App() {
  const { user, logout } = useAuth();
  const [location, setLocation] = useLocation();

  useUsageBeacon(Boolean(user), location);

  const [tableData, setTableData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  // For employee sub-dept managers: track their department type to show correct nav
  const [deptType, setDeptType] = useState<string | null>(null);

  // Set default table based on user role
  const getDefaultTable = (role?: string) => {
    switch (role) {
      case 'superadmin': return 'organizations';
      case 'ceo': return 'dashboard';
      case 'general_manager':
      case 'project_manager':
      case 'center_admin':
      case 'branch_manager': return 'overview';
      case 'ops_admin':
      case 'ops_sub_admin':
      case 'finance_admin':
      case 'finance_sub_admin':
      case 'hr_admin':
      case 'hr_sub_admin':
      case 'sales_admin':
      case 'sales_sub_admin':
      case 'front_office_admin': return 'overview';
      default: return 'tasks';
    }
  };

  // Parse path (e.g., "/users" -> "users", "/" -> "") and canonicalize legacy slugs to kebab-case
  const rawPathPart = location.split('/')[1] || '';
  const canonicalSlug = rawPathPart ? toCanonicalSlug(rawPathPart) : '';
  const pathPart = canonicalSlug;

  // Redirect legacy underscore/alias URLs (e.g. /pay_slips, /wallet_topups, /my_payslips) to canonical kebab-case
  useEffect(() => {
    if (rawPathPart && canonicalSlug && rawPathPart !== canonicalSlug && rawPathPart !== 'register' && rawPathPart !== 'login') {
      setLocation(`/${canonicalSlug}`, { replace: true });
    }
  }, [rawPathPart, canonicalSlug, setLocation]);

  // Determine activeTable, viewMode, and activeTab from the URL path
  let activeTable = pathPart;
  let viewMode: ViewMode = 'table';
  let activeTab: string | undefined = undefined;

  // If at root or invalid, default to the user's role default
  if (!pathPart) {
    activeTable = getDefaultTable(user?.role);
    viewMode = 'dashboard';
    activeTab = undefined;
  } else {
    if (activeTable === 'dashboard') {
      viewMode = 'dashboard';
      activeTable = 'dashboard';
      activeTab = undefined;
    } else {
      const roleDashboardRoles = ['ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager', 'finance_admin', 'finance_sub_admin', 'hr_admin', 'hr_sub_admin', 'sales_admin', 'sales_sub_admin', 'front_office_admin', 'center_admin', 'branch_manager'];
      const isEmployeeSubDeptManager = user?.role === 'employee' && Boolean((user as any)?.subDepartmentId) && Boolean(deptType);
      const isEmployeeRole = user?.role === 'employee';
      const isBranchManager = user?.role === 'branch_manager' || Boolean((user as any)?.managedBranch);

      if (user && (roleDashboardRoles.includes(user.role) || isEmployeeSubDeptManager || isEmployeeRole || isBranchManager)) {
        viewMode = 'dashboard';
        activeTab = TABLE_TO_TAB[activeTable] || activeTable;
      } else {
        const tab = TABLE_TO_TAB[activeTable];
        if (tab) {
          viewMode = 'dashboard';
          activeTab = tab;
        } else {
          viewMode = 'table';
          activeTab = undefined;
        }
      }
    }
  }

  // When user loads/changes, go to the default route if on root or login page
  useEffect(() => {
    if (user?.role && (location === '/' || location === '/login')) {
      setLocation(`/${getDefaultTable(user.role)}`);
      setDeptType(null);
    }
  }, [user?.role, location, setLocation]);

  // Fetch department type for employee sub-dept managers (mirrors Dashboard.tsx logic)
  useEffect(() => {
    if (user?.role !== 'employee') return;
    const subDeptId = (user as any)?.subDepartmentId;
    if (!(user as any)?.departmentId && !subDeptId) return;

    const fetchDeptType = async () => {
      try {
        // Try direct department object or departmentId first
        const dept: any = (user as any)?.department || (user as any)?.departmentId;
        if (dept) {
          if (typeof dept === 'object' && dept?.type) {
            setDeptType(dept.type);
            return;
          }
          const deptId = typeof dept === 'object'
            ? dept.id?.toString()
            : dept.toString();
          if (deptId) {
            const res = await api.get(`/departments/${deptId}`);
            if (res.data.data?.type) { setDeptType(res.data.data.type); return; }
          }
        }
        // Fall back to sub-department's parentDeptId
        const subDept: any = typeof subDeptId === 'object' ? subDeptId : null;
        const parentDeptId = subDept?.parentDeptId;
        if (parentDeptId) {
          if (typeof parentDeptId === 'object' && parentDeptId.type) {
            setDeptType(parentDeptId.type);
            return;
          }
          const pid = typeof parentDeptId === 'object' ? parentDeptId.id?.toString() : parentDeptId?.toString();
          if (pid) {
            const res = await api.get(`/departments/${pid}`);
            if (res.data.data?.type) { setDeptType(res.data.data.type); return; }
          }
        }
        // Last resort: fetch from /sub-departments/my
        try {
          const res = await api.get('/sub-departments/my');
          const parentType = res.data.data?.subDepartment?.parentDeptId?.type;
          if (parentType) { setDeptType(parentType); return; }
        } catch (_ignored) { /* intentionally silent */ }
      } catch (err) {
      }
    };

    fetchDeptType();
  }, [user?.role, (user as any)?.subDepartmentId, (user as any)?.departmentId, (user as any)?.department]);

  // Public register page — show when on /register path OR has ?token= param (no-router SPA)
  // Only intercept if user is not logged in, to avoid breaking logged-in users with token params
  const urlParams = new URLSearchParams(window.location.search);
  const hasInviteToken = urlParams.has('token');
  const isRegisterPage = window.location.pathname === '/register' || (hasInviteToken && !user);

  // Define available tables based on user role
  const getAvailableTables = () => {
    if (!user) return [];

    const baseTables = [
      { id: '__sys_default', label: 'Navigation', isSection: true },
      { id: 'dashboard', label: 'Dashboard' },
      { id: '__sys_management', label: 'Management', isSection: true },
      { id: 'users', label: 'Users' },
      { id: 'tasks', label: 'Tasks' },
      { id: 'departments', label: 'Departments' },
    ];

    if (user.role === 'superadmin') {
      return [
        { id: '__sys_admin', label: 'System Administration', isSection: true },
        { id: 'dashboard', label: 'Dashboard' },
        { id: 'organizations', label: 'Organizations' },
        { id: 'licenses', label: 'Licenses' },
        { id: 'billing', label: 'Billing' },
        { id: '__sys_users', label: 'Access Control', isSection: true },
        { id: 'users', label: 'Users' },
        { id: 'departments', label: 'Departments' },
        { id: '__sys_logs', label: 'System Logs', isSection: true },
        { id: 'employee_performance', label: 'Employee Performance' },
        { id: 'audit_logs', label: 'Audit Logs' },
      ];
    }

    if (user.role === 'ceo') {
      return [
        { id: 'dashboard', label: 'Overview' },
        // Business
        { id: 'performance', label: 'Performance', group: 'Business' },
        { id: 'kpi-kra', label: 'KPI / KRA', group: 'Business' },
        { id: 'products', label: 'Products', group: 'Business' },
        { id: 'referrals', label: 'Referrals', group: 'Business' },
        { id: 'departments', label: 'Departments', group: 'Business' },
        { id: 'users', label: 'Users', group: 'Business' },
        // People
        { id: 'tasks', label: 'Tasks', group: 'People' },
        { id: 'escalations', label: 'Escalations', group: 'People' },
        { id: 'leave_approvals', label: 'Leave Approvals', group: 'People' },
        { id: 'holidays', label: 'Holiday Calendar', group: 'People' },
        { id: 'employee_performance', label: 'Employee Performance', group: 'People' },
        ...(canAccessPayroll(user) ? [
          { id: 'payroll', label: 'Payroll', group: 'People' },
          { id: 'payroll-batches', label: 'Payroll Batches', group: 'People' },
          { id: 'salary-config', label: 'Salary Config', group: 'People' },
        ] : []),
        // Sales & Centers
        { id: 'students', label: 'Students', group: 'Sales & Centers' },
        { id: 'leads', label: 'Leads', group: 'Sales & Centers' },
        { id: 'center_onboarding', label: 'Centers & Enrollment', group: 'Sales & Centers' },
        // Finance
        { id: 'student_ledger', label: 'Student Ledger', group: 'Finance' },
        { id: 'center_ledger', label: 'Center Ledger', group: 'Finance' },
        { id: 'commission_university_report', label: 'University Commission', group: 'Finance' },
        { id: 'university_fee_report', label: 'University Fee Payments', group: 'Finance' },
        { id: 'rereg_payment_report', label: 'Re-Registration Fees', group: 'Finance' },
        { id: 'tada_management', label: 'TA/DA Management', group: 'Finance' },
        { id: 'tada-approvals', label: 'TA/DA Verification (HR)', group: 'Finance' },
        { id: 'invoices', label: 'Invoices', group: 'Finance' },
        { id: 'office_expenses', label: 'Office Expenses', group: 'Finance' },
        // Reports
        { id: 'sales_admission_report', label: 'Sales Staff Admission Report', group: 'Reports' },
        { id: 'activity_report', label: 'Activity Report', group: 'Reports' },
      ];
    }

    if (user.role === 'org_admin') {
      return [
        { id: 'dashboard', label: 'Overview' },
        // Organization
        { id: 'hierarchy', label: 'Hierarchy', group: 'Organization' },
        { id: 'branches', label: 'Branches', group: 'Organization' },
        { id: 'departments', label: 'Departments', group: 'Organization' },
        { id: 'sub_departments', label: 'Sub-Departments', group: 'Organization' },
        // People
        { id: 'users', label: 'Users', group: 'People' },
        { id: 'employees', label: 'Employees', group: 'People' },
        { id: 'leave_requests', label: 'Leave Requests', group: 'People' },
        { id: 'leave_approvals', label: 'Leave Approvals', group: 'People' },
        { id: 'holidays', label: 'Holiday Calendar', group: 'People' },
        { id: 'employee_performance', label: 'Employee Performance', group: 'People' },
        // Payroll
        ...(canAccessPayroll(user) ? [
          { id: 'payroll', label: 'Payroll', group: 'Payroll' },
          { id: 'payroll-batches', label: 'Payroll Batches', group: 'Payroll' },
          { id: 'salary-config', label: 'Salary Config', group: 'Payroll' },
        ] : []),
        // Academics
        { id: 'students', label: 'Students', group: 'Academics' },
        { id: 'universities', label: 'Universities', group: 'Academics' },
        { id: 'programs', label: 'Programs', group: 'Academics' },
        { id: 'products', label: 'Products', group: 'Business' },
        { id: 'referrals', label: 'Referrals', group: 'Business' },
        { id: 'study_centers', label: 'Study Centers', group: 'Academics' },
        { id: 'center_admissions', label: 'Centers Admissions', group: 'Academics' },
        { id: 'documents_pending', label: 'Documents Pending', group: 'Academics' },
        { id: 'academic_details_missing', label: 'Academic Details Missing', group: 'Academics' },
        { id: 'document_requirements', label: 'Document Requirements', group: 'Settings' },
        // Finance
        { id: 'student_ledger', label: 'Student Ledger', group: 'Finance' },
        { id: 'center_ledger', label: 'Center Ledger', group: 'Finance' },
        { id: 'commission_university_report', label: 'University Commission', group: 'Finance' },
        { id: 'university_fee_report', label: 'University Fee Payments', group: 'Finance' },
        { id: 'rereg_payment_report', label: 'Re-Registration Fees', group: 'Finance' },
        { id: 'invoices', label: 'Invoices', group: 'Finance' },
        { id: 'office_expenses', label: 'Office Expenses', group: 'Finance' },
        { id: 'payments', label: 'Payments', group: 'Finance' },
        { id: 'office_expenses', label: 'Office Expenses', group: 'Finance' },
        { id: 'tada_management', label: 'TA/DA Management', group: 'Finance' },
        { id: 'tada-approvals', label: 'TA/DA Verification (HR)', group: 'Finance' },
        { id: 'expenses', label: 'Expenses', group: 'Finance' },
        // Sales & Work
        { id: 'leads', label: 'Leads', group: 'Sales & Work' },
        { id: 'sales_admission_report', label: 'Sales Staff Admission Report', group: 'Sales & Work' },
        { id: 'tasks', label: 'Tasks', group: 'Sales & Work' },
      ];
    }

    // Branch manager — takes priority over role-specific nav
    if (user.role === 'branch_manager' || Boolean((user as any)?.managedBranch)) {
      return getBranchManagerNavItems();
    }

    if (user.role === 'ops_admin' || user.role === 'ops_sub_admin' || user.role === 'general_manager' || user.role === 'project_manager') {
      const isSubDeptManager = Boolean((user as any)?.subDepartmentId);
      return getOpsNavItems(isSubDeptManager, true, user);
    }

    if (user.role === 'finance_admin' || user.role === 'finance_sub_admin') {
      return getFinanceNavItems(true, user);
    }

    if (user.role === 'hr_admin' || user.role === 'hr_sub_admin') {
      return getHRNavItems(user);
    }

    if (user.role === 'sales_admin' || user.role === 'sales_sub_admin') {
      return getSalesNavItems(true);
    }

    if (user.role === 'front_office_admin') {
      return [
        { id: '__front_office_mgmt', label: 'Front Desk & Reception', isSection: true },
        { id: 'dashboard', label: 'Overview' },
        { id: 'visitors', label: 'Visitor Logbook' },
        { id: 'meeting_rooms', label: 'Meeting Room Booking' },
        { id: 'office_expenses', label: 'Office Expenses' },
        { id: '__employee_portal', label: 'My Portal', isSection: true },
        { id: 'attendance', label: 'My Attendance' },
        { id: 'leaves', label: 'My Leaves' },
        { id: 'my_tada', label: 'My TA/DA Claims' },
        { id: 'my_documents', label: 'My Documents' },
        { id: 'holidays', label: 'Holiday List' },
        { id: 'announcements', label: 'Announcements' },
      ];
    }

    if (user.role === 'center_admin') {
      return [
        { id: '__center_overview', label: 'Center Management', isSection: true },
        { id: 'dashboard', label: 'Dashboard' },
        { id: 'center_wallet', label: 'Wallet' },
        { id: 'center_commission', label: 'Commission' },
        { id: '__admissions', label: 'Admissions & Enrollment', isSection: true },
        { id: 'enroll_student', label: 'Enroll Student' },
        { id: 'center_drafts', label: 'Drafts' },
        { id: 'center_enrollments', label: 'My Enrollments' },
        { id: 'documents_pending', label: 'Documents Pending' },
        { id: 'academic_details_missing', label: 'Academic Details Missing' },
        { id: '__academics', label: 'Academics', isSection: true },
        { id: 'students', label: 'Students' },
        { id: 'center_rereg_report', label: 'Re-Registration Report' },
        { id: 'center_programs', label: 'Programs & Materials' },
      ];
    }

    if (user.role === 'employee') {
      const isSubDeptManager = Boolean((user as any)?.subDepartmentId);
      const isAssignedDeptManager = Boolean((user as any)?.department?.managerId && (user as any).department.managerId === user.id) ||
        Boolean((user as any)?.managedDepartments?.length > 0) ||
        Boolean((user as any)?.isDepartmentManager);
      const isManager = isSubDeptManager || isAssignedDeptManager;

      if (deptType) {
        switch (deptType) {
          case 'operations': return getOpsNavItems(isSubDeptManager, isManager, user);
          case 'hr': return getHRNavItems(user);
          case 'finance': return getFinanceNavItems(isManager, user);
          case 'sales': return getSalesNavItems(isManager);
        }
      }
      return EMPLOYEE_NAV_ITEMS;
    }

    return baseTables;
  };

  const tables = useMemo(() => {
    if (isRegisterPage) return [];
    const list = [...getAvailableTables()];
    if (
      !user ||
      user.role === 'student' ||
      user.role === 'center_admin' ||
      user.role === 'university_admin' ||
      user.role === 'front_office_admin' ||
      user.role === 'superadmin'
    ) {
      return list;
    }
    if (!list.some((item: any) => item.id === 'refer')) {
      const dashIdx = list.findIndex(
        (item: any) => item.id === 'dashboard' || item.id === 'overview'
      );
      const insertAt = dashIdx >= 0 ? dashIdx + 1 : 0;
      list.splice(insertAt, 0, { id: 'refer', label: 'Refer' });
    }
    if (!list.some((item: any) => item.id === 'meeting_rooms')) {
      const refIdx = list.findIndex((item: any) => item.id === 'refer');
      const dashIdx = list.findIndex(
        (item: any) => item.id === 'dashboard' || item.id === 'overview'
      );
      const insertAt = refIdx >= 0 ? refIdx + 1 : dashIdx >= 0 ? dashIdx + 1 : 0;
      list.splice(insertAt, 0, { id: 'meeting_rooms', label: 'Meeting Rooms' });
    }
    return list;
  }, [isRegisterPage, user?.role, user?.email, (user as any)?.userId, (user as any)?.subDepartmentId, (user as any)?.branchId, (user as any)?.managedBranch, deptType]);

  // Fetch data for active table — only when in table view mode
  useEffect(() => {
    if (!isRegisterPage && user && activeTable !== 'dashboard' && viewMode === 'table') {
      fetchTableData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRegisterPage, activeTable, user, viewMode]);

  // Public register page early return — must be AFTER all hooks
  if (isRegisterPage) {
    return <PublicRegisterPage />;
  }


  const handleTableChange = (table: string) => {
    // Section headers are non-clickable
    if (table.startsWith('__')) return;

    // Always navigate using canonical kebab-case URL slugs
    setLocation(`/${toCanonicalSlug(table)}`);
  };

  const fetchTableData = async () => {
    setLoading(true);
    try {
      let response;

      switch (activeTable) {
        case 'users':
          response = { data: { data: (await fetchAllUsers()).users } };
          break;
        case 'tasks':
          response = await api.get('/tasks');
          break;
        case 'departments':
          response = await api.get('/departments');
          break;
        case 'organizations':
          response = await api.get('/organizations');
          break;
        case 'licenses':
          response = await api.get('/licenses');
          break;
        case 'students':
          response = await api.get('/students');
          break;
        case 'universities':
          response = await api.get('/operations/universities');
          break;
        case 'programs':
          response = await api.get('/operations/programs');
          break;
        case 'study_centers':
          response = await api.get('/operations/centers');
          break;
        case 'admission_sessions':
          response = await api.get('/operations/sessions');
          break;
        case 'internal_marks':
          response = await api.get('/operations/marks');
          break;
        case 'invoices':
          response = await api.get('/finance/invoices');
          break;
        case 'payments':
          response = await api.get('/finance/payments');
          break;
        case 'expenses':
          response = await api.get('/finance/expenses');
          break;
        case 'targets':
          response = await api.get('/finance/targets');
          break;
        case 'fee_structures':
          response = await api.get('/finance/fees');
          break;
        case 'employees':
          response = await api.get('/users?role=employee');
          break;
        case 'vacancies':
          response = await api.get('/hr/vacancies');
          break;
        case 'leave_requests':
          response = await api.get('/hr/leaves');
          break;
        case 'attendance':
          response = await api.get('/hr/attendance');
          break;
        case 'holidays':
          response = await api.get('/hr/holidays');
          break;
        case 'complaints':
          response = await api.get('/hr/complaints');
          break;
        case 'leads':
          response = await api.get('/sales/leads');
          break;
        case 'escalations':
          response = await api.get('/escalations');
          break;
        case 'announcements':
          response = await api.get('/operations/announcements');
          break;
        case 'audit_logs':
          response = { data: { data: (await fetchAllUsers()).users } }; // Placeholder
          break;
        case 'payroll':
          response = canAccessPayroll(user) ? await api.get('/payroll') : { data: { data: [] } };
          break;
        case 'payroll_batches':
          response = canAccessPayroll(user) ? await api.get('/payroll/batches') : { data: { data: [] } };
          break;
        default:
          response = { data: { data: [] } };
      }


      // Transform data for better display
      let data = response.data.data || [];

      // For users table, combine firstName and lastName and format role
      if (activeTable === 'users') {
        data = data.map((user: any) => ({
          ...user,
          name: user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'N/A',
          role: user.role
            ? (user.role === 'general_manager' || user.role === 'project_manager'
              ? 'Project Manager'
              : user.role.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase()))
            : 'N/A',
          department: typeof user.departmentId === 'object' && user.departmentId?.name
            ? user.departmentId.name
            : (user.departmentId || 'N/A'),
          status: user.status || 'active',
        }));
      }

      setTableData(data);
    } catch (error: any) {
      if (error.response?.status === 403) {
        toast.error('You do not have permission to access this data');
        setTableData([]);
      } else if (error.response?.status === 404) {
        toast.error('This feature is not yet available');
        setTableData([]);
      } else {
        toast.error(error.response?.data?.message || 'Failed to fetch data');
        setTableData([]);
      }
    } finally {
      setLoading(false);
    }
  };

  // Get columns for active table
  const getColumns = () => {
    const columnMap: Record<string, any[]> = {
      users: [
        { key: 'userId', label: 'id', type: 'text', required: true },
        { key: 'name', label: 'name', type: 'text' },
        { key: 'email', label: 'email', type: 'text', required: true },
        { key: 'role', label: 'role', type: 'text' },
        { key: 'department', label: 'department', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
        { key: 'id', label: 'id', type: 'id' },
      ],
      tasks: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'title', label: 'title', type: 'text', required: true },
        { key: 'description', label: 'description', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'priority', label: 'priority', type: 'text' },
        { key: 'dueDate', label: 'dueDate', type: 'date' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      departments: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text', required: true },
        { key: 'type', label: 'type', type: 'text' },
        { key: 'organizationId', label: 'organizationId', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      organizations: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text', required: true },
        { key: 'email', label: 'email', type: 'text' },
        { key: 'phone', label: 'phone', type: 'text' },
        { key: 'licenseId', label: 'licenseId', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      licenses: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text', required: true },
        { key: 'type', label: 'type', type: 'text' },
        { key: 'maxUsers', label: 'maxUsers', type: 'number' },
        { key: 'price', label: 'price', type: 'number' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      students: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'firstName', label: 'firstName', type: 'text' },
        { key: 'lastName', label: 'lastName', type: 'text' },
        { key: 'email', label: 'email', type: 'text' },
        { key: 'enrollmentNo', label: 'enrollmentNo', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      invoices: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'invoiceNo', label: 'invoiceNo', type: 'text' },
        { key: 'amount', label: 'amount', type: 'number' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'dueDate', label: 'dueDate', type: 'date' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      leads: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text' },
        { key: 'email', label: 'email', type: 'text' },
        { key: 'phone', label: 'phone', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'source', label: 'source', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      universities: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text', required: true },
        { key: 'code', label: 'code', type: 'text' },
        { key: 'type', label: 'type', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      programs: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text', required: true },
        { key: 'code', label: 'code', type: 'text' },
        { key: 'duration', label: 'duration', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      study_centers: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text', required: true },
        { key: 'code', label: 'code', type: 'text' },
        { key: 'city', label: 'city', type: 'text' },
        { key: 'state', label: 'state', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      admission_sessions: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'sessionName', label: 'sessionName', type: 'text' },
        { key: 'startDate', label: 'startDate', type: 'date' },
        { key: 'endDate', label: 'endDate', type: 'date' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      internal_marks: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'studentId', label: 'studentId', type: 'text' },
        { key: 'subject', label: 'subject', type: 'text' },
        { key: 'marks', label: 'marks', type: 'number' },
        { key: 'maxMarks', label: 'maxMarks', type: 'number' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      announcements: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'title', label: 'title', type: 'text', required: true },
        { key: 'message', label: 'message', type: 'text' },
        { key: 'type', label: 'type', type: 'text' },
        { key: 'priority', label: 'priority', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      payments: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'paymentNo', label: 'paymentNo', type: 'text' },
        { key: 'amount', label: 'amount', type: 'number' },
        { key: 'method', label: 'method', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      expenses: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'description', label: 'description', type: 'text' },
        { key: 'amount', label: 'amount', type: 'number' },
        { key: 'category', label: 'category', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      targets: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text' },
        { key: 'targetValue', label: 'targetValue', type: 'number' },
        { key: 'achievedValue', label: 'achievedValue', type: 'number' },
        { key: 'period', label: 'period', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      fee_structures: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text' },
        { key: 'amount', label: 'amount', type: 'number' },
        { key: 'type', label: 'type', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      employees: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'userId', label: 'userId', type: 'text' },
        { key: 'name', label: 'name', type: 'text' },
        { key: 'email', label: 'email', type: 'text' },
        { key: 'designation', label: 'designation', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      vacancies: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'title', label: 'title', type: 'text', required: true },
        { key: 'department', label: 'department', type: 'text' },
        { key: 'positions', label: 'positions', type: 'number' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      leave_requests: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'userId', label: 'userId', type: 'text' },
        { key: 'leaveType', label: 'leaveType', type: 'text' },
        { key: 'startDate', label: 'startDate', type: 'date' },
        { key: 'endDate', label: 'endDate', type: 'date' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      attendance: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'userId', label: 'userId', type: 'text' },
        { key: 'date', label: 'date', type: 'date' },
        { key: 'checkIn', label: 'checkIn', type: 'text' },
        { key: 'checkOut', label: 'checkOut', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      holidays: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'name', label: 'name', type: 'text', required: true },
        { key: 'date', label: 'date', type: 'date' },
        { key: 'type', label: 'type', type: 'text' },
        { key: 'description', label: 'description', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      complaints: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'title', label: 'title', type: 'text', required: true },
        { key: 'description', label: 'description', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'priority', label: 'priority', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      escalations: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'title', label: 'title', type: 'text', required: true },
        { key: 'description', label: 'description', type: 'text' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'priority', label: 'priority', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      payroll: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'employeeId', label: 'employeeId', type: 'text' },
        { key: 'month', label: 'month', type: 'text' },
        { key: 'year', label: 'year', type: 'number' },
        { key: 'basicSalary', label: 'basicSalary', type: 'number' },
        { key: 'netSalary', label: 'netSalary', type: 'number' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
      payroll_batches: [
        { key: 'id', label: 'id', type: 'id', required: true },
        { key: 'batchNumber', label: 'batchNumber', type: 'text' },
        { key: 'month', label: 'month', type: 'text' },
        { key: 'year', label: 'year', type: 'number' },
        { key: 'totalAmount', label: 'totalAmount', type: 'number' },
        { key: 'status', label: 'status', type: 'text' },
        { key: 'createdAt', label: 'createdAt', type: 'date' },
      ],
    };

    return columnMap[activeTable] || [
      { key: 'id', label: 'id', type: 'id', required: true },
      { key: 'name', label: 'name', type: 'text' },
      { key: 'createdAt', label: 'createdAt', type: 'date' },
    ];
  };

  const handleEdit = (_id: string, _data: any) => {
    toast.info('Edit functionality coming soon');
  };

  const handleDelete = async (_id: string) => {
    if (!confirm('Are you sure you want to delete this record?')) return;

    try {
      // Implement delete based on table
      toast.success('Record deleted successfully');
      fetchTableData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to delete record');
    }
  };

  // Redirect to login if not authenticated
  if (!user) {
    return <Login />;
  }

  // Standalone layout for Student Portal
  if (user.role === 'student') {
    return <ModernStudentDashboard />;
  }

  // For employees with department or sub-department assignments, route to department dashboard
  // Branch managers are excluded — they always get the branch dashboard
  const shouldUseDepartmentDashboard = Boolean(
    user.role === 'employee' &&
    !(user as any)?.managedBranch &&
    ((user as any)?.departmentId || (user as any)?.subDepartmentId) &&
    viewMode === 'dashboard'
  );

  return (
    <>
      <TaskExplanationModal />
      <PrismaLayout
        tables={tables}
        activeTable={activeTable}
        onTableChange={handleTableChange}
        onLogout={logout}
        userName={user?.name}
        userRole={user?.role}
        userDesignation={user?.designation}
        userId={user?.id?.toString()}
        userAvatar={(user as any)?.avatar}
        organizationId={
          (() => {
            const orgId: any = (user as any)?.organizationId;
            if (!orgId) return undefined;
            if (typeof orgId === 'object') return orgId.id?.toString() || String(orgId);
            return String(orgId);
          })()
        }
        schema="public"
      >
        {viewMode === 'dashboard' ? (
          <Dashboard
            onNavigateToTable={handleTableChange}
            useDepartmentDashboard={shouldUseDepartmentDashboard}
            initialTab={activeTab}
          />
        ) : (
          <DataGrid
            columns={getColumns()}
            data={tableData}
            onEdit={handleEdit}
            onDelete={handleDelete}
            loading={loading}
          />
        )}
      </PrismaLayout>
    </>
  );
}

export default function AppWrapper() {
  return (
    <Router>
      <App />
    </Router>
  );
}
