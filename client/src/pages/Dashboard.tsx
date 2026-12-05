import { useState, useEffect, lazy, Suspense } from 'react';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';

const ModernCEODashboard = lazy(() => import('./ModernCEODashboard').then((m) => ({ default: m.ModernCEODashboard })));
const ModernFinanceDashboard = lazy(() => import('./ModernFinanceDashboard').then((m) => ({ default: m.ModernFinanceDashboard })));
const ModernOpsDashboard = lazy(() => import('./ModernOpsDashboard').then((m) => ({ default: m.ModernOpsDashboard })));
const ModernHRDashboard = lazy(() => import('./ModernHRDashboard').then((m) => ({ default: m.ModernHRDashboard })));
const ModernSalesDashboard = lazy(() => import('./ModernSalesDashboard').then((m) => ({ default: m.ModernSalesDashboard })));
const ModernSuperadminDashboard = lazy(() => import('./ModernSuperadminDashboard').then((m) => ({ default: m.ModernSuperadminDashboard })));
const ModernOrgAdminDashboard = lazy(() => import('./ModernOrgAdminDashboard').then((m) => ({ default: m.ModernOrgAdminDashboard })));
const ModernStudyCenterDashboard = lazy(() => import('./ModernStudyCenterDashboard').then((m) => ({ default: m.ModernStudyCenterDashboard })));
const ModernEmployeeDashboard = lazy(() => import('./ModernEmployeeDashboard').then((m) => ({ default: m.ModernEmployeeDashboard })));
const ModernStaffPortal = lazy(() => import('./ModernStaffPortal').then((m) => ({ default: m.ModernStaffPortal })));
const ModernBranchManagerDashboard = lazy(() => import('./ModernBranchManagerDashboard').then((m) => ({ default: m.ModernBranchManagerDashboard })));
const ModernFrontOfficeDashboard = lazy(() => import('./ModernFrontOfficeDashboard').then((m) => ({ default: m.ModernFrontOfficeDashboard })));
const CenterOnboardingGate = lazy(() => import('@/components/CenterOnboardingGate').then((m) => ({ default: m.CenterOnboardingGate })));

const DashboardFallback = () => (
  <div className="flex items-center justify-center h-64 text-muted-foreground">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
  </div>
);

interface DashboardProps {
  onNavigateToTable?: (table: string) => void;
  useDepartmentDashboard?: boolean;
  initialTab?: string;
}

export function Dashboard({ useDepartmentDashboard, initialTab, onNavigateToTable }: DashboardProps) {
  const { user } = useAuth();
  const [departmentType, setDepartmentType] = useState<string | null>(null);
  const isBranchManager = user?.role === 'branch_manager' || Boolean((user as any)?.managedBranch);
  const [deptLoading, setDeptLoading] = useState(Boolean(useDepartmentDashboard) && !isBranchManager);

  const subDeptId = (user as any)?.subDepartmentId;
  const hasSubDept = Boolean(subDeptId);

  // fetchDepartmentType defined before useEffect so it can be in deps safely
  const fetchDepartmentType = async () => {
    try {
      // Try direct department object or departmentId first
      const dept = (user as any)?.department || (user as any)?.departmentId;
      if (dept) {
        if (typeof dept === 'object' && dept !== null) {
          const populated = dept;
          if (populated.type) { setDepartmentType(populated.type); return; }
          const deptId = populated.id?.toString();
          if (deptId) {
            const res = await api.get(`/departments/${deptId}`);
            setDepartmentType(res.data.data?.type || null);
            return;
          }
        } else {
          const deptId = dept.toString();
          if (deptId) {
            const res = await api.get(`/departments/${deptId}`);
            setDepartmentType(res.data.data?.type || null);
            return;
          }
        }
      }
      // Fall back to sub-department's parentDeptId
      if (hasSubDept) {
        const subDept = typeof subDeptId === 'object' ? subDeptId : null;
        const parentDeptId = (subDept as any)?.parentDeptId;
        if (parentDeptId) {
          if (typeof parentDeptId === 'object' && parentDeptId.type) {
            setDepartmentType(parentDeptId.type);
            return;
          }
          const pid = typeof parentDeptId === 'object' ? parentDeptId.id?.toString() : parentDeptId?.toString();
          if (pid) {
            const res = await api.get(`/departments/${pid}`);
            setDepartmentType(res.data.data?.type || null);
            return;
          }
        }
        // If sub-dept has no parentDeptId info, fetch from /sub-departments/my
        try {
          const res = await api.get('/sub-departments/my');
          const parentType = res.data.data?.subDepartment?.parentDeptId?.type;
          if (parentType) { setDepartmentType(parentType); return; }
        } catch (_ignored) { /* intentionally silent */ }
      }
    } catch (error) {
      setDepartmentType(null);
    }
  };

  useEffect(() => {
    if (useDepartmentDashboard && (user?.departmentId || hasSubDept)) {
      setDeptLoading(true);
      fetchDepartmentType().finally(() => setDeptLoading(false));
    } else if (useDepartmentDashboard) {
      setDeptLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useDepartmentDashboard, user?.departmentId, hasSubDept]);

  const renderDashboard = () => {
    // Branch managers always get the branch dashboard — skip all other routing
    if (isBranchManager) {
      return <ModernBranchManagerDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    // While fetching department type, don't render anything yet to avoid flash
    if (useDepartmentDashboard && deptLoading) {
      return <DashboardFallback />;
    }

    // Route employees to department-specific dashboards
    if (useDepartmentDashboard) {
      const isSubDeptManager = hasSubDept;

      if (departmentType) {
        if (!isSubDeptManager && !['sales', 'operations', 'hr', 'finance'].includes(departmentType)) {
          return <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
        }
        switch (departmentType) {
          case 'hr':
            return <ModernHRDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
          case 'finance':
            return <ModernFinanceDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
          case 'operations':
            return <ModernOpsDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
          case 'sales':
            return <ModernSalesDashboard initialTab={initialTab} onNavigate={onNavigateToTable} isSubDeptManager={isSubDeptManager} />;
          default:
            return <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
        }
      }

      return <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'superadmin') {
      return <ModernSuperadminDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'ceo') {
      return <ModernCEODashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'org_admin') {
      return <ModernOrgAdminDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'finance_admin' || user?.role === 'finance_sub_admin') {
      return <ModernFinanceDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (['ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager'].includes(user?.role || '')) {
      return <ModernOpsDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'hr_admin' || user?.role === 'hr_sub_admin') {
      return <ModernHRDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'sales_admin' || user?.role === 'sales_sub_admin') {
      return <ModernSalesDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'front_office_admin') {
      return <ModernFrontOfficeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'center_admin') {
      return (
        <CenterOnboardingGate>
          <ModernStudyCenterDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />
        </CenterOnboardingGate>
      );
    }

    if (user?.role === 'branch_manager' || isBranchManager) {
      return <ModernBranchManagerDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    if (user?.role === 'employee') {
      return <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
    }

    return <ModernStaffPortal />;
  };

  return <Suspense fallback={<DashboardFallback />}>{renderDashboard()}</Suspense>;
}
