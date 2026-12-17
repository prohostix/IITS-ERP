import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { ErrorBoundary } from '../ErrorBoundary';
import { ChevronRight, ChevronDown, LogOut, Search, Sun, Moon, LayoutDashboard, Users, CheckCircle2, Building2, GraduationCap, FileText, TrendingUp, UserCircle, Settings, ShieldCheck, Calendar, MessageSquare, Wallet, Clock, Menu, GitBranch, Bell, Camera, Upload, UserPlus, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { PrivateUploadImg } from '@/lib/privateUploads';
import { toCanonicalSlug } from '@/lib/routes';
import { PunchWidget } from '@/components/attendance/PunchWidget';
import { toast } from 'sonner';
import api from '@/lib/api';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '@/components/ui/dialog';

interface TableItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  isSection?: boolean;
  group?: string;
}

interface PrismaLayoutProps {
  children: React.ReactNode;
  tables: string[] | TableItem[];
  activeTable: string;
  onTableChange: (table: string) => void;
  onLogout?: () => void;
  userName?: string;
  userRole?: string;
  userDesignation?: string;
  userId?: string;
  userAvatar?: string;
  organizationId?: string;
  schema?: string;
}

export function PrismaLayout({
  children,
  tables,
  activeTable,
  onTableChange,
  onLogout,
  userName,
  userRole,
  userDesignation,
  userId,
  userAvatar,
  organizationId,
  schema = 'public'
}: PrismaLayoutProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [currentAvatar, setCurrentAvatar] = useState(userAvatar);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    return document.documentElement.classList.contains('dark') || 
           localStorage.getItem('theme') === 'dark';
  });

  useEffect(() => {
    setCurrentAvatar(userAvatar);
  }, [userAvatar]);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  const toggleTheme = () => setIsDarkMode(!isDarkMode);

  // Normalize tables to TableItem format with enhanced icons
  const normalizedTables: TableItem[] = tables.map(table => {
    if (typeof table === 'string') {
      return {
        id: table,
        label: table.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' '),
        icon: getLucideIcon(table)
      };
    }
    if (table.isSection) return table;
    // If icon is a string (emoji), replace with lucide icon
    return {
      ...table,
      icon: typeof table.icon === 'string' ? getLucideIcon(table.id) : (table.icon ?? getLucideIcon(table.id))
    };
  });

  const isTableActive = (table: TableItem) =>
    activeTable === table.id || activeTable === toCanonicalSlug(table.id);

  const storageKey = `erp:sidebar:groups:${userId || 'anon'}`;

  const activeGroupName = normalizedTables.find(
    (t) => !t.isSection && t.group && isTableActive(t)
  )?.group;

  const firstGroupName = normalizedTables.find(
    (t) => !t.isSection && t.group
  )?.group;

  const readStoredGroups = (
    key: string,
    activeGrp?: string,
    defaultFirstGrp?: string
  ): { groups: Set<string>; hasStoredKey: boolean } => {
    const next = new Set<string>();
    let hasStoredKey = false;
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        hasStoredKey = true;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const g of parsed) {
            if (typeof g === 'string') next.add(g);
          }
        }
      }
    } catch {
      // ignore malformed localStorage
    }
    if (activeGrp) {
      next.add(activeGrp);
    } else if (!hasStoredKey && defaultFirstGrp) {
      next.add(defaultFirstGrp);
    }
    return { groups: next, hasStoredKey };
  };

  const [openGroups, setOpenGroups] = useState<Set<string>>(() =>
    readStoredGroups(storageKey, activeGroupName, firstGroupName).groups
  );

  useEffect(() => {
    setOpenGroups(readStoredGroups(storageKey, activeGroupName, firstGroupName).groups);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (!firstGroupName || activeGroupName) return;
    let hasStoredKey = false;
    try {
      hasStoredKey = localStorage.getItem(storageKey) !== null;
    } catch {
      // ignore storage errors
    }
    if (hasStoredKey) return;
    setOpenGroups((prev) => {
      if (prev.has(firstGroupName)) return prev;
      const next = new Set(prev);
      next.add(firstGroupName);
      return next;
    });
  }, [firstGroupName, activeGroupName, storageKey]);

  useEffect(() => {
    if (!activeGroupName) return;
    setOpenGroups((prev) => {
      if (prev.has(activeGroupName)) return prev;
      const next = new Set(prev);
      next.add(activeGroupName);
      try {
        localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, [activeGroupName, storageKey]);

  const toggleGroup = (groupName: string) => {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupName)) {
        next.delete(groupName);
      } else {
        next.add(groupName);
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const isSearching = searchQuery.trim().length > 0;

  const filteredTables = normalizedTables.filter(table =>
    table.isSection ||
    table.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
    table.id.toLowerCase().includes(searchQuery.toLowerCase())
  );

  type SidebarEntry =
    | { kind: 'item'; item: TableItem }
    | { kind: 'group'; name: string; icon: React.ReactNode; items: TableItem[] };

  const sidebarEntries: SidebarEntry[] = [];
  const groupMap = new Map<string, { kind: 'group'; name: string; icon: React.ReactNode; items: TableItem[] }>();
  for (const table of filteredTables) {
    if (!table.isSection && table.group) {
      let grp = groupMap.get(table.group);
      if (!grp) {
        grp = { kind: 'group', name: table.group, icon: table.icon, items: [] };
        groupMap.set(table.group, grp);
        sidebarEntries.push(grp);
      }
      grp.items.push(table);
    } else {
      sidebarEntries.push({ kind: 'item', item: table });
    }
  }

  function getLucideIcon(tableId: string): React.ReactNode {
    const iconClass = "w-4 h-4";
    switch (tableId) {
      case 'dashboard':
      case 'overview': return <LayoutDashboard className={iconClass} />;
      case 'users':
      case 'managers':
      case 'university_accounts_assignment': return <Users className={iconClass} />;
      case 'students':
      case 'enroll_student': return <GraduationCap className={iconClass} />;
      case 'student_payment_log':
      case 'invoices':
      case 'program_fees':
      case 'fees':
      case 'fee_structures':
      case 'enrollment_review':
      case 'no_wallet_report':
      case 'leave-alloc': return <FileText className={iconClass} />;
      case 'leads':
      case 'targets':
      case 'performance': return <TrendingUp className={iconClass} />;
      case 'refer': return <UserPlus className={iconClass} />;
      case 'products': return <Package className={iconClass} />;
      case 'referrals': return <UserPlus className={iconClass} />;
      case 'employees': return <UserCircle className={iconClass} />;
      case 'departments':
      case 'universities':
      case 'study_centers':
      case 'study-centers':
      case 'branches': return <Building2 className={iconClass} />;
      case 'organizations': return <ShieldCheck className={iconClass} />;
      case 'tasks':
      case 'my_tasks':
      case 'leave_approvals':
      case 'leave-approvals': return <CheckCircle2 className={iconClass} />;
      case 'calendar':
      case 'sessions':
      case 'admission_sessions':
      case 'holidays':
      case 'leaves':
      case 'leave_requests':
      case 'my_leaves':
      case 'vacancies': return <Calendar className={iconClass} />;
      case 'complaints':
      case 'notice_board':
      case 'notice-board': return <MessageSquare className={iconClass} />;
      case 'payroll':
      case 'my_payslips':
      case 'payslips':
      case 'center_commission':
      case 'wallet_topups':
      case 'billing':
      case 'center_wallet': return <Wallet className={iconClass} />;
      case 'attendance':
      case 'attendance-calendar':
      case 'attendance_calendar':
      case 'my_attendance':
      case 'pending_payment':
      case 'center_rereg_report':
      case 'auth_fees': return <Clock className={iconClass} />;
      case 'hierarchy':
      case 'my_subdept':
      case 'sub_departments':
      case 'subdepartments': return <GitBranch className={iconClass} />;
      case 'announcements': return <Bell className={iconClass} />;
      case 'programs':
      case 'ld_portal':
      case 'ld-portal':
      case 'center_enrollments':
      case 'enrollments_finance': return <GraduationCap className={iconClass} />;
      case 'licenses': return <ShieldCheck className={iconClass} />;
      case 'centers':
      case 'pending_verification': return <ShieldCheck className={iconClass} />;
      case 'program_allocations':
      case 'payroll-batches':
      case 'payroll_batches': return <FileText className={iconClass} />;
      case 'marks': return <FileText className={iconClass} />;
      case 'polls':
      case 'my_team': return <Users className={iconClass} />;
      case 'salary-config':
      case 'att-settings':
      case 'team-permissions': return <Settings className={iconClass} />;
      case 'org-chart': return <GitBranch className={iconClass} />;
      case 'invite_links': return <TrendingUp className={iconClass} />;
      case 'escalations': return <FileText className={iconClass} />;
      case 'expenses':
      case 'payments': return <Wallet className={iconClass} />;
      default: return <FileText className={iconClass} />;
    }
  }

  const activeTableItem = normalizedTables.find(t => !t.isSection && t.id === activeTable) || normalizedTables.find(t => !t.isSection);

  return (
    <div className="h-screen flex bg-background font-sans overflow-hidden relative selection:bg-primary/30">
      {/* Mobile Sidebar Overlay */}
      {isSidebarOpen && (
        <div 
          className="fixed inset-0 bg-background/80 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Premium Sidebar */}
      <aside className={cn(
        "fixed inset-y-0 left-0 w-72 flex flex-col z-50 transition-transform duration-300 lg:relative lg:translate-x-0 shadow-sm dark:shadow-2xl",
        "bg-sidebar border-r border-sidebar-border text-sidebar-foreground",
        isSidebarOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        <div className="h-16 flex items-center px-6 gap-3 border-b border-sidebar-border relative">
          <div className="w-8 h-8 rounded-lg bg-primary p-1.5 dark:bg-transparent dark:p-0 flex items-center justify-center shrink-0">
            <img src="/logo-icon.png" alt="Logo" className="w-full h-full object-contain" />
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-sm tracking-tight text-sidebar-foreground">PYPE ERP</span>
            <span className="text-[10px] text-sidebar-foreground/50 uppercase font-bold tracking-widest">PYPE ERP</span>
          </div>
          {/* Mobile Close Button */}
          <Button 
            variant="ghost" 
            size="icon" 
            className="lg:hidden ml-auto h-8 w-8 text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent"
            onClick={() => setIsSidebarOpen(false)}
          >
            <ChevronRight className="w-4 h-4 rotate-180" />
          </Button>
        </div>

        <div className="p-3 sm:p-4">
          <div className="relative group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-sidebar-foreground/40 group-focus-within:text-sidebar-primary transition-colors" />
            <input
              placeholder="Search features..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 pl-9 pr-11 bg-sidebar-accent/70 border border-sidebar-border rounded-lg text-xs text-sidebar-foreground outline-none focus:border-sidebar-primary/60 focus:bg-sidebar transition-all placeholder:text-sidebar-foreground/45"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-sidebar-foreground/50 bg-sidebar border border-sidebar-border px-1.5 py-0.5 rounded pointer-events-none">
              ⌘K
            </span>
          </div>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 space-y-1 pb-4">
          {sidebarEntries.map((entry) => {
            if (entry.kind === 'item') {
              const table = entry.item;
              if (table.isSection) {
                return (
                  <div key={table.id} className="px-3 pt-4 pb-1">
                    <span className="text-[10px] font-bold text-sidebar-foreground/40 uppercase tracking-widest">{table.label}</span>
                  </div>
                );
              }
              const isActive = isTableActive(table);
              return (
                <Link
                  key={table.id}
                  href={`/${toCanonicalSlug(table.id)}`}
                  onClick={() => {
                    if (window.innerWidth < 1024) setIsSidebarOpen(false);
                  }}
                  className={cn(
                    'w-full px-4 py-2.5 rounded-lg text-left text-sm transition-all duration-200 flex items-center gap-3 group',
                    isActive
                      ? 'bg-sidebar-primary/12 text-sidebar-primary font-semibold'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                  )}
                >
                  <div className={cn(
                    "p-1.5 rounded-md transition-colors shrink-0",
                    isActive
                      ? "bg-sidebar-primary text-white"
                      : "bg-sidebar-accent text-sidebar-foreground/60 group-hover:text-sidebar-foreground"
                  )}>
                    {table.icon}
                  </div>
                  <span className="whitespace-normal leading-snug sm:truncate">{table.label}</span>
                  {isActive && (
                    <div className="ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary shrink-0" />
                  )}
                </Link>
              );
            }

            const isOpen = isSearching || openGroups.has(entry.name);
            const hasActiveChild = entry.items.some(isTableActive);

            return (
              <div key={`group-${entry.name}`} className="space-y-0.5">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleGroup(entry.name)}
                  className={cn(
                    'w-full px-4 py-2 rounded-lg text-left text-sm transition-all duration-200 flex items-center gap-3 group cursor-pointer',
                    hasActiveChild && !isOpen
                      ? 'bg-sidebar-primary/10 text-sidebar-primary font-semibold'
                      : 'text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground font-medium'
                  )}
                >
                  <div className={cn(
                    "p-1.5 rounded-md transition-colors shrink-0",
                    hasActiveChild && !isOpen
                      ? "bg-sidebar-primary/20 text-sidebar-primary"
                      : "bg-sidebar-accent text-sidebar-foreground/60 group-hover:text-sidebar-foreground"
                  )}>
                    {entry.icon}
                  </div>
                  <span className="whitespace-normal leading-snug sm:truncate flex-1">{entry.name}</span>
                  {!isOpen && (
                    hasActiveChild ? (
                      <div className="w-2 h-2 rounded-full bg-sidebar-primary shrink-0" />
                    ) : (
                      <span className="text-[10px] font-semibold text-sidebar-foreground/50 bg-sidebar-accent px-1.5 py-0.5 rounded-full shrink-0">
                        {entry.items.length}
                      </span>
                    )
                  )}
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-sidebar-foreground/50 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-sidebar-foreground/50 shrink-0" />
                  )}
                </button>
                {isOpen && (
                  <div className="ml-5 pl-3 border-l border-sidebar-border/60 space-y-0.5 py-0.5">
                    {entry.items.map((table) => {
                      const isActive = isTableActive(table);
                      return (
                        <Link
                          key={table.id}
                          href={`/${toCanonicalSlug(table.id)}`}
                          onClick={() => {
                            if (window.innerWidth < 1024) setIsSidebarOpen(false);
                          }}
                          className={cn(
                            'w-full px-3 py-2 rounded-lg text-left text-sm transition-all duration-200 flex items-center gap-2.5 group',
                            isActive
                              ? 'bg-sidebar-primary/12 text-sidebar-primary font-semibold'
                              : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                          )}
                        >
                          <div className={cn(
                            "p-1 rounded-md transition-colors shrink-0",
                            isActive
                              ? "bg-sidebar-primary text-white"
                              : "bg-sidebar-accent/70 text-sidebar-foreground/60 group-hover:text-sidebar-foreground"
                          )}>
                            {table.icon}
                          </div>
                          <span className="whitespace-normal leading-snug sm:truncate">{table.label}</span>
                          {isActive && (
                            <div className="ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary shrink-0" />
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="p-3 sm:p-4 border-t border-sidebar-border bg-sidebar-accent/20 shrink-0">
          {/* Compact single-row footer on phone (<640px) */}
          <div className="flex sm:hidden items-center gap-2">
            <button
              type="button"
              onClick={() => setAvatarDialogOpen(true)}
              className="relative group w-8 h-8 rounded-full bg-sidebar-primary/20 border border-sidebar-primary/30 flex items-center justify-center text-sidebar-primary font-bold text-xs overflow-hidden cursor-pointer shrink-0"
              title="Click to change profile photo"
            >
              {currentAvatar ? (
                <PrivateUploadImg src={currentAvatar} alt={userName} className="w-full h-full object-cover" />
              ) : (
                userName?.charAt(0) || 'U'
              )}
            </button>
            <p className="text-xs font-semibold text-sidebar-foreground truncate flex-1 min-w-0">
              {userName || 'Unknown User'}
            </p>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="flex items-center justify-center h-8 w-8 shrink-0 rounded-lg bg-sidebar-accent/50 border border-sidebar-border text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
            >
              {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Log out"
              className="flex items-center justify-center h-8 w-8 shrink-0 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-300 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          {/* Full footer on sm+ (>=640px) */}
          <div className="hidden sm:block">
            <div className="flex items-center gap-3 px-2 py-2 mb-4">
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setAvatarDialogOpen(true)}
                  className="relative group w-9 h-9 rounded-full bg-sidebar-primary/20 border border-sidebar-primary/30 flex items-center justify-center text-sidebar-primary font-bold overflow-hidden cursor-pointer hover:ring-2 hover:ring-primary transition-all"
                  title="Click to change profile photo"
                >
                  {currentAvatar ? (
                    <PrivateUploadImg src={currentAvatar} alt={userName} className="w-full h-full object-cover" />
                  ) : (
                    userName?.charAt(0) || 'U'
                  )}
                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <Camera className="w-4 h-4 text-white" />
                  </div>
                </button>
                <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-sidebar ring-1 ring-emerald-500/40" />
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <p className="text-sm font-semibold text-sidebar-foreground truncate">{userName || 'Unknown User'}</p>
                <span className="text-[10px] text-sidebar-foreground/50 font-medium truncate capitalize">
                  {userDesignation || (userRole === 'general_manager' || userRole === 'project_manager' ? 'Project Manager' : userRole?.replace(/_/g, ' '))}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                onClick={toggleTheme}
                className="flex items-center justify-center gap-2 h-8 rounded-lg bg-sidebar-accent/50 border border-sidebar-border text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors text-xs"
              >
                {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                onClick={onLogout}
                className="flex items-center justify-center gap-2 h-8 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-300 transition-colors text-xs"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        <header className="h-16 flex items-center px-3 sm:px-6 lg:px-8 gap-2 sm:gap-4 bg-card/95 backdrop-blur-md border-b border-border sticky top-0 z-20">
          <Button 
            variant="ghost" 
            size="icon" 
            className="lg:hidden shrink-0 hover:bg-muted/80" 
            onClick={() => setIsSidebarOpen(true)}
          >
            <Menu className="w-5 h-5" />
          </Button>

          <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
            <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20 hidden sm:flex shrink-0 shadow-sm">
              {activeTableItem?.icon}
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground/30 hidden sm:block shrink-0" />
            <span className="text-base sm:text-lg font-bold font-display tracking-tight text-foreground truncate hidden xs:block">{activeTableItem?.label}</span>
          </div>

          <div className="ml-auto flex items-center gap-1 sm:gap-3 min-w-0 sm:shrink-0">
            {userRole !== 'center_admin' && <PunchWidget variant="header" />}
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 bg-muted rounded-lg border border-border">
              <ShieldCheck className="w-3.5 h-3.5 text-primary" />
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">{schema}</span>
            </div>
            
            <div className="h-8 w-px bg-border mx-1 hidden sm:block" />

            {/* Labeled Light / Dark theme switch next to the notification bell */}
            <div
              role="group"
              aria-label="Theme switch"
              className="hidden sm:inline-flex items-center rounded-full bg-muted p-0.5 border border-border"
            >
              <button
                type="button"
                aria-pressed={!isDarkMode}
                onClick={() => setIsDarkMode(false)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold transition-all',
                  !isDarkMode
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Light</span>
              </button>
              <button
                type="button"
                aria-pressed={isDarkMode}
                onClick={() => setIsDarkMode(true)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold transition-all',
                  isDarkMode
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Dark</span>
              </button>
            </div>
            
            <NotificationBell userId={userId} organizationId={organizationId} onNavigate={onTableChange} />
            
            {/* Settings dropdown */}
            <div className="relative">
              <button
                className="p-2 rounded-lg hover:bg-muted transition-colors"
                onClick={() => setIsSettingsOpen(o => !o)}
                title="Settings"
              >
                <Settings className="w-5 h-5 text-muted-foreground" />
              </button>
              {isSettingsOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setIsSettingsOpen(false)} />
                  <div className="absolute right-0 top-full mt-2 w-56 bg-popover border border-border rounded-xl shadow-xl z-40 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150">
                    <div className="px-3 py-2 border-b border-border">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Settings</p>
                    </div>
                    <div className="p-1">
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-muted transition-colors text-left"
                        onClick={() => { toggleTheme(); setIsSettingsOpen(false); }}
                      >
                        {isDarkMode ? <Sun className="w-4 h-4 text-muted-foreground" /> : <Moon className="w-4 h-4 text-muted-foreground" />}
                        {isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                      </button>
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors text-left"
                        onClick={() => { onLogout?.(); setIsSettingsOpen(false); }}
                      >
                        <LogOut className="w-4 h-4" />
                        Sign Out
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <section className="flex-1 overflow-auto p-4 lg:p-8 bg-transparent">
          <div className="max-w-[1600px] mx-auto animate-in fade-in slide-in-from-bottom-2 duration-500">
            <ErrorBoundary>
              {children}
            </ErrorBoundary>
          </div>
        </section>
      </main>

      {/* Profile Photo Dialog */}
      <Dialog open={avatarDialogOpen} onOpenChange={setAvatarDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Update Profile Photo</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-4">
            <div className="w-24 h-24 rounded-full border-2 border-primary/40 overflow-hidden flex items-center justify-center bg-muted">
              {currentAvatar ? (
                <PrivateUploadImg src={currentAvatar} alt={userName} className="w-full h-full object-cover" />
              ) : (
                <span className="text-3xl font-bold text-muted-foreground">{userName?.charAt(0) || 'U'}</span>
              )}
            </div>
            <label className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground font-semibold text-xs cursor-pointer hover:bg-primary/90 transition-all shadow-sm">
              <Upload className="w-4 h-4" />
              <span>{uploadingAvatar ? 'Uploading...' : 'Choose New Photo'}</span>
              <input
                type="file"
                className="hidden"
                accept="image/*"
                disabled={uploadingAvatar}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploadingAvatar(true);
                  const toastId = toast.loading('Uploading profile photo...');
                  try {
                    const fd = new FormData();
                    fd.append('file', file);
                    const res = await api.post('/enrollment/upload', fd, {
                      headers: { 'Content-Type': 'multipart/form-data' }
                    });
                    const url = res.data.fileUrl || res.data.url;
                    await api.put('/auth/updatedetails', { avatar: url });
                    setCurrentAvatar(url);
                    toast.success('Profile photo updated successfully!', { id: toastId });
                    setAvatarDialogOpen(false);
                  } catch (err: any) {
                    toast.error(err.response?.data?.message || 'Failed to update photo', { id: toastId });
                  } finally {
                    setUploadingAvatar(false);
                  }
                }}
              />
            </label>
            <p className="text-[11px] text-muted-foreground text-center">Supported formats: JPG, PNG, WEBP (Max 5MB)</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAvatarDialogOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
