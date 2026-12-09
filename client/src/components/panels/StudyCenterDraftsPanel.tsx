import { useState, useEffect } from 'react';
import { Eye } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DataGrid } from '@/components/ui/data-grid';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import api from '@/lib/api';
import { formatDateDMY } from '@/lib/utils';
import { toast } from 'sonner';

export function StudyCenterDraftsPanel({
  onNavigate,
  readOnly = false,
}: {
  onNavigate?: (tab: string) => void;
  readOnly?: boolean;
}) {
  const [drafts, setDrafts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewingDraft, setViewingDraft] = useState<any | null>(null);

  useEffect(() => {
    fetchDrafts();
  }, []);

  const fetchDrafts = async () => {
    setLoading(true);
    try {
      const res = await api.get('/enrollment/drafts');

      const formattedDrafts = (res.data.data || []).map((d: any) => ({
        id: d.id,
        createdAt: new Date(d.createdAt).toLocaleDateString(),
        centreName: d.studyCenter?.name || d.studyCenter?.code || '—',
        studentName: d.data?.studentName || d.data?.form?.studentName || 'Not specified',
        programName: d.data?.programName || d.data?.form?.programName || 'Not specified',
        _rawData: d.data,
        _studyCenter: d.studyCenter || null,
      }));
      setDrafts(formattedDrafts);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to fetch drafts');
    } finally {
      setLoading(false);
    }
  };

  const deleteDraft = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this draft?')) return;
    try {
      await api.delete(`/enrollment/drafts/${id}`);
      toast.success('Draft deleted');
      fetchDrafts();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete draft');
    }
  };

  const resumeDraft = (id: string, row: any) => {
    // Put draft data in sessionStorage so EnrollStudentPanel can pick it up
    sessionStorage.setItem('enrollment_draft_resume', JSON.stringify({ id, ...row._rawData }));
    if (onNavigate) {
      onNavigate('enroll');
    }
  };

  const columns = [
    { key: 'createdAt', label: 'Started On', type: 'date' as const },
    { key: 'studentName', label: 'Student Name', type: 'text' as const },
    { key: 'programName', label: 'Program', type: 'text' as const },
  ];

  const viewForm = viewingDraft?._rawData?.form || viewingDraft?._rawData || {};

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold tracking-tight">
          {readOnly ? 'Enrollment Drafts' : 'Saved Drafts'}
        </h2>
      </div>
      <Card>
        <CardContent className="p-0">
          {!readOnly ? (
            <DataGrid
              columns={columns}
              data={drafts}
              loading={loading}
              onEdit={resumeDraft}
              onDelete={deleteDraft}
            />
          ) : loading ? (
            <div className="flex flex-col items-center justify-center h-64 gap-4">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
              <div className="text-sm text-muted-foreground animate-pulse">Loading drafts...</div>
            </div>
          ) : drafts.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-center px-4">
              <div className="text-base font-semibold text-foreground mb-1">No drafts found</div>
              <div className="text-sm text-muted-foreground">
                There are no saved enrollment drafts available for your scope.
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    <th className="py-3 px-4">Started On</th>
                    <th className="py-3 px-4">Centre</th>
                    <th className="py-3 px-4">Student Name</th>
                    <th className="py-3 px-4">Program</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {drafts.map((row) => (
                    <tr key={row.id} className="border-b last:border-b-0 hover:bg-muted/30">
                      <td className="py-3 px-4 whitespace-nowrap">{row.createdAt}</td>
                      <td className="py-3 px-4 font-medium">{row.centreName}</td>
                      <td className="py-3 px-4">{row.studentName}</td>
                      <td className="py-3 px-4">{row.programName}</td>
                      <td className="py-3 px-4 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setViewingDraft(row)}
                          className="gap-1.5"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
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

      {readOnly && (
        <Dialog open={Boolean(viewingDraft)} onOpenChange={(open) => !open && setViewingDraft(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Enrollment Draft Details</DialogTitle>
              <DialogDescription>
                Read-only view of the saved draft submitted by the study centre.
              </DialogDescription>
            </DialogHeader>
            {viewingDraft && (
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-muted/40 border">
                  <div>
                    <p className="text-xs text-muted-foreground">Started On</p>
                    <p className="font-medium">{viewingDraft.createdAt}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Centre</p>
                    <p className="font-medium">{viewingDraft.centreName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Student Name</p>
                    <p className="font-medium">{viewForm.studentName || viewingDraft.studentName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Program</p>
                    <p className="font-medium">{viewingDraft.programName}</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs text-muted-foreground">Email</p>
                    <p className="font-medium break-words">{viewForm.studentEmail || '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Phone</p>
                    <p className="font-medium">{viewForm.studentPhone || '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Date of Birth</p>
                    <p className="font-medium">{formatDateDMY(viewForm.dob) || '—'}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground">Address</p>
                    <p className="font-medium break-words">{viewForm.studentAddress || '—'}</p>
                  </div>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
