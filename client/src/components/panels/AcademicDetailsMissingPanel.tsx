import { useState, useEffect, useCallback } from 'react';
import { GraduationCap, Search, RefreshCw, Edit } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import {
  AcademicAnswersEditDialog,
  type AcademicAnswerItem,
  type AcademicQuestionItem,
} from './AcademicAnswersEditDialog';

interface MissingAcademicRow {
  studentId: string | null;
  enrollmentId: string;
  admissionNumber?: string | null;
  studentName: string;
  studentEmail: string;
  studyCenter?: { id: string; name: string; code?: string };
  session?: { id: string; name: string };
  program: { id: string; name: string; code?: string; categoryId?: string | null };
  category: { id: string; name: string; code?: string };
  academicAnswers: AcademicAnswerItem[];
  questions: AcademicQuestionItem[];
  totalRequired: number;
  missingCount: number;
  missingQuestions: Array<{ questionId: string; level: string; label: string }>;
}

export function AcademicDetailsMissingPanel() {
  const { user } = useAuth();
  const isCenterAdmin = user?.role === 'center_admin';
  const canEdit =
    ['org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'].includes(user?.role || '') ||
    (isCenterAdmin && Boolean((user as any)?.studyCenterId));

  const [rows, setRows] = useState<MissingAcademicRow[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [centers, setCenters] = useState<any[]>([]);
  const [sessionFilter, setSessionFilter] = useState('all');
  const [centerFilter, setCenterFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [editTarget, setEditTarget] = useState<MissingAcademicRow | null>(null);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const params: any = {};
      if (!isCenterAdmin && centerFilter !== 'all') params.centerId = centerFilter;
      if (sessionFilter !== 'all') params.sessionId = sessionFilter;
      const res = await api.get('/students/academic-answers-missing', { params });
      setRows(res.data.data || []);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to load missing academic details');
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

  const filtered = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (r.studentName || '').toLowerCase().includes(q) ||
      (r.admissionNumber || '').toLowerCase().includes(q) ||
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
            <GraduationCap className="w-5 h-5 text-amber-500" />
            Academic Details Missing
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Students whose program category asks required academic questions they have not answered yet.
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
                placeholder="Search student, admission no, or program..."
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
              No students with missing academic details.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="py-2.5 px-4 font-medium">Student</th>
                    {!isCenterAdmin && <th className="py-2.5 px-3 font-medium">Center</th>}
                    <th className="py-2.5 px-3 font-medium">Program &amp; Category</th>
                    <th className="py-2.5 px-3 font-medium">Missing answers</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((row) => (
                    <tr key={row.enrollmentId} className="hover:bg-muted/30">
                      <td className="py-3 px-4">
                        <p className="font-medium">{row.studentName}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.admissionNumber || row.studentEmail}
                        </p>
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
                          {row.missingQuestions.map((q) => (
                            <Badge
                              key={q.questionId}
                              variant="outline"
                              className="text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30"
                            >
                              {q.label}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {canEdit && row.studentId ? (
                          <Button size="sm" variant="outline" onClick={() => setEditTarget(row)}>
                            <Edit className="w-3.5 h-3.5 mr-1.5" />
                            Edit details
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <AcademicAnswersEditDialog
        open={Boolean(editTarget)}
        onOpenChange={(open) => { if (!open) setEditTarget(null); }}
        studentId={editTarget?.studentId || null}
        studentName={editTarget?.studentName || ''}
        programId={editTarget?.program?.id || null}
        categoryId={editTarget?.category?.id || null}
        categoryName={editTarget?.category?.name || null}
        initialAnswers={editTarget?.academicAnswers || []}
        initialQuestions={editTarget?.questions || []}
        onSaved={() => {
          setEditTarget(null);
          fetchReport();
        }}
      />
    </div>
  );
}
