import { useState, useEffect } from 'react';
import { RefreshCw, CheckCircle, XCircle, Mail, Phone, MapPin, GraduationCap, FileText, Calendar, ShieldAlert } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn, formatDateDMY } from '@/lib/utils';
import api from '@/lib/api';
import { PrivateUploadImg, openPrivateUpload } from '@/lib/privateUploads';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';

interface Enrollment {
  id: string;
  enrollmentNumber?: string;
  studentName: string;
  studentEmail: string;
  studentPhone?: string;
  studentAddress?: string;
  studentPhoto?: string;
  programId: string;
  studyCenterId: string;
  status: string;
  createdAt: string;
  departmentRemarks?: string;
  specialisation?: string;
  abcId?: string;
  debId?: string;
  aadhaarNumber?: string;
  dob?: string;
  gender?: string;
  religion?: string;
  caste?: string;
  maritalStatus?: string;
  currentlyWorking?: string;
  fatherName?: string;
  motherName?: string;
  parentMobile?: string;
  pincode?: string;
  alternativePhone?: string;
  admissionDate?: string;
  program?: { name: string; code: string; university?: { id: string; name: string } };
  studyCenter?: { id: string; name: string; branchId?: string | null; branchName?: string };
  branchId?: string | null;
  branchName?: string;
  session?: { name: string };
  documents?: { name: string; url: string; status?: string; remarks?: string }[];
  educationalDetails?: { qualification: string; institution: string; boardUniversity?: string; passingYear: string; year?: string; percentage?: string; subject?: string }[];
}

const STATUS_COLOR: Record<string, string> = {
  payment_pending: 'bg-muted text-muted-foreground',
  document_review: 'bg-info/10 text-info',
  pending_doc_review: 'bg-info/10 text-info',
  dept_review: 'bg-warning/10 text-warning',
  finance_review: 'bg-orange-100 text-orange-700',
  pending_finance_review: 'bg-orange-100 text-orange-700',
  enrolled: 'bg-success/10 text-success',
  rejected: 'bg-destructive/10 text-destructive',
};

export function DeptEnrollmentReviewPanel() {
  const { user } = useAuth();
  const isReadOnlyReviewer = user?.role === 'branch_manager';
  const isUserInBranch = Boolean(user?.branchId || (user as any)?.designationRef?.branchId || user?.role === 'branch_manager' || user?.role === 'center_admin');
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'pending' | 'history'>('pending');
  const [rejectDialog, setRejectDialog] = useState<{ open: boolean; id: string }>({ open: false, id: '' });
  const [remarks, setRemarks] = useState('');
  const [selectedEnrollment, setSelectedEnrollment] = useState<Enrollment | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [branchSort, setBranchSort] = useState<'latest' | 'branch_asc' | 'branch_desc'>('latest');
  const [branches, setBranches] = useState<{ id: string; name: string; centerIds?: string[] }[]>([]);
  const [universityFilter, setUniversityFilter] = useState('all');
  const [centerFilter, setCenterFilter] = useState('all');
  const [programFilter, setProgramFilter] = useState('all');
  const [unassignedCount, setUnassignedCount] = useState<number>(0);

  const fetch = async () => {
    setLoading(true);
    try {
      const [res, bRes, unassignedRes] = await Promise.all([
        api.get(`/enrollment/review?history=${activeTab === 'history'}`),
        api.get('/org/branches').catch(() => ({ data: { data: [] } })),
        user?.role === 'ops_admin'
          ? api.get('/enrollment/review/unassigned-count').catch(() => ({ data: { data: { count: 0 } } }))
          : Promise.resolve({ data: { data: { count: 0 } } }),
      ]);
      setEnrollments(res.data.data || []);
      setBranches(bRes.data.data || []);
      setUnassignedCount(Number(unassignedRes?.data?.data?.count || 0));
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetch(); }, [activeTab]);

  const handleApprove = async (id: string) => {
    try {
      await api.put(`/enrollment/review/${id}/approve`);
      toast.success('Enrollment approved — forwarded to Finance');
      setSelectedEnrollment(null);
      fetch();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to approve');
    }
  };

  const handleReject = async () => {
    try {
      await api.put(`/enrollment/review/${rejectDialog.id}/reject`, { remarks });
      toast.success('Enrollment rejected');
      setRejectDialog({ open: false, id: '' });
      setSelectedEnrollment(null);
      setRemarks('');
      fetch();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to reject');
    }
  };

  const handleDocumentStatus = async (enrollmentId: string, docName: string, status: string, docRemarks: string = '') => {
    try {
      await api.put(`/enrollment/review/${enrollmentId}/document`, { docName, status, remarks: docRemarks });
      toast.success(`Document ${docName} marked as ${status}`);
      // Update local state
      if (selectedEnrollment && selectedEnrollment.id === enrollmentId) {
        setSelectedEnrollment({
          ...selectedEnrollment,
          documents: selectedEnrollment.documents?.map(d => d.name === docName ? { ...d, status, remarks: docRemarks } : d)
        });
      }
      fetch();
    } catch (e: any) {
      toast.error(e.response?.data?.message || `Failed to update document status`);
    }
  };

  const getProgramName = (e: Enrollment) =>
    e.program && typeof e.program === 'object'
      ? `${e.program.name} (${e.program.code})`
      : (typeof e.programId === 'object' ? `${(e.programId as any).name} (${(e.programId as any).code})` : e.programId);

  const getCenterName = (e: Enrollment) =>
    e.studyCenter && typeof e.studyCenter === 'object'
      ? e.studyCenter.name
      : (typeof e.studyCenterId === 'object' ? (e.studyCenterId as any).name : e.studyCenterId);

  const getBranchName = (e: Enrollment) => {
    if (e.branchName) return e.branchName;
    if (e.studyCenter?.branchName) return e.studyCenter.branchName;
    const cid = e.studyCenter?.id || e.studyCenterId;
    const b = branches.find(br => (br.centerIds || []).includes(cid));
    return b?.name || 'Unassigned';
  };

  const getBranchId = (e: Enrollment) => {
    if (e.branchId) return e.branchId;
    if (e.studyCenter?.branchId) return e.studyCenter.branchId;
    const cid = e.studyCenter?.id || e.studyCenterId;
    const b = branches.find(br => (br.centerIds || []).includes(cid));
    return b?.id || 'unassigned';
  };

  const uniqueUniversities = Array.from(new Set(enrollments.filter(e => e.program?.university).map(e => JSON.stringify({ id: e.program!.university!.id, name: e.program!.university!.name })))).map(s => JSON.parse(s));
  const uniqueCenters = Array.from(new Set(enrollments.filter(e => e.studyCenter).map(e => JSON.stringify({ id: e.studyCenter!.id, name: e.studyCenter!.name })))).map(s => JSON.parse(s));
  const uniquePrograms = Array.from(new Set(enrollments.filter(e => e.program).map(e => JSON.stringify({ id: e.programId, name: `${e.program!.name} (${e.program!.code})` })))).map(s => JSON.parse(s));

  const filteredEnrollments = enrollments
    .filter(e => {
      if (branchFilter !== 'all') {
        const bId = getBranchId(e);
        const bName = getBranchName(e);
        if (branchFilter === 'unassigned') {
          if (bId !== 'unassigned' && bName !== 'Unassigned') return false;
        } else if (bId !== branchFilter && bName !== branchFilter) {
          return false;
        }
      }
      if (universityFilter !== 'all' && e.program?.university?.id !== universityFilter) return false;
      if (centerFilter !== 'all' && (e.studyCenter?.id !== centerFilter && e.studyCenterId !== centerFilter)) return false;
      if (programFilter !== 'all' && e.programId !== programFilter) return false;
      
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          e.studentName.toLowerCase().includes(q) ||
          e.studentEmail.toLowerCase().includes(q) ||
          (e.enrollmentNumber || '').toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => {
      if (branchSort === 'branch_asc') {
        return getBranchName(a).localeCompare(getBranchName(b));
      }
      if (branchSort === 'branch_desc') {
        return getBranchName(b).localeCompare(getBranchName(a));
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Enrollment Review</h2>
          <p className="text-muted-foreground text-sm mt-1">Review and approve student enrollments before finance processing.</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetch} disabled={loading}>
          <RefreshCw className={cn('w-4 h-4 mr-2', loading && 'animate-spin')} />Refresh
        </Button>
      </div>

      {user?.role === 'ops_admin' && unassignedCount > 0 && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-200 text-sm">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span className="font-medium">
            {unassignedCount} {unassignedCount === 1 ? 'document' : 'documents'} not in anyone&apos;s queue
          </span>
        </div>
      )}

      <Tabs defaultValue="pending" value={activeTab} onValueChange={(val) => setActiveTab(val as 'pending' | 'history')} className="space-y-6">
        <TabsList>
          <TabsTrigger value="pending">Pending Reviews</TabsTrigger>
          <TabsTrigger value="history">Review History</TabsTrigger>
        </TabsList>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <Input 
            placeholder="Search name, email, or enrollment no..." 
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full"
          />
          {!isUserInBranch && (
            <>
              <select 
                className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                value={branchFilter}
                onChange={e => setBranchFilter(e.target.value)}
              >
                <option value="all">All Branches</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                <option value="unassigned">Unassigned Branch</option>
              </select>
              <select 
                className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                value={branchSort}
                onChange={e => setBranchSort(e.target.value as any)}
              >
                <option value="latest">Sort: Latest First</option>
                <option value="branch_asc">Sort: Branch (A → Z)</option>
                <option value="branch_desc">Sort: Branch (Z → A)</option>
              </select>
            </>
          )}
          <select 
            className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            value={universityFilter}
            onChange={e => setUniversityFilter(e.target.value)}
          >
            <option value="all">All Universities</option>
            {uniqueUniversities.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select 
            className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            value={centerFilter}
            onChange={e => setCenterFilter(e.target.value)}
          >
            <option value="all">All Centers</option>
            {uniqueCenters.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select 
            className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            value={programFilter}
            onChange={e => setProgramFilter(e.target.value)}
          >
            <option value="all">All Programs</option>
            {uniquePrograms.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>

        <TabsContent value="pending" className="space-y-4">
          {loading ? (
            <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-20 bg-muted rounded-xl animate-pulse" />)}</div>
          ) : filteredEnrollments.length === 0 ? (
            <Card><CardContent className="py-16 text-center text-muted-foreground">No enrollments pending review.</CardContent></Card>
          ) : (
            <div className="space-y-3">
              {filteredEnrollments.map(e => (
                <Card key={e.id} className="hover:border-primary/30 transition-colors">
                  <CardContent className="p-5 flex items-center justify-between gap-4">
                    <div className="flex-1 min-w-0 cursor-pointer group/item" onClick={() => setSelectedEnrollment(e)}>
                      <div className="flex items-center gap-2 mb-1">
                        <Badge className="bg-warning/10 text-warning text-[10px] uppercase font-bold">
                          {e.status.replace(/_/g, ' ')}
                        </Badge>
                        <Badge variant="outline" className="text-[10px] border-primary/30 text-primary">
                          🏢 {getBranchName(e)}
                        </Badge>
                        {e.enrollmentNumber && <span className="text-xs text-muted-foreground">{e.enrollmentNumber}</span>}
                      </div>
                      <h4 className="font-semibold text-base group-hover/item:text-primary transition-colors flex items-center gap-1.5">
                        {e.studentName}
                        <span className="text-[10px] text-primary opacity-0 group-hover/item:opacity-100 transition-opacity font-normal">(Click to review details)</span>
                      </h4>
                      <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground flex-wrap">
                        <span>{e.studentEmail}</span>
                        <span>{getProgramName(e)}</span>
                        <span>{getCenterName(e)}</span>
                        <span>Employment: {e.currentlyWorking || 'N/A'}</span>
                        <span>{new Date(e.createdAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                    {!isReadOnlyReviewer && (
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" className="text-success border-success/30 hover:bg-success/10" onClick={() => handleApprove(e.id)}>
                          <CheckCircle className="w-4 h-4 mr-1" />Approve
                        </Button>
                        <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10" onClick={() => { setRejectDialog({ open: true, id: e.id }); setRemarks(''); }}>
                          <XCircle className="w-4 h-4 mr-1" />Reject
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="history" className="space-y-4">
          {loading ? (
            <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-20 bg-muted rounded-xl animate-pulse" />)}</div>
          ) : filteredEnrollments.length === 0 ? (
            <Card><CardContent className="py-16 text-center text-muted-foreground">No review history found.</CardContent></Card>
          ) : (
            <div className="space-y-3">
              {filteredEnrollments.map(e => (
                <Card key={e.id} className="hover:border-primary/30 transition-colors">
                  <CardContent className="p-5 flex items-center justify-between gap-4">
                    <div className="flex-1 min-w-0 cursor-pointer group/item" onClick={() => setSelectedEnrollment(e)}>
                      <div className="flex items-center gap-2 mb-1">
                        <Badge className={cn('text-[10px] uppercase font-bold', STATUS_COLOR[e.status] || 'bg-muted text-muted-foreground')}>
                          {e.status.replace(/_/g, ' ')}
                        </Badge>
                        <Badge variant="outline" className="text-[10px] border-primary/30 text-primary">
                          🏢 {getBranchName(e)}
                        </Badge>
                        {e.enrollmentNumber && <span className="text-xs text-muted-foreground">{e.enrollmentNumber}</span>}
                      </div>
                      <h4 className="font-semibold text-base group-hover/item:text-primary transition-colors flex items-center gap-1.5">
                        {e.studentName}
                        <span className="text-[10px] text-primary opacity-0 group-hover/item:opacity-100 transition-opacity font-normal">(Click to view details)</span>
                      </h4>
                      <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground flex-wrap">
                        <span>{e.studentEmail}</span>
                        <span>{getProgramName(e)}</span>
                        <span>{getCenterName(e)}</span>
                        <span>Employment: {e.currentlyWorking || 'N/A'}</span>
                        <span>{new Date(e.createdAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={rejectDialog.open} onOpenChange={o => setRejectDialog(d => ({ ...d, open: o }))}>
        <DialogContent>
          <DialogHeader><DialogTitle>Reject Enrollment</DialogTitle></DialogHeader>
          <div className="space-y-2 py-2">
            <Label>Remarks (required)</Label>
            <Input value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="Reason for rejection..." />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectDialog({ open: false, id: '' })}>Cancel</Button>
            <Button variant="destructive" onClick={handleReject} disabled={!remarks.trim()}>Reject</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selectedEnrollment} onOpenChange={o => !o && setSelectedEnrollment(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          {selectedEnrollment && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2">
                  <DialogTitle>Review Enrollment Details</DialogTitle>
                  <Badge className={cn('text-[10px] uppercase font-bold', STATUS_COLOR[selectedEnrollment.status] || 'bg-muted text-muted-foreground')}>
                    {selectedEnrollment.status.replace(/_/g, ' ')}
                  </Badge>
                </div>
              </DialogHeader>

              <div className="space-y-6 py-4">
                {/* Rejection remarks */}
                {selectedEnrollment.status === 'rejected' && (
                  <div className="bg-destructive/10 text-destructive border border-destructive/20 p-4 rounded-xl text-sm">
                    <p className="font-bold flex items-center gap-1.5"><ShieldAlert className="w-4 h-4" /> Rejection Remarks:</p>
                    <p className="mt-1 font-medium italic">{selectedEnrollment.departmentRemarks || 'No remarks provided.'}</p>
                  </div>
                )}

                {/* Contact details */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-muted/20 p-4 rounded-xl border text-sm">
                  <div className="flex items-start gap-2">
                    <Mail className="w-4 h-4 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="text-xs text-muted-foreground font-semibold">Email</p>
                      <p className="font-medium break-all">{selectedEnrollment.studentEmail}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Phone className="w-4 h-4 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="text-xs text-muted-foreground font-semibold">Phone</p>
                      <p className="font-medium">{selectedEnrollment.studentPhone || 'N/A'}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Phone className="w-4 h-4 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="text-xs text-muted-foreground font-semibold">Alt Phone</p>
                      <p className="font-medium">{selectedEnrollment.alternativePhone || 'N/A'}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Phone className="w-4 h-4 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="text-xs text-muted-foreground font-semibold">Parent Mobile</p>
                      <p className="font-medium">{selectedEnrollment.parentMobile || 'N/A'}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2 lg:col-span-2">
                    <MapPin className="w-4 h-4 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="text-xs text-muted-foreground font-semibold">Address</p>
                      <p className="font-medium">{selectedEnrollment.studentAddress || 'N/A'} {selectedEnrollment.pincode ? `- ${selectedEnrollment.pincode}` : ''}</p>
                    </div>
                  </div>
                </div>

                {/* Personal Details */}
                <div className="relative">
                  <h4 className="font-semibold text-sm mb-2 flex items-center gap-1.5">
                    <span className="w-4 h-4 flex items-center justify-center text-primary text-xs">👤</span> Personal Details
                  </h4>
                  
                  {/* Student Photo - Application Form Style */}
                  {selectedEnrollment.studentPhoto && (
                    <div className="absolute top-0 right-0 w-24 h-28 border border-border rounded overflow-hidden shadow-sm hidden sm:block">
                      <PrivateUploadImg
                        src={selectedEnrollment.studentPhoto}
                        alt="Student Photo"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-muted/10 p-4 rounded-xl border text-sm sm:pr-28">
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Date of Birth</span>
                      <span className="font-medium">{formatDateDMY(selectedEnrollment.dob) || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Employment Status</span>
                      <span className="font-medium">{selectedEnrollment.currentlyWorking || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Father's Name</span>
                      <span className="font-medium">{selectedEnrollment.fatherName || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Mother's Name</span>
                      <span className="font-medium">{selectedEnrollment.motherName || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Religion</span>
                      <span className="font-medium">{selectedEnrollment.religion || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Caste / Category</span>
                      <span className="font-medium">{selectedEnrollment.caste || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Gender</span>
                      <span className="font-medium">{selectedEnrollment.gender || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Marital Status</span>
                      <span className="font-medium">{selectedEnrollment.maritalStatus || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">ABC ID</span>
                      <span className="font-medium">{selectedEnrollment.abcId || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">DEB ID</span>
                      <span className="font-medium">{selectedEnrollment.debId || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Aadhaar Number</span>
                      <span className="font-medium font-mono">{selectedEnrollment.aadhaarNumber || 'N/A'}</span>
                    </div>
                  </div>
                </div>

                {/* Course Details */}
                <div>
                  <h4 className="font-semibold text-sm mb-2 flex items-center gap-1.5">
                    <GraduationCap className="w-4 h-4 text-primary" /> Program & Session Info
                  </h4>
                  <div className="bg-muted/10 p-4 rounded-xl border text-sm space-y-2">
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Program</span>
                      <span className="font-medium">{getProgramName(selectedEnrollment)}</span>
                    </div>
                    {selectedEnrollment.specialisation && (
                      <div>
                        <span className="text-xs text-muted-foreground block font-semibold">Specialisation</span>
                        <span className="font-medium">{selectedEnrollment.specialisation}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-xs text-muted-foreground block font-semibold">Study Center</span>
                      <span className="font-medium">{getCenterName(selectedEnrollment)}</span>
                    </div>
                    {selectedEnrollment.session?.name && (
                      <div>
                        <span className="text-xs text-muted-foreground block font-medium">Intake Session</span>
                        <span className="font-semibold">{selectedEnrollment.session.name}</span>
                      </div>
                    )}
                    <div className="pt-1 border-t mt-2">
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> Submitted on: {new Date(selectedEnrollment.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Educational Details */}
                <div>
                  <h4 className="font-semibold text-sm mb-2 flex items-center gap-1.5">
                    <GraduationCap className="w-4 h-4 text-primary" /> Educational History
                  </h4>
                  {selectedEnrollment.educationalDetails && selectedEnrollment.educationalDetails.length > 0 ? (
                    <div className="space-y-2">
                      {selectedEnrollment.educationalDetails.map((edu, idx) => (
                        <div key={idx} className="bg-muted/10 p-3 rounded-lg border text-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                          <div className="col-span-1">
                            <span className="text-xs text-muted-foreground block">Qualification</span>
                            <span className="font-semibold">{edu.qualification}</span>
                          </div>
                          <div className="col-span-2">
                            <span className="text-xs text-muted-foreground block">Board / University & Subject</span>
                            <span className="font-medium">{edu.boardUniversity || edu.institution} {(edu as any).subject ? `(${(edu as any).subject})` : ''}</span>
                          </div>
                          <div className="col-span-1 text-right">
                            <span className="text-xs text-muted-foreground block">Passing / %</span>
                            <span className="font-medium">{edu.year || edu.passingYear} {edu.percentage ? `· ${edu.percentage}%` : ''}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground italic bg-muted/10 p-3 rounded-lg border">No educational credentials added.</p>
                  )}
                </div>

                {/* Uploaded Documents */}
                <div>
                  <h4 className="font-semibold text-sm mb-2 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-primary" /> Uploaded Documents
                  </h4>
                  {selectedEnrollment.documents && selectedEnrollment.documents.length > 0 ? (
                    <div className="grid grid-cols-1 gap-3">
                      {selectedEnrollment.documents.map((doc, idx) => (
                        <div key={idx} className="flex justify-between items-center bg-muted/10 p-3 rounded-lg border text-sm">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <FileText className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                              <div className="min-w-0">
                                <span className="font-semibold block">{(doc as any).reqName || doc.name}</span>
                                {(doc as any).reqName && doc.name && (doc as any).reqName !== doc.name && (
                                  <span className="text-[11px] text-muted-foreground block">{doc.name}</span>
                                )}
                              </div>
                              {doc.status === 'approved' && <Badge className="bg-success/10 text-success text-[10px] uppercase">Approved</Badge>}
                              {doc.status === 'rejected' && <Badge className="bg-destructive/10 text-destructive text-[10px] uppercase">Rejected</Badge>}
                            </div>
                            {doc.remarks && <p className="text-xs text-muted-foreground ml-6">Remark: {doc.remarks}</p>}
                          </div>
                          
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openPrivateUpload(doc.url)}
                              className="text-xs text-primary hover:underline font-semibold flex-shrink-0"
                            >
                              View
                            </button>
                            {!isReadOnlyReviewer && activeTab === 'pending' && (
                              <div className="flex items-center gap-1 border-l pl-3 ml-1">
                                <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-success hover:bg-success/10 hover:text-success" onClick={() => handleDocumentStatus(selectedEnrollment.id, doc.name, 'approved')}>
                                  <CheckCircle className="w-4 h-4" />
                                </Button>
                                <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => {
                                  const reason = prompt(`Reason for rejecting ${doc.name}?`);
                                  if (reason !== null) handleDocumentStatus(selectedEnrollment.id, doc.name, 'rejected', reason);
                                }}>
                                  <XCircle className="w-4 h-4" />
                                </Button>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground italic bg-muted/10 p-3 rounded-lg border">No documents uploaded.</p>
                  )}
                </div>
              </div>

              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setSelectedEnrollment(null)}>
                  Close
                </Button>
                {!isReadOnlyReviewer && activeTab === 'pending' && (
                  <>
                    <Button
                      variant="destructive"
                      className="text-white bg-destructive hover:bg-destructive/90"
                      onClick={() => {
                        setRejectDialog({ open: true, id: selectedEnrollment.id });
                        setRemarks('');
                      }}
                    >
                      <XCircle className="w-4 h-4 mr-1" /> Reject
                    </Button>
                    <Button
                      className="text-white bg-success hover:bg-success/90"
                      onClick={() => handleApprove(selectedEnrollment.id)}
                      disabled={selectedEnrollment.documents?.some(d => d.status !== 'approved')}
                      title={selectedEnrollment.documents?.some(d => d.status !== 'approved') ? "Approve all documents first" : ""}
                    >
                      <CheckCircle className="w-4 h-4 mr-1" /> Approve
                    </Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
