import { useState, useEffect, useCallback, useMemo } from 'react';
import { Plus, Edit, Trash2, MapPin, Upload, Download, AlertTriangle, CheckCircle2, Copy, Search, Settings, ChevronDown, ChevronRight, Building2, GitBranch, Wallet } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { PaginationBar, type PaginationState } from '@/components/ui/PaginationBar';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import * as XLSX from 'xlsx';
import { cn } from '@/lib/utils';
import {
  filterPickerOptions,
  togglePickerSelection,
  EMPTY_BRANCH_VALUE,
  resolveBranchSelectState,
  normalizeCenterBranchForSubmit,
} from '@/lib/centerPickerFilter';

export function StudyCentersPanel({ onViewLedger }: { onViewLedger?: (centerId: string) => void } = {}) {
  const { user } = useAuth();
  const isSalesRole = ['sales_admin', 'sales_sub_admin', 'bde', 'bda', 'team_leader', 'sales', 'counselor'].includes(user?.role || '') ||
    (user?.role === 'employee' && (user as any)?.department?.type === 'sales');
  const canApprove = ['org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'finance_admin', 'finance_sub_admin', 'branch_manager'].includes(user?.role || '') ||
    (user?.role === 'employee' && (user as any)?.department?.type === 'operations');
  const canWrite = canApprove || isSalesRole || user?.role === 'employee';
  const [centers, setCenters] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [team, setTeam] = useState<any[]>([]);
  const [formData, setFormData] = useState({
    name: '',
    code: '',
    address: '',
    contact: '',
    email: '',
    status: 'active',
    referredById: '',
    branchName: '',
    coordinatorName: '',
    universityIds: [] as string[],
    programIds: [] as string[]
  });
  const [universities, setUniversities] = useState<any[]>([]);
  const [programs, setPrograms] = useState<any[]>([]);
  const [orgBranches, setOrgBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [uniSearch, setUniSearch] = useState('');
  const [progSearch, setProgSearch] = useState('');
  const [universityFilter, setUniversityFilter] = useState('');
  // Branch-level settings state
  const [branchConfigOpen, setBranchConfigOpen] = useState(false);
  const [branchConfigName, setBranchConfigName] = useState('');
  const [branchAllowInternalMarks, setBranchAllowInternalMarks] = useState(false);
  const [branchFieldConfig, setBranchFieldConfig] = useState<Record<string, 'required'|'optional'|'hidden'>>({});
  // Expanded branches state
  const [expandedBranches, setExpandedBranches] = useState<Record<string, boolean>>({});
  const [creds, setCreds] = useState<{ userId: string; password: string } | null>(null);
  const [showCreds, setShowCreds] = useState(false);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [importCenters, setImportCenters] = useState<any[]>([]);
  const [importErrors, setImportErrors] = useState<any[]>([]);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<any | null>(null);
  const [importReferredById, setImportReferredById] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Form Config customization state
  const [configOpen, setConfigOpen] = useState(false);
  const [configCenterId, setConfigCenterId] = useState<string | null>(null);
  const [fieldConfig, setFieldConfig] = useState<Record<string, 'required' | 'optional' | 'hidden'>>({});
  const [allowInternalMarks, setAllowInternalMarks] = useState(false);

  const CUSTOMISABLE_FIELDS = [
    { key: 'abcId', label: 'ABCID' },
    { key: 'debId', label: 'DEBID' },
    { key: 'dob', label: 'Date of Birth (DOB)' },
    { key: 'gender', label: 'Gender' },
    { key: 'religion', label: 'Religion' },
    { key: 'caste', label: 'Caste' },
    { key: 'fatherName', label: "Father's Name" },
    { key: 'motherName', label: "Mother's Name" },
    { key: 'parentMobile', label: "Parent's Mobile Number" },
    { key: 'studentPhoto', label: 'Student Photo' },
    { key: 'pincode', label: 'Pincode' },
    { key: 'alternativePhone', label: 'Alternative Phone' },
    { key: 'maritalStatus', label: 'Marital Status' },
    { key: 'currentlyWorking', label: 'Currently Working' },
    { key: 'doc_aadhaar', label: 'Document: Aadhaar Card' },
    { key: 'doc_10th', label: 'Document: 10th Certificate' },
    { key: 'doc_12th', label: 'Document: 12th Certificate' },
    { key: 'doc_degree', label: 'Document: Degree Certificate' }
  ];

  const handleOpenConfig = (c: any) => {
    setConfigCenterId(c.id);
    setAllowInternalMarks(!!c.allowInternalMarks);
    let currentConfig: Record<string, any> = {};
    if (c.customEnrollmentFields) {
      currentConfig = typeof c.customEnrollmentFields === 'string' 
        ? JSON.parse(c.customEnrollmentFields) 
        : c.customEnrollmentFields;
    }
    const initialConfig: Record<string, any> = {};
    CUSTOMISABLE_FIELDS.forEach(f => {
      initialConfig[f.key] = (currentConfig)[f.key] || 'optional';
    });
    setFieldConfig(initialConfig as Record<string, 'hidden' | 'required' | 'optional'>);
    setConfigOpen(true);
  };

  const handleSaveConfig = async () => {
    if (!configCenterId) return;
    try {
      await api.put(`/operations/centers/${configCenterId}`, {
        customEnrollmentFields: fieldConfig,
        allowInternalMarks
      });
      toast.success('Enrollment form customization saved successfully!');
      setConfigOpen(false);
      fetchCenters();
    } catch (err: any) {
      toast.error('Failed to save configuration');
    }
  };

  const [statusFilter, setStatusFilter] = useState<string>(() => {
    try {
      const raw = localStorage.getItem('erp_persist_filters_study_centers_panel');
      if (raw) {
        const parsed = JSON.parse(raw);
        return parsed.status || 'all';
      }
    } catch (e) {}
    return 'all';
  });

  const setStatus = (val: string) => {
    setStatusFilter(val);
    try {
      const raw = localStorage.getItem('erp_persist_filters_study_centers_panel');
      const existing = raw ? JSON.parse(raw) : {};
      localStorage.setItem('erp_persist_filters_study_centers_panel', JSON.stringify({ ...existing, status: val }));
    } catch (e) {}
  };

  const [pagination, setPagination] = useState<PaginationState>({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [statusCounts, setStatusCounts] = useState<{ total: number; active: number; pending: number; deactive: number } | null>(null);

  const fetchCenterCounts = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (universityFilter && universityFilter !== 'all') params.set('universityId', universityFilter);
      const qs = params.toString();
      const res = await api.get(`/operations/centers/counts${qs ? `?${qs}` : ''}`);
      const d = res.data?.data || res.data;
      if (d && typeof d.total === 'number') {
        setStatusCounts({
          total: d.total,
          active: d.active ?? 0,
          pending: d.pending ?? 0,
          deactive: d.deactive ?? 0,
        });
      }
    } catch (_err) {
    }
  }, [universityFilter]);

  const fetchCenters = useCallback(async (targetPage: number = 1) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: '50' });
      if (universityFilter && universityFilter !== 'all') params.set('universityId', universityFilter);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      if (debouncedSearch) params.set('search', debouncedSearch);
      const res = await api.get(`/operations/centers?${params.toString()}`);
      setCenters(res.data.data || []);
      if (res.data.pagination) setPagination(res.data.pagination);
    } catch (_err) {
    } finally {
      setLoading(false);
      setInitialLoading(false);
    }
  }, [universityFilter, statusFilter, debouncedSearch]);

  const fetchUniversities = useCallback(async () => {
    try {
      const res = await api.get('/operations/universities');
      setUniversities(res.data.data || []);
    } catch (err) {
    }
  }, []);

  const fetchPrograms = useCallback(async () => {
    try {
      const res = await api.get('/operations/programs');
      setPrograms(res.data.data || []);
    } catch (err) {
    }
  }, []);

  useEffect(() => {
    fetchCenters(1);
  }, [fetchCenters]);

  useEffect(() => {
    fetchCenterCounts();
  }, [fetchCenterCounts]);

  useEffect(() => {
    fetchUniversities();
    fetchPrograms();
    api.get('/org/branches')
      .then(res => setOrgBranches(Array.isArray(res.data?.data) ? res.data.data : []))
      .catch(() => setOrgBranches([]));
    api.get('/sales/team-members')
      .then(res => setTeam(res.data.data || []))
      .catch(() => setTeam([]));
  }, [fetchUniversities, fetchPrograms]);

  const downloadTemplate = () => {
    const templateData = [
      {
        Name: 'Delhi Study Center',
        Code: 'DSC001',
        Email: 'delhi.admin@example.com',
        Contact: '+91-9876543210',
        City: 'New Delhi',
        State: 'Delhi',
        Address: '123 Karol Bagh'
      },
      {
        Name: 'Mumbai Study Center',
        Code: 'MSC001',
        Email: 'mumbai.admin@example.com',
        Contact: '+91-9876543211',
        City: 'Mumbai',
        State: 'Maharashtra',
        Address: '456 Andheri West'
      }
    ];
    const worksheet = XLSX.utils.json_to_sheet(templateData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Template');
    XLSX.writeFile(workbook, 'study_centers_import_template.xlsx');
  };

  const salesTeam = team.filter((m: any) =>
    ['sales_admin', 'bde', 'employee', 'ops_admin'].includes(m.role)
  );

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const parsedData: any[] = XLSX.utils.sheet_to_json(worksheet);

        if (parsedData.length === 0) {
          toast.error('The uploaded file is empty');
          return;
        }

        // Map excel headers to fields
        const mappedCenters = parsedData.map((row: any) => ({
          name: row.Name || row.name || '',
          code: row.Code || row.code || '',
          email: row.Email || row.email || '',
          contact: row.Contact || row.contact || '',
          city: row.City || row.city || '',
          state: row.State || row.state || '',
          address: row.Address || row.address || '',
          branchName: (row.Branch || row['Branch Name'] || row.branchName || row.branch || '').toString().trim()
        }));

        // Client-side validation
        const errors: any[] = [];
        const codes = new Set();
        const emails = new Set();

        mappedCenters.forEach((c, index) => {
          const rowNum = index + 2;
          if (!c.name) errors.push({ row: rowNum, message: 'Name is missing' });
          if (c.branchName) {
            const normalized = normalizeCenterBranchForSubmit(c.branchName, orgBranches);
            if (!normalized.valid) {
              errors.push({ row: rowNum, message: `Unknown branch "${c.branchName}" — must match an existing branch` });
            } else {
              c.branchName = normalized.branchName || '';
            }
          }
          if (!c.code) {
            errors.push({ row: rowNum, message: 'Code is missing' });
          } else {
            const codeStr = c.code.toString().trim().toUpperCase();
            if (codes.has(codeStr)) {
              errors.push({ row: rowNum, message: `Duplicate Code in sheet: ${c.code}` });
            }
            codes.add(codeStr);
          }

          if (!c.email) {
            errors.push({ row: rowNum, message: 'Email is missing' });
          } else {
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(c.email)) {
              errors.push({ row: rowNum, message: `Invalid email format: ${c.email}` });
            }
            if (emails.has(c.email.toLowerCase())) {
              errors.push({ row: rowNum, message: `Duplicate Email in sheet: ${c.email}` });
            }
            emails.add(c.email.toLowerCase());
          }
        });

        setImportCenters(mappedCenters);
        setImportErrors(errors);
        setImportSummary(null);
      } catch (err: any) {
        toast.error('Failed to parse Excel file');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleImportSubmit = async () => {
    if (importCenters.length === 0) return;
    setImporting(true);
    try {
      const centersWithSales = importCenters.map(c => ({
        ...c,
        referredById: importReferredById || null
      }));
      const res = await api.post('/operations/centers/bulk-import', { centers: centersWithSales });
      setImportSummary(res.data.data);
      toast.success(`Successfully imported ${res.data.data.successCount} study centers`);
      fetchCenters(pagination.page);
      fetchCenterCounts();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Bulk import failed');
    } finally {
      setImporting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const branchCheck = normalizeCenterBranchForSubmit(formData.branchName, orgBranches);
    if (!branchCheck.valid) {
      toast.error('Please choose an existing branch or None');
      return;
    }
    try {
      const payload = {
        ...formData,
        branchName: branchCheck.branchName,
        referredById: formData.referredById === '__none__' || !formData.referredById ? null : formData.referredById
      };
      if (editingId) {
        await api.put(`/operations/centers/${editingId}`, payload);
        toast.success('Center updated');
      } else {
        const res = await api.post('/operations/centers', payload);
        if (res.data.data.credentials) {
          setCreds(res.data.data.credentials);
          setShowCreds(true);
        }
        toast.success('Center created successfully');
      }
      setDialogOpen(false);
      resetForm();
      fetchCenters(pagination.page);
      fetchCenterCounts();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save center');
    }
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast.success(`${label} copied to clipboard`);
  };

  const handleEdit = (c: any) => {
    setEditingId(c.id);
    setFormData({
      name: c.name || '',
      code: c.code || '',
      address: c.address || '',
      contact: c.contact || '',
      email: c.email || '',
      status: c.status || 'pending',
      referredById: c.referredBy || '',
      branchName: c.branchName || '',
      coordinatorName: c.coordinatorName || '',
      universityIds: Array.isArray(c.universityIds) ? c.universityIds : [],
      programIds: Array.isArray(c.programIds) ? c.programIds : []
    });
    setUniSearch('');
    setProgSearch('');
    setDialogOpen(true);
  };

  const handleOpenBranchConfig = (branchName: string, centersInBranch: any[]) => {
    setBranchConfigName(branchName);
    const first = centersInBranch[0] || {};
    setBranchAllowInternalMarks(!!first.allowInternalMarks);
    const currentConfig = typeof first.customEnrollmentFields === 'string'
      ? (JSON.parse(first.customEnrollmentFields) || {})
      : (first.customEnrollmentFields || {});
    const cfg: Record<string, any> = {};
    CUSTOMISABLE_FIELDS.forEach(f => { cfg[f.key] = currentConfig[f.key] || 'optional'; });
    setBranchFieldConfig(cfg);
    setBranchConfigOpen(true);
  };

  const handleSaveBranchConfig = async () => {
    try {
      const res = await api.put('/operations/centers/branch-settings', {
        branchName: branchConfigName,
        allowInternalMarks: branchAllowInternalMarks,
        customEnrollmentFields: branchFieldConfig
      });
      toast.success(res.data.message || 'Branch settings saved!');
      setBranchConfigOpen(false);
      fetchCenters();
    } catch (err: any) {
      toast.error('Failed to save branch settings');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this study center?')) return;
    try {
      await api.delete(`/operations/centers/${id}`);
      toast.success('Study center deleted successfully');
      fetchCenters(pagination.page);
      fetchCenterCounts();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete study center');
    }
  };

  const handleApproveCenter = async (center: any) => {
    if (!confirm(`Approve and activate "${center.name}"?`)) return;
    try {
      await api.put(`/operations/centers/${center.id}/approve`);
      toast.success(`Study Center "${center.name}" approved and activated!`);
      fetchCenters(pagination.page);
      fetchCenterCounts();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to approve center');
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setFormData({
      name: '',
      code: '',
      address: '',
      contact: '',
      email: '',
      status: isSalesRole ? 'pending_verification' : 'active',
      referredById: '',
      branchName: '',
      coordinatorName: '',
      universityIds: [],
      programIds: []
    });
    setUniSearch('');
    setProgSearch('');
  };

  // Helper to get center's effective branch name
  const getEffectiveBranch = (c: any) => {
    return c.resolvedBranchName || c.referrer?.branch?.name || c.referrer?.designationRef?.branch?.name || c.branchName?.trim() || '';
  };

  // Derive unique branch names for datalist autocomplete & branch filter
  const existingBranchNames = useMemo(() =>
    [...new Set(centers.map((c: any) => getEffectiveBranch(c)).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  , [centers]);

  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [branchSort, setBranchSort] = useState<'name_asc' | 'name_desc' | 'count_desc' | 'count_asc'>('name_asc');

  const centerStatusCounts = useMemo(() => {
    if (statusCounts) {
      return {
        total: statusCounts.total,
        active: statusCounts.active,
        pending: statusCounts.pending,
        deactive: statusCounts.deactive,
      };
    }
    let act = 0;
    let pen = 0;
    let deact = 0;
    centers.forEach((c: any) => {
      const st = (c.status || '').toLowerCase();
      if (st === 'active') act++;
      else if (['pending', 'pending_verification', 'pending_payment'].includes(st)) pen++;
      else if (['inactive', 'suspended', 'deactive', 'rejected'].includes(st)) deact++;
    });
    return { total: pagination.total, active: act, pending: pen, deactive: deact };
  }, [statusCounts, statusFilter, pagination.total, centers]);

  // Group centers by branchName
  const branchGroups = useMemo(() => {
    const filtered = centers.filter((c: any) => {
      const st = (c.status || '').toLowerCase();
      if (statusFilter === 'active' && st !== 'active') return false;
      if (statusFilter === 'pending' && !['pending', 'pending_verification', 'pending_payment'].includes(st)) return false;
      if (statusFilter === 'deactive' && !['inactive', 'suspended', 'deactive', 'rejected'].includes(st)) return false;

      if (universityFilter && universityFilter !== 'all') {
        const uIds = Array.isArray(c.universityIds) ? c.universityIds : [];
        if (!uIds.includes(universityFilter)) return false;
      }

      const effBranch = getEffectiveBranch(c);
      if (branchFilter && branchFilter !== 'all') {
        if (branchFilter === '__unassigned__' && effBranch) return false;
        if (branchFilter !== '__unassigned__' && effBranch !== branchFilter) return false;
      }

      return true;
    });
    const groups: Record<string, any[]> = {};
    filtered.forEach((c: any) => {
      const key = getEffectiveBranch(c) || '__unassigned__';
      if (!groups[key]) groups[key] = [];
      groups[key].push(c);
    });
    return groups;
  }, [centers, statusFilter, universityFilter, branchFilter]);



  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Study Center Management</h2>
          <p className="text-muted-foreground">Manage study centers and locations</p>
        </div>
        {canWrite && (
          <div className="flex items-center gap-2">
            <Button
              onClick={() => {
                setImportCenters([]);
                setImportErrors([]);
                setImportSummary(null);
                setImportReferredById('');
                setIsImportDialogOpen(true);
              }}
              variant="outline"
            >
              <Upload className="w-4 h-4 mr-2" />
              Bulk Import
            </Button>
            <Button onClick={() => { resetForm(); setDialogOpen(true); }}>
              <Plus className="w-4 h-4 mr-2" />
              Add Study Center
            </Button>
          </div>
        )}
      </div>

      {canWrite && (
        <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}>
          <DialogContent className="flex flex-col w-[calc(100%-2rem)] sm:max-w-2xl max-h-[85vh] overflow-hidden p-0 gap-0">
            <DialogHeader className="px-6 pt-6 pb-4 border-b border-border shrink-0 pr-12">
              <DialogTitle>{editingId ? 'Edit Study Center' : 'Add New Study Center'}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-6 py-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
                  <div className="min-w-0">
                    <Label>Center Name</Label>
                    <Input className="w-full min-w-0" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required />
                  </div>
                  <div className="min-w-0">
                    <Label>Center Code <span className="text-xs text-muted-foreground font-normal">(optional — auto-generated if left blank)</span></Label>
                    <Input
                      className="w-full min-w-0"
                      placeholder="e.g. SC1001"
                      value={formData.code}
                      onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                    />
                  </div>
                </div>
                <div className="min-w-0">
                  <Label>Address</Label>
                  <Input className="w-full min-w-0" value={formData.address} onChange={(e) => setFormData({ ...formData, address: e.target.value })} required />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
                  <div className="min-w-0">
                    <Label>Contact (Phone)</Label>
                    <Input className="w-full min-w-0" value={formData.contact} onChange={(e) => setFormData({ ...formData, contact: e.target.value })} required />
                  </div>
                  <div className="min-w-0">
                    <Label>Email</Label>
                    <Input className="w-full min-w-0" type="email" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} required />
                  </div>
                </div>
                <div className="min-w-0">
                  <Label>Coordinator Name (optional)</Label>
                  <Input className="w-full min-w-0" value={formData.coordinatorName} onChange={(e) => setFormData({ ...formData, coordinatorName: e.target.value })} />
                </div>
                {team.length > 0 && (
                  <div className="min-w-0">
                    <Label>Assigned Sales Agent</Label>
                    <Select value={formData.referredById} onValueChange={(v) => setFormData({ ...formData, referredById: v })}>
                      <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Select a sales representative..." /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">None</SelectItem>
                        {team.map((t: any) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.name} ({t.role?.replace(/_/g, ' ')})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {!isSalesRole ? (
                  <div className="min-w-0">
                    <Label>Status</Label>
                    <Select value={formData.status} onValueChange={(v) => setFormData({ ...formData, status: v })}>
                      <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pending_verification">Pending Ops Verification</SelectItem>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="pending_payment">Pending Payment</SelectItem>
                        <SelectItem value="active">Active</SelectItem>
                        <SelectItem value="inactive">Inactive</SelectItem>
                        <SelectItem value="suspended">Suspended</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300">
                    New centers created by Sales are automatically sent to <strong>Operations</strong> for verification and approval.
                  </div>
                )}
                <div className="min-w-0">
                  <Label>Branch</Label>
                  {(() => {
                    const branchState = resolveBranchSelectState(formData.branchName, orgBranches);
                    return (
                      <>
                        <Select
                          value={branchState.value}
                          onValueChange={(v) =>
                            setFormData({
                              ...formData,
                              branchName: v === EMPTY_BRANCH_VALUE ? '' : v
                            })
                          }
                        >
                          <SelectTrigger className="w-full min-w-0 mt-1">
                            <SelectValue placeholder="Select a branch..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={EMPTY_BRANCH_VALUE}>None</SelectItem>
                            {branchState.hasStaleValue && branchState.staleLabel && (
                              <SelectItem value={branchState.value} className="text-amber-600 dark:text-amber-400">
                                {branchState.staleLabel}
                              </SelectItem>
                            )}
                            {orgBranches.map((b) => (
                              <SelectItem key={b.id} value={b.name}>
                                {b.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {branchState.hasStaleValue && (
                          <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                            Saved branch does not match any active branch. Choose a valid branch or None before saving.
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground mt-1">
                          Only centers with a branch reach that branch's operations queue.
                        </p>
                      </>
                    );
                  })()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <Label>Associated Universities</Label>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {formData.universityIds.length} of {universities.length} selected
                    </span>
                  </div>
                  <Input
                    className="w-full min-w-0 mb-2"
                    placeholder="Search universities by name or code..."
                    value={uniSearch}
                    onChange={(e) => setUniSearch(e.target.value)}
                  />
                  <div className="max-h-40 overflow-y-auto overflow-x-hidden rounded-md border border-border p-2 space-y-1">
                    {(() => {
                      const filteredUnis = filterPickerOptions(universities, uniSearch);
                      if (filteredUnis.length === 0) {
                        return (
                          <p className="text-xs text-muted-foreground py-1">
                            {universities.length === 0 ? 'No universities available.' : 'No universities match your search.'}
                          </p>
                        );
                      }
                      return filteredUnis.map((u: any) => {
                        const checked = formData.universityIds.includes(u.id);
                        return (
                          <label key={u.id} className="flex items-center gap-2 w-full min-w-0 cursor-pointer hover:bg-muted/50 rounded px-1.5 py-1">
                            <Checkbox
                              className="shrink-0"
                              checked={checked}
                              onCheckedChange={(val) => {
                                setFormData({
                                  ...formData,
                                  universityIds: togglePickerSelection(formData.universityIds, u.id, Boolean(val))
                                });
                              }}
                            />
                            <span className="min-w-0 flex-1 truncate text-sm">{u.name}{u.code ? ` (${u.code})` : ''}</span>
                          </label>
                        );
                      });
                    })()}
                  </div>
                </div>
                <div className="min-w-0">
                  {(() => {
                    const basePrograms = formData.universityIds.length > 0
                      ? programs.filter((p: any) => formData.universityIds.includes(p.universityId) || formData.programIds.includes(p.id))
                      : programs;
                    const filteredPrograms = filterPickerOptions(basePrograms, progSearch);
                    return (
                      <>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <Label>Allowed Programs</Label>
                          <span className="text-xs text-muted-foreground shrink-0">
                            {formData.programIds.length} of {basePrograms.length} selected
                          </span>
                        </div>
                        <Input
                          className="w-full min-w-0 mb-2"
                          placeholder="Search programs by name or code..."
                          value={progSearch}
                          onChange={(e) => setProgSearch(e.target.value)}
                        />
                        <div className="max-h-44 overflow-y-auto overflow-x-hidden rounded-md border border-border p-2 space-y-1">
                          {filteredPrograms.length === 0 ? (
                            <p className="text-xs text-muted-foreground py-1">
                              {basePrograms.length === 0 ? 'No programs available.' : 'No programs match your search.'}
                            </p>
                          ) : filteredPrograms.map((p: any) => {
                            const checked = formData.programIds.includes(p.id);
                            return (
                              <label key={p.id} className="flex items-center gap-2 w-full min-w-0 cursor-pointer hover:bg-muted/50 rounded px-1.5 py-1">
                                <Checkbox
                                  className="shrink-0"
                                  checked={checked}
                                  onCheckedChange={(val) => {
                                    setFormData({
                                      ...formData,
                                      programIds: togglePickerSelection(formData.programIds, p.id, Boolean(val))
                                    });
                                  }}
                                />
                                <span className="min-w-0 flex-1 truncate text-sm">{p.name}{p.code ? ` (${p.code})` : ''}</span>
                              </label>
                            );
                          })}
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
              <div className="flex gap-2 px-6 py-4 border-t border-border shrink-0 bg-background">
                <Button type="submit" className="flex-1">Save</Button>
                <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* Credentials Dialog */}
      <Dialog open={showCreds} onOpenChange={setShowCreds}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-green-600">
              <CheckCircle2 className="w-5 h-5" />
              Center Created Successfully
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-sm text-muted-foreground">
              New center admin credentials have been generated. Please copy and share them with the center administrator.
            </p>
            <div className="space-y-3">
              <div className="p-3 bg-muted rounded-lg space-y-1">
                <Label className="text-xs text-muted-foreground">User ID</Label>
                <div className="flex items-center justify-between font-mono font-bold">
                  <span>{creds?.userId}</span>
                  <Button variant="ghost" size="sm" onClick={() => copyToClipboard(creds?.userId || '', 'User ID')}>
                    <Copy className="w-4 h-4" />
                  </Button>
                </div>
              </div>
              <div className="p-3 bg-muted rounded-lg space-y-1">
                <Label className="text-xs text-muted-foreground">Password</Label>
                <div className="flex items-center justify-between font-mono font-bold">
                  <span>{creds?.password}</span>
                  <Button variant="ghost" size="sm" onClick={() => copyToClipboard(creds?.password || '', 'Password')}>
                    <Copy className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </div>
            <p className="text-xs text-amber-600 bg-amber-50 p-2 rounded border border-amber-200">
              Note: This password will not be shown again. Ensure you have copied it correctly.
            </p>
          </div>
          <Button onClick={() => setShowCreds(false)} className="w-full">Done</Button>
        </DialogContent>
      </Dialog>

      {/* Status Filter Tabs */}
      <div className="flex gap-2 flex-wrap items-center">
        {[
          { key: 'all', label: 'All Centers', count: centerStatusCounts.total, dot: 'bg-primary' },
          { key: 'active', label: 'Active', count: centerStatusCounts.active, dot: 'bg-emerald-500' },
          { key: 'pending', label: 'Verification Pending', count: centerStatusCounts.pending, dot: 'bg-amber-500' },
          { key: 'deactive', label: 'Deactive / Inactive', count: centerStatusCounts.deactive, dot: 'bg-rose-500' }
        ].map(tab => (
          <button
            key={tab.key}
            onClick={() => setStatus(tab.key)}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer",
              statusFilter === tab.key 
                ? "bg-primary text-primary-foreground border-primary shadow-xs" 
                : "bg-background/80 hover:bg-muted text-muted-foreground border-border/70"
            )}
          >
            <span className={cn("w-2 h-2 rounded-full", tab.dot, statusFilter === tab.key && "ring-2 ring-white/50")} />
            <span>{tab.label}</span>
            <span className={cn(
              "text-[10px] px-1.5 py-0.2 rounded-full font-bold",
              statusFilter === tab.key ? "bg-white/20 text-white" : "bg-muted text-muted-foreground"
            )}>
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Branch-Grouped Center List */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <span>Study Centers ({pagination.total} total · {Object.keys(branchGroups).filter(k => k !== '__unassigned__').length} branches on this page)</span>
              {!initialLoading && loading && (
                <span className="text-xs font-normal text-muted-foreground">Refreshing...</span>
              )}
            </CardTitle>
            <div className="flex flex-col sm:flex-row flex-wrap gap-2 items-center">
              {!user?.branchId && !(user as any)?.designationRef?.branchId && !['branch_manager', 'center_admin', 'sales', 'sales_admin', 'sales_sub_admin', 'bde', 'bda', 'team_leader', 'counselor'].includes(user?.role || '') && existingBranchNames.length > 1 && (
                <>
                  <Select value={branchFilter} onValueChange={setBranchFilter}>
                    <SelectTrigger className="w-[175px] h-9 text-xs font-medium">
                      <SelectValue placeholder="All Branches" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Branches</SelectItem>
                      {existingBranchNames.map((bName) => (
                        <SelectItem key={bName} value={bName}>{bName}</SelectItem>
                      ))}
                      <SelectItem value="__unassigned__">Unassigned Centers</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={branchSort} onValueChange={(v: any) => setBranchSort(v)}>
                    <SelectTrigger className="w-[180px] h-9 text-xs font-medium">
                      <SelectValue placeholder="Sort Branches" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="name_asc">Sort: Branch (A → Z)</SelectItem>
                      <SelectItem value="name_desc">Sort: Branch (Z → A)</SelectItem>
                      <SelectItem value="count_desc">Sort: Most Centers</SelectItem>
                      <SelectItem value="count_asc">Sort: Least Centers</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              )}
              <Select value={universityFilter} onValueChange={setUniversityFilter}>
                <SelectTrigger className="w-[180px] h-9 text-xs font-medium">
                  <SelectValue placeholder="All Universities" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Universities</SelectItem>
                  {universities.map(u => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Search centers or branches…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 h-9"
                />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {initialLoading ? (
            <div className="text-center py-8">Loading...</div>
          ) : loading && Object.keys(branchGroups).length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">Refreshing...</div>
          ) : Object.keys(branchGroups).length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              {searchQuery ? 'No centers match your search.' : 'No study centers found'}
            </div>
          ) : (
            <div className={cn('space-y-3 transition-opacity', loading && 'opacity-60')}>
              {Object.entries(branchGroups)
                .sort(([a, listA], [b, listB]) => {
                  if (a === '__unassigned__') return 1;
                  if (b === '__unassigned__') return -1;
                  if (branchSort === 'name_desc') return b.localeCompare(a);
                  if (branchSort === 'count_desc') return listB.length - listA.length;
                  if (branchSort === 'count_asc') return listA.length - listB.length;
                  return a.localeCompare(b);
                })
                .map(([branchKey, branchCenters]) => {
                  const isUnassigned = branchKey === '__unassigned__';
                  const isExpanded = expandedBranches[branchKey] !== false; // default expanded
                  const allInternalMarks = branchCenters.every((c: any) => c.allowInternalMarks);
                  return (
                    <div key={branchKey} className="border rounded-xl overflow-hidden">
                      {/* Branch Header */}
                      <div
                        className={`flex items-center justify-between px-4 py-3 cursor-pointer select-none ${
                          isUnassigned ? 'bg-muted/40' : 'bg-primary/5 border-b border-primary/10'
                        }`}
                        onClick={() => setExpandedBranches(prev => ({ ...prev, [branchKey]: !isExpanded }))}
                      >
                        <div className="flex items-center gap-3">
                          {isExpanded
                            ? <ChevronDown className="w-4 h-4 text-muted-foreground" />
                            : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                          {isUnassigned
                            ? <Building2 className="w-4 h-4 text-muted-foreground" />
                            : <GitBranch className="w-4 h-4 text-primary" />}
                          <span className={`font-semibold text-sm ${isUnassigned ? 'text-muted-foreground' : 'text-foreground'}`}>
                            {isUnassigned ? 'Unassigned Centers' : branchKey}
                          </span>
                          <Badge variant="secondary" className="text-xs">{branchCenters.length} center{branchCenters.length !== 1 ? 's' : ''}</Badge>
                          {!isUnassigned && allInternalMarks && (
                            <Badge variant="outline" className="text-xs border-violet-400 text-violet-600 bg-violet-50">Internal Marks ✓</Badge>
                          )}
                        </div>
                        {!isUnassigned && (user?.role === 'org_admin' || user?.role === 'superadmin') && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex items-center gap-1.5 text-xs"
                            onClick={(e) => { e.stopPropagation(); handleOpenBranchConfig(branchKey, branchCenters); }}
                          >
                            <Settings className="w-3.5 h-3.5" />
                            Branch Settings
                          </Button>
                        )}
                      </div>

                      {/* Centers under this branch */}
                      {isExpanded && (
                        <div className="divide-y">
                          {branchCenters.map((c: any) => (
                            <div key={c.id} className="flex items-center justify-between px-4 py-3 hover:bg-muted/30 transition-colors">
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                                  <MapPin className="w-4 h-4 text-primary" />
                                </div>
                                <div>
                                  <div className="font-medium text-sm">{c.name}</div>
                                  <div className="text-xs text-muted-foreground">Code: {c.code}{c.email ? ` • ${c.email}` : ''}</div>
                                  {c.referrer && (
                                    <div className="text-xs text-muted-foreground mt-0.5">
                                      Agent: <span className="font-semibold text-foreground">{c.referrer.name}</span>
                                    </div>
                                  )}
                                  {c.address && <div className="text-xs text-muted-foreground">{c.address}</div>}
                                  {c.credentials && (user?.role === 'org_admin' || user?.role === 'superadmin' || user?.role === 'ceo') && (
                                    <div className="text-xs text-muted-foreground mt-1 p-1.5 bg-muted rounded border inline-block">
                                      <span className="font-semibold text-foreground">ID:</span> <span className="font-mono">{c.credentials.userId}</span>
                                      {' | '}<span className="font-semibold text-foreground">Pass:</span> <span className="font-mono">{c.credentials.password}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap justify-end">
                                <Badge className="text-xs capitalize">{c.status?.replace(/_/g, ' ')}</Badge>
                                {c.status !== 'active' && canApprove && (
                                  <Button
                                    variant="default"
                                    size="sm"
                                    className="h-8 gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-medium shadow-xs"
                                    onClick={() => handleApproveCenter(c)}
                                    title="Approve and activate this center"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve Center
                                  </Button>
                                )}
                                {onViewLedger && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-8 gap-1 text-xs border-purple-200 text-purple-700 hover:bg-purple-50"
                                    onClick={() => onViewLedger(c.id)}
                                    title="View Center Wallet Ledger"
                                  >
                                    <Wallet className="w-3.5 h-3.5" /> Ledger
                                  </Button>
                                )}
                                {c.allowInternalMarks && (
                                  <Badge variant="outline" className="text-xs border-violet-400 text-violet-600 bg-violet-50">Marks ✓</Badge>
                                )}
                                {canWrite && (
                                  <>
                                    {(user?.role === 'org_admin' || user?.role === 'superadmin') && (
                                      <Button variant="ghost" size="sm" onClick={() => handleOpenConfig(c)} title="Center Settings">
                                        <Settings className="w-3.5 h-3.5" />
                                      </Button>
                                    )}
                                    <Button variant="ghost" size="sm" onClick={() => handleEdit(c)}><Edit className="w-4 h-4" /></Button>
                                    <Button variant="ghost" size="sm" onClick={() => handleDelete(c.id)}><Trash2 className="w-4 h-4" /></Button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
          <PaginationBar
            pagination={pagination}
            onPageChange={(nextPage) => fetchCenters(nextPage)}
            className="mt-4 border-t pt-4"
          />
        </CardContent>
      </Card>

      <Dialog open={isImportDialogOpen} onOpenChange={setIsImportDialogOpen}>
        <DialogContent className="max-h-[90vh] flex flex-col p-0 gap-0 sm:max-w-2xl">
          <DialogHeader className="p-6 pb-4 border-b">
            <DialogTitle>Bulk Import Study Centers</DialogTitle>
            <DialogDescription>
              Upload an Excel (.xlsx, .xls) or CSV file containing study center details.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Step 1: Template and File Upload */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-lg border bg-muted/40">
              <div className="space-y-1">
                <h4 className="font-semibold text-sm">Need a template?</h4>
                <p className="text-xs text-muted-foreground">Download the Excel template to prepare your study center details.</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={downloadTemplate} className="w-full sm:w-auto">
                <Download className="w-4 h-4 mr-2" />
                Download Template
              </Button>
            </div>

            <div className="space-y-2">
              <Label htmlFor="importSalesUser" className="text-sm font-semibold">Assign Sales User <span className="text-muted-foreground font-normal">(optional — applied to all imported centers)</span></Label>
              <Select
                value={importReferredById || '__none__'}
                onValueChange={(v) => setImportReferredById(v === '__none__' ? '' : v)}
              >
                <SelectTrigger id="importSalesUser">
                  <SelectValue placeholder="Select a sales user (optional)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">— None —</SelectItem>
                  {salesTeam.map((m: any) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name} <span className="text-muted-foreground text-xs ml-1">({m.role?.replace(/_/g, ' ')})</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="importCentersFile" className="text-sm font-semibold">Select Excel/CSV File</Label>
              <Input
                id="importCentersFile"
                type="file"
                accept=".xlsx, .xls, .csv"
                onChange={handleFileUpload}
                className="cursor-pointer"
              />
            </div>

            {/* Validation Errors */}
            {importErrors.length > 0 && (
              <div className="p-4 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-sm space-y-2">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4" />
                  Please fix the following {importErrors.length} errors in your file:
                </div>
                <ul className="list-disc pl-5 space-y-1 text-xs max-h-40 overflow-y-auto">
                  {importErrors.map((err, idx) => (
                    <li key={idx}>
                      <strong>Row {err.row}:</strong> {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Summary display after import */}
            {importSummary && (
              <div className={`p-4 rounded-lg border text-sm space-y-3 ${importSummary.failedCount > 0 ? 'bg-amber-500/10 border-amber-500/20 text-amber-800 dark:text-amber-300' : 'bg-green-500/10 border-green-500/20 text-green-800 dark:text-green-300'}`}>
                <div className="flex items-center gap-2 font-semibold text-base">
                  <CheckCircle2 className="w-5 h-5 text-green-500" />
                  Import Completed
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
                  <div className="p-2 rounded bg-background/50">
                    <div className="font-bold text-lg">{importSummary.total}</div>
                    <div className="text-xs text-muted-foreground">Total Rows</div>
                  </div>
                  <div className="p-2 rounded bg-background/50">
                    <div className="font-bold text-lg text-green-600 dark:text-green-400">{importSummary.successCount}</div>
                    <div className="text-xs text-muted-foreground">Succeeded</div>
                  </div>
                  <div className="p-2 rounded bg-background/50">
                    <div className="font-bold text-lg text-destructive">{importSummary.failedCount}</div>
                    <div className="text-xs text-muted-foreground">Failed</div>
                  </div>
                </div>

                {importSummary.errors.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-muted">
                    <div className="font-semibold text-xs">Import Warnings/Failures:</div>
                    <ul className="list-disc pl-5 space-y-1 text-xs max-h-40 overflow-y-auto">
                      {importSummary.errors.map((err: any, idx: number) => (
                        <li key={idx}>
                          <strong>Row {err.row} (Code: {err.code}):</strong> {err.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Preview parsed centers */}
            {importCenters.length > 0 && !importSummary && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold text-sm">Preview ({importCenters.length} centers parsed)</h4>
                </div>
                <div className="rounded-md border max-h-60 overflow-auto">
<div className="overflow-x-auto w-full">
<table className="w-full text-sm">
                    <thead className="bg-muted/80 sticky top-0 font-semibold text-muted-foreground border-b text-left">
                      <tr>
                        <th className="p-2 pl-3">Row</th>
                        <th className="p-2">Name</th>
                        <th className="p-2">Code</th>
                        <th className="p-2">Email</th>
                        <th className="p-2">Contact</th>
                        <th className="p-2">Location</th>
                        <th className="p-2">Sales User</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {importCenters.map((c, idx) => {
                        const assignedSales = salesTeam.find((m: any) => m.id === importReferredById);
                        return (
                          <tr key={idx} className="hover:bg-muted/30">
                            <td className="p-2 pl-3 text-muted-foreground text-xs">{idx + 2}</td>
                            <td className="p-2 font-medium">{c.name}</td>
                            <td className="p-2 font-mono text-xs">{c.code}</td>
                            <td className="p-2 text-xs truncate max-w-[150px]">{c.email}</td>
                            <td className="p-2 text-xs">{c.contact || '-'}</td>
                            <td className="p-2 text-xs text-muted-foreground">
                              {c.city || c.state ? `${c.city}, ${c.state}` : '-'}
                            </td>
                            <td className="p-2 text-xs">
                              {assignedSales
                                ? <span className="text-primary font-medium">{assignedSales.name}</span>
                                : <span className="text-muted-foreground">—</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
</div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="p-6 pt-4 border-t bg-muted/20">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsImportDialogOpen(false)}
            >
              {importSummary ? 'Close' : 'Cancel'}
            </Button>
            {importCenters.length > 0 && !importSummary && (
              <Button
                type="button"
                onClick={handleImportSubmit}
                disabled={importErrors.length > 0 || importing}
              >
                {importing ? 'Importing...' : `Import ${importCenters.length} Centers`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Branch-Level Settings Dialog */}
      <Dialog open={branchConfigOpen} onOpenChange={setBranchConfigOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-primary" />
              Branch Settings — {branchConfigName}
            </DialogTitle>
            <DialogDescription>
              These settings will be applied to <strong>all centers</strong> under the "{branchConfigName}" branch simultaneously.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground border-b pb-2">Enrollment Form Fields</p>
            <div className="grid grid-cols-1 md:grid-cols-3 font-semibold text-xs text-muted-foreground pb-2">
              <span className="col-span-1">Field Name</span>
              <span className="col-span-2 text-right">Requirement Status</span>
            </div>
            {CUSTOMISABLE_FIELDS.map(field => (
              <div key={field.key} className="grid grid-cols-1 md:grid-cols-3 items-center border-b pb-3 pt-1 text-sm">
                <span className="col-span-1 font-medium">{field.label}</span>
                <div className="col-span-2 flex justify-end gap-3">
                  {['required', 'optional', 'hidden'].map(status => (
                    <label key={status} className="flex items-center gap-1.5 cursor-pointer text-xs">
                      <input
                        type="radio"
                        name={`branch-${field.key}`}
                        value={status}
                        checked={branchFieldConfig[field.key] === status}
                        onChange={() => setBranchFieldConfig({ ...branchFieldConfig, [field.key]: status as 'required' | 'optional' | 'hidden' })}
                        className="h-3.5 w-3.5 text-primary focus:ring-primary border-gray-300"
                      />
                      <span className="capitalize">{status}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <div className="border-t pt-4 mt-2 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground pb-1">Feature Access</p>
              <div className="flex items-start gap-3 p-3 rounded-xl border bg-violet-50/60 border-violet-200">
                <input
                  id="branch-allow-internal-marks"
                  type="checkbox"
                  checked={branchAllowInternalMarks}
                  onChange={e => setBranchAllowInternalMarks(e.target.checked)}
                  className="mt-0.5 h-4 w-4 text-violet-600 rounded border-gray-300 focus:ring-violet-500 cursor-pointer"
                />
                <div>
                  <label htmlFor="branch-allow-internal-marks" className="text-sm font-semibold text-slate-800 cursor-pointer">
                    Enable Internal Marks
                  </label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Enables the <strong>Internal Marks</strong> tab for all centers in this branch.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="pt-2 border-t mt-4 gap-2">
            <Button type="button" variant="outline" onClick={() => setBranchConfigOpen(false)}>Cancel</Button>
            <Button type="button" onClick={handleSaveBranchConfig} className="flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5" />
              Apply to All Centers in Branch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Branch Settings</DialogTitle>
            <DialogDescription>
              Configure enrollment form fields and feature access for this study center branch.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground border-b pb-2">Enrollment Form Fields</p>
            <div className="grid grid-cols-1 md:grid-cols-3 font-semibold text-xs text-muted-foreground pb-2">
              <span className="col-span-1">Field Name</span>
              <span className="col-span-2 text-right">Requirement Status</span>
            </div>

            {CUSTOMISABLE_FIELDS.map(field => (
              <div key={field.key} className="grid grid-cols-1 md:grid-cols-3 items-center border-b pb-3 pt-1 text-sm">
                <span className="col-span-1 font-medium">{field.label}</span>
                <div className="col-span-2 flex justify-end gap-3">
                  {['required', 'optional', 'hidden'].map(status => (
                    <label key={status} className="flex items-center gap-1.5 cursor-pointer text-xs">
                      <input
                        type="radio"
                        name={field.key}
                        value={status}
                        checked={fieldConfig[field.key] === status}
                        onChange={() => setFieldConfig({ ...fieldConfig, [field.key]: status } as Record<string, 'hidden' | 'required' | 'optional'>)}
                        className="h-3.5 w-3.5 text-primary focus:ring-primary border-gray-300"
                      />
                      <span className="capitalize">{status}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}

            <div className="border-t pt-4 mt-2 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground pb-1">Feature Access</p>
              <div className="flex items-start gap-3 p-3 rounded-xl border bg-violet-50/60 border-violet-200">
                <input
                  id="allow-internal-marks"
                  type="checkbox"
                  checked={allowInternalMarks}
                  onChange={e => setAllowInternalMarks(e.target.checked)}
                  className="mt-0.5 h-4 w-4 text-violet-600 rounded border-gray-300 focus:ring-violet-500 cursor-pointer"
                />
                <div>
                  <label htmlFor="allow-internal-marks" className="text-sm font-semibold text-slate-800 cursor-pointer">
                    Enable Internal Marks
                  </label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    When enabled, the <strong>Internal Marks</strong> tab will appear in this branch's Study Center Portal for submitting student marks.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="pt-2 border-t mt-4">
            <Button type="button" variant="outline" onClick={() => setConfigOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={handleSaveConfig}>
              Save Config
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PaginationBar pagination={pagination} onPageChange={(p) => fetchCenters(p)} />
    </div>
  );
}
