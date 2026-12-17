import { useState, useEffect, useCallback } from 'react';
import {
  FileWarning, Search, Upload, CheckCircle2, XCircle, ShieldOff, RefreshCw, Eye
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import api from '@/lib/api';
import { openPrivateUpload } from '@/lib/privateUploads';
import { useAuth } from '@/hooks/useAuth';

interface PendingRow {
  enrollmentId: string;
  enrollmentNumber?: string | null;
  studentName: string;
  studentEmail: string;
  studentPhone?: string;
  studyCenter?: { id: string; name: string; code?: string };
  session?: { id: string; name: string };
  program: { id: string; name: string; code?: string };
  category: { id: string; name: string; enforceBlock: boolean };
  totalRequired: number;
  missingCount: number;
  rejectedCount: number;
  missingDocuments: Array<{ requirementId: string; name: string; status: string; note?: string | null }>;
}

interface ChecklistItem {
  requirementId: string;
  name: string;
  helpText?: string | null;
  kind: 'upload' | 'form';
  isRequired: boolean;
  allowedTypes: string[];
  maxSizeMb: number;
  formFields: Array<{ label: string; type: string; required: boolean }>;
  status: string;
  fileUrl?: string | null;
  fileName?: string | null;
  formData?: Record<string, any> | null;
  note?: string | null;
}

const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  uploaded: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  verified: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  rejected: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30',
  exempt: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
};

export function DocumentsPendingPanel() {
  const { user } = useAuth();
  const isCenterAdmin = user?.role === 'center_admin';
  const canUpload =
    isCenterAdmin ||
    Boolean((user as any)?.studyCenterId) ||
    ['sales_admin', 'sales_sub_admin', 'bde', 'bda', 'team_leader', 'sales', 'counselor'].includes(user?.role || '');
  const canVerify = ['finance_admin', 'finance_sub_admin', 'finance', 'org_admin', 'superadmin'].includes(user?.role || '');

  const [rows, setRows] = useState<PendingRow[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [centers, setCenters] = useState<any[]>([]);
  const [sessionFilter, setSessionFilter] = useState('all');
  const [centerFilter, setCenterFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Detail modal
  const [selectedRow, setSelectedRow] = useState<PendingRow | null>(null);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [loadingChecklist, setLoadingChecklist] = useState(false);
  const [uploadingReqId, setUploadingReqId] = useState<string | null>(null);
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({});

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const params: any = {};
      if (!isCenterAdmin && centerFilter !== 'all') params.centerId = centerFilter;
      if (sessionFilter !== 'all') params.sessionId = sessionFilter;
      const res = await api.get('/reports/documents-pending', { params });
      setRows(res.data.data || []);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to load pending documents report');
    } finally {
      setLoading(false);
    }
  }, [isCenterAdmin, centerFilter, sessionFilter]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  useEffect(() => {
    api.get('/operations/sessions').then((r) => setSessions(r.data.data || [])).catch(() => {});
    if (!isCenterAdmin) {
      api.get('/operations/centers/options').then((r) => setCenters(r.data.data || [])).catch(() => {});
    }
  }, [isCenterAdmin]);

  const openChecklist = async (row: PendingRow) => {
    setSelectedRow(row);
    setLoadingChecklist(true);
    try {
      const res = await api.get(`/enrollments/${row.enrollmentId}/documents`);
      setChecklist(res.data.data?.items || []);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to load student checklist');
    } finally {
      setLoadingChecklist(false);
    }
  };

  const handleFileUpload = async (requirementId: string, file: File) => {
    if (!selectedRow) return;
    setUploadingReqId(requirementId);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.post(`/enrollments/${selectedRow.enrollmentId}/documents/${requirementId}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('Document uploaded');
      await openChecklist(selectedRow);
      fetchReport();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Upload failed');
    } finally {
      setUploadingReqId(null);
    }
  };

  const handleStatusUpdate = async (requirementId: string, status: 'verified' | 'rejected' | 'exempt') => {
    if (!selectedRow) return;
    const note = (noteInputs[requirementId] || '').trim();
    if ((status === 'rejected' || status === 'exempt') && !note) {
      toast.error(`Please enter a note before marking as ${status}`);
      return;
    }
    try {
      const res = await api.patch(`/enrollments/${selectedRow.enrollmentId}/documents/${requirementId}/status`, {
        status,
        note: note || undefined,
      });
      if (res.data?.stageAdvanced && res.data?.enrollmentStatus) {
        const nextStageLabel = String(res.data.enrollmentStatus).replace(/_/g, ' ');
        toast.success(`All required documents verified. Enrollment moved to ${nextStageLabel}.`);
        setSelectedRow(null);
        fetchReport();
        return;
      }
      toast.success(`Marked as ${status}`);
      await openChecklist(selectedRow);
      fetchReport();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update status');
    }
  };

  const filtered = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (r.studentName || '').toLowerCase().includes(q) ||
      (r.studentEmail || '').toLowerCase().includes(q) ||
      (r.program?.name || '').toLowerCase().includes(q) ||
      (r.studyCenter?.name || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <FileWarning className="w-5 h-5 text-amber-500" />
            Documents Pending
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Students with missing or rejected required documents based on their program category.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchReport} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search student, email, or program..."
                className="pl-9"
              />
            </div>
            {!isCenterAdmin && centers.length > 0 && (
              <Select value={centerFilter} onValueChange={setCenterFilter}>
                <SelectTrigger className="w-52"><SelectValue placeholder="All Study Centers" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Study Centers</SelectItem>
                  {centers.map((c: any) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={sessionFilter} onValueChange={setSessionFilter}>
              <SelectTrigger className="w-44"><SelectValue placeholder="All Sessions" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sessions</SelectItem>
                {sessions.map((s: any) => (
                  <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-6 space-y-2">
              <div className="h-10 bg-muted rounded animate-pulse" />
              <div className="h-10 bg-muted rounded animate-pulse" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              No students with missing or rejected required documents.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="py-2.5 px-4 font-medium">Student</th>
                    {!isCenterAdmin && <th className="py-2.5 px-3 font-medium">Center</th>}
                    <th className="py-2.5 px-3 font-medium">Program & Category</th>
                    <th className="py-2.5 px-3 font-medium">Missing / Rejected</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((row) => (
                    <tr key={row.enrollmentId} className="hover:bg-muted/30">
                      <td className="py-3 px-4">
                        <p className="font-medium">{row.studentName}</p>
                        <p className="text-xs text-muted-foreground">{row.studentEmail}</p>
                      </td>
                      {!isCenterAdmin && (
                        <td className="py-3 px-3 text-xs">{row.studyCenter?.name || '—'}</td>
                      )}
                      <td className="py-3 px-3">
                        <p className="text-sm">{row.program.name}</p>
                        <Badge variant="outline" className="text-[10px] mt-0.5">{row.category.name}</Badge>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1">
                          {row.missingDocuments.map((d) => (
                            <Badge
                              key={d.requirementId}
                              variant="outline"
                              className={`text-[10px] ${d.status === 'rejected' ? STATUS_BADGE.rejected : STATUS_BADGE.pending}`}
                            >
                              {d.name}{d.status === 'rejected' ? ' (Rejected)' : ''}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button size="sm" variant="outline" onClick={() => openChecklist(row)}>
                          <Eye className="w-3.5 h-3.5 mr-1.5" />
                          Checklist
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(selectedRow)} onOpenChange={(open) => { if (!open) setSelectedRow(null); }}>
        <DialogContent className="sm:max-w-xl max-h-[85vh] flex flex-col p-0 gap-0 overflow-hidden">
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border shrink-0">
            <DialogTitle>{selectedRow?.studentName} — Document Checklist</DialogTitle>
            <DialogDescription>
              {selectedRow?.program.name} · Category: {selectedRow?.category.name}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-3">
            {loadingChecklist ? (
              <div className="h-24 bg-muted rounded animate-pulse" />
            ) : (
              checklist.map((item) => (
                <div key={item.requirementId} className="p-3.5 rounded-lg border border-border space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">{item.name}</span>
                        {!item.isRequired && (
                          <Badge variant="secondary" className="text-[10px]">Optional</Badge>
                        )}
                      </div>
                      {item.helpText && <p className="text-xs text-muted-foreground">{item.helpText}</p>}
                    </div>
                    <Badge variant="outline" className={`text-[11px] capitalize ${STATUS_BADGE[item.status] || ''}`}>
                      {item.status}
                    </Badge>
                  </div>

                  {item.status === 'rejected' && (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      Rejected — must be replaced.{item.note ? ` Reason: ${item.note}` : ''}
                    </p>
                  )}
                  {item.status === 'exempt' && item.note && (
                    <p className="text-xs text-purple-600 dark:text-purple-300">Exemption note: {item.note}</p>
                  )}
                  {item.fileUrl && (
                    <button
                      type="button"
                      onClick={() => openPrivateUpload(item.fileUrl)}
                      className="text-xs text-primary underline inline-block cursor-pointer"
                    >
                      View uploaded file ({item.fileName || 'document'})
                    </button>
                  )}

                  {canUpload && item.kind === 'upload' && (
                    <div className="pt-1">
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-primary cursor-pointer hover:underline">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{uploadingReqId === item.requirementId ? 'Uploading...' : (item.fileUrl ? 'Re-upload file' : 'Upload file')}</span>
                        <input
                          type="file"
                          className="hidden"
                          disabled={uploadingReqId === item.requirementId}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleFileUpload(item.requirementId, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  )}

                  {canVerify && (
                    <div className="pt-2 border-t border-border/60 space-y-2">
                      <div>
                        <Label className="text-xs">Reviewer Note (required for Reject or Exempt)</Label>
                        <Input
                          value={noteInputs[item.requirementId] || ''}
                          onChange={(e) => setNoteInputs({ ...noteInputs, [item.requirementId]: e.target.value })}
                          placeholder="Enter reason..."
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleStatusUpdate(item.requirementId, 'verified')}>
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-600" /> Verify
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleStatusUpdate(item.requirementId, 'rejected')}>
                          <XCircle className="w-3.5 h-3.5 mr-1 text-red-600" /> Reject
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleStatusUpdate(item.requirementId, 'exempt')}>
                          <ShieldOff className="w-3.5 h-3.5 mr-1 text-purple-600" /> Exempt
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
