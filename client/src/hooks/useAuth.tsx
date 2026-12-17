import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import type { User, UserRole } from '@/types/erp';
import api from '@/lib/api';
import { clearSignedUploadCache } from '@/lib/privateUploads';

interface AuthContextType {
  user: User | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  hasRole: (roles: UserRole[]) => boolean;
  hasPermission: (module: string, action: string) => boolean;
  switchRole: (role: UserRole) => void;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  // Check for existing cookie-based session on mount
  useEffect(() => {
    api.get('/auth/me')
      .then((response) => {
        if (response.data.success) {
          setUser(response.data.data);
        }
      })
      .catch(() => {
        localStorage.removeItem('token');
        setUser(null);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await api.post('/auth/login', { email, password });

      if (response.data.success) {
        const { user: userData } = response.data.data;
        // Session lives in httpOnly cookies; never persist JWT in localStorage
        localStorage.removeItem('token');
        clearSignedUploadCache();
        setUser(userData);
        return { success: true };
      }
      return { success: false, error: response.data?.message };
    } catch (error: any) {
      const serverMessage = error?.response?.data?.message;
      return {
        success: false,
        error: typeof serverMessage === 'string' && serverMessage.trim() ? serverMessage : undefined,
      };
    }
  }, []);

  const logout = useCallback(() => {
    api.post('/auth/logout', {}).catch(() => {}).finally(() => {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      clearSignedUploadCache();
      setUser(null);
      window.location.href = '/login';
    });
  }, []);

  const hasRole = useCallback((roles: UserRole[]): boolean => {
    if (!user) return false;
    return roles.includes(user.role);
  }, [user]);

  const hasPermission = useCallback((module: string, _action: string): boolean => {
    // Simplified permission check - in real app, would check user's permissions
    if (!user) return false;
    
    const rolePermissions: Record<UserRole, string[]> = {
      superadmin: ['all'],
      org_admin: ['organizations', 'departments', 'users', 'settings'],
      ceo: ['dashboard', 'reports', 'escalations', 'approvals', 'all_departments'],
      general_manager: ['dashboard', 'reports', 'escalations', 'approvals', 'all_departments', 'operations', 'universities', 'courses', 'centers', 'students', 'marks'],
      project_manager: ['dashboard', 'reports', 'escalations', 'approvals', 'all_departments', 'operations', 'universities', 'courses', 'centers', 'students', 'marks'],
      ops_admin: ['operations', 'universities', 'courses', 'centers', 'students', 'marks'],
      ops_sub_admin: ['operations', 'students', 'marks'],
      finance_admin: ['finance', 'invoices', 'payments', 'expenses', 'targets', 'approvals'],
      finance_sub_admin: ['finance', 'invoices', 'payments', 'expenses'],
      hr_admin: ['hr', 'employees', 'attendance', 'leave', 'recruitment', 'complaints'],
      hr_sub_admin: ['hr', 'employees', 'attendance', 'leave'],
      sales_admin: ['sales', 'leads', 'deals', 'referrals', 'targets', 'reports'],
      sales_sub_admin: ['sales', 'leads', 'deals', 'referrals', 'reports'],
      front_office_admin: ['dashboard', 'front_office', 'visitors', 'meeting_rooms', 'room_bookings', 'attendance', 'leave', 'profile', 'tasks'],
      center_admin: ['center', 'students', 'invoices', 'marks'],
      branch_manager: [
        'sales', 'leads', 'deals', 'referrals', 'targets',
        'operations', 'universities', 'courses', 'centers', 'center',
        'students', 'marks', 'invoices', 'enrollments', 'employees',
        'attendance', 'leave', 'tasks', 'profile', 'reports'
      ],
      employee: ['tasks', 'attendance', 'leave', 'profile', 'sales', 'reports'],
      staff: ['tasks', 'attendance', 'leave', 'profile'],
      bde: ['sales', 'leads', 'deals', 'tasks', 'attendance', 'leave', 'profile', 'reports'],
      student: ['profile', 'materials', 'exams'],
    };

    const userPermissions = rolePermissions[user.role] || [];
    return userPermissions.includes('all') || userPermissions.includes(module);
  }, [user]);

  const switchRole = useCallback(async (role: UserRole) => {
    // In a real app, this would require re-authentication
    // For demo purposes, we'll just update the user object
    if (user) {
      setUser({ ...user, role });
    }
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, login, logout, hasRole, hasPermission, switchRole, loading }}>
      {loading ? (
        <div className="min-h-screen flex items-center justify-center">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
            <p className="text-gray-600">Loading...</p>
          </div>
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
