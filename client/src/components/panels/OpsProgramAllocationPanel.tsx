import { useState, useEffect } from 'react';
import { Plus, Trash2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

interface Center { id: string; name: string; code: string; resolvedBranchId?: string | null; resolvedBranchName?: string; branchName?: string; }
interface Program { id: string; name: string; code: string; courseType?: string; }
interface University { id: string; name: string; code: string; }
interface Allocation { id: string; programId: string; program: Program; allocatedAt: string; }
interface UniAllocation { id: string; universityId: string; university: University; allocatedAt: string; }

export function OpsProgramAllocationPanel() {
  const { user } = useAuth();
  const isUserInBranch = Boolean(user?.branchId || (user as any)?.designationRef?.branchId || user?.role === 'branch_manager' || user?.role === 'center_admin');
  const [centers, setCenters] = useState<Center[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string; centerIds?: string[] }[]>([]);
  const [branchFilter, setBranchFilter] = useState('all');
  const [branchSort, setBranchSort] = useState<'name_asc' | 'branch_asc' | 'branch_desc'>('name_asc');
  const [selectedCenter, setSelectedCenter] = useState('');
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [uniAllocations, setUniAllocations] = useState<UniAllocation[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [universities, setUniversities] = useState<University[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [uniOpen, setUniOpen] = useState(false);
  const [selectedProgram, setSelectedProgram] = useState('');
  const [selectedUniversity, setSelectedUniversity] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<'programs' | 'universities'>('programs');

  useEffect(() => {
    api.get('/operations/centers/options?status=active').then(r => setCenters(r.data.data || [])).catch(() => {});
    api.get('/org/branches').then(r => setBranches(r.data.data || [])).catch(() => {});
    api.get('/operations/programs').then(r => setPrograms(r.data.data || [])).catch(() => {});
    api.get('/operations/universities?status=active').then(r => setUniversities(r.data.data || [])).catch(() => {});
  }, []);

  const fetchAllocations = async (centerId: string) => {
    if (!centerId) return;
    setLoading(true);
    try {
      const [progRes, uniRes] = await Promise.all([
        api.get(`/operations/centers/${centerId}/allocations`),
        api.get(`/operations/centers/${centerId}/uni-allocations`),
      ]);
      setAllocations(progRes.data.data || []);
      setUniAllocations(uniRes.data.data || []);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to load allocations');
    } finally {
      setLoading(false);
    }
  };

  const handleCenterChange = (id: string) => {
    setSelectedCenter(id);
    fetchAllocations(id);
  };

  const handleAllocate = async () => {
    if (!selectedProgram) { toast.error('Select a program'); return; }
    setSubmitting(true);
    try {
      await api.post(`/operations/centers/${selectedCenter}/allocations`, { programId: selectedProgram });
      toast.success('Program allocated');
      setOpen(false);
      setSelectedProgram('');
      fetchAllocations(selectedCenter);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to allocate');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAllocateUniversity = async () => {
    if (!selectedUniversity) { toast.error('Select a university'); return; }
    setSubmitting(true);
    try {
      await api.post(`/operations/centers/${selectedCenter}/uni-allocations`, { universityId: selectedUniversity });
      toast.success('University allocated');
      setUniOpen(false);
      setSelectedUniversity('');
      fetchAllocations(selectedCenter);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to allocate university');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (allocId: string) => {
    try {
      await api.delete(`/operations/centers/${selectedCenter}/allocations/${allocId}`);
      toast.success('Allocation removed');
      fetchAllocations(selectedCenter);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to remove');
    }
  };

  const handleRemoveUniversity = async (allocId: string) => {
    try {
      await api.delete(`/operations/centers/${selectedCenter}/uni-allocations/${allocId}`);
      toast.success('University allocation removed');
      fetchAllocations(selectedCenter);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to remove university');
    }
  };

  const getCenterBranchName = (c: Center) => {
    if (c.resolvedBranchName) return c.resolvedBranchName;
    if (c.branchName) return c.branchName;
    const b = branches.find(br => (br.centerIds || []).includes(c.id));
    return b?.name || 'Unassigned';
  };

  const getCenterBranchId = (c: Center) => {
    if (c.resolvedBranchId) return c.resolvedBranchId;
    const b = branches.find(br => (br.centerIds || []).includes(c.id));
    return b?.id || 'unassigned';
  };

  const filteredCenters = centers
    .filter(c => {
      if (branchFilter === 'all') return true;
      const bId = getCenterBranchId(c);
      const bName = getCenterBranchName(c);
      if (branchFilter === 'unassigned') return bId === 'unassigned' || bName === 'Unassigned';
      return bId === branchFilter || bName === branchFilter;
    })
    .sort((a, b) => {
      if (branchSort === 'branch_asc') return getCenterBranchName(a).localeCompare(getCenterBranchName(b));
      if (branchSort === 'branch_desc') return getCenterBranchName(b).localeCompare(getCenterBranchName(a));
      return a.name.localeCompare(b.name);
    });

  const allocatedProgramIds = allocations.map(a => a.programId);
  const availablePrograms = programs.filter(p => !allocatedProgramIds.includes(p.id));

  const allocatedUniIds = uniAllocations.map(a => a.universityId);
  const availableUniversities = universities.filter(u => !allocatedUniIds.includes(u.id));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">Allocations</h2>
        <p className="text-muted-foreground text-sm mt-1">Manage which programs and universities each active study center is allocated to enroll students in.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {!isUserInBranch && (
          <>
            <Select value={branchFilter} onValueChange={v => { setBranchFilter(v); setSelectedCenter(''); }}>
              <SelectTrigger className="w-52">
                <SelectValue placeholder="All Branches" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Branches</SelectItem>
                {branches.map(b => (
                  <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                ))}
                <SelectItem value="unassigned">Unassigned Branch</SelectItem>
              </SelectContent>
            </Select>
            <Select value={branchSort} onValueChange={(v: any) => setBranchSort(v)}>
              <SelectTrigger className="w-52">
                <SelectValue placeholder="Sort Centers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="name_asc">Sort: Center (A → Z)</SelectItem>
                <SelectItem value="branch_asc">Sort: Branch (A → Z)</SelectItem>
                <SelectItem value="branch_desc">Sort: Branch (Z → A)</SelectItem>
              </SelectContent>
            </Select>
          </>
        )}
        <Select value={selectedCenter} onValueChange={handleCenterChange}>
          <SelectTrigger className="w-80">
            <SelectValue placeholder="Select a study center" />
          </SelectTrigger>
          <SelectContent>
            {filteredCenters.map(c => (
              <SelectItem key={c.id} value={c.id}>{c.name} ({c.code}) — 🏢 {getCenterBranchName(c)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {selectedCenter && (
          <>
            <Button variant="outline" size="sm" onClick={() => fetchAllocations(selectedCenter)} disabled={loading}>
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
            </Button>
            {activeSubTab === 'programs' ? (
              <Button size="sm" onClick={() => setOpen(true)} disabled={availablePrograms.length === 0}>
                <Plus className="w-4 h-4 mr-2" />Add Program
              </Button>
            ) : (
              <Button size="sm" onClick={() => setUniOpen(true)} disabled={availableUniversities.length === 0}>
                <Plus className="w-4 h-4 mr-2" />Add University
              </Button>
            )}
          </>
        )}
      </div>

      {selectedCenter && (
        <>
          {/* Sub tabs */}
          <div className="flex border-b border-border">
            <button
              onClick={() => setActiveSubTab('programs')}
              className={cn(
                'px-4 py-2 text-sm font-semibold border-b-2 -mb-px transition-colors',
                activeSubTab === 'programs' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              Program Allocations
            </button>
            <button
              onClick={() => setActiveSubTab('universities')}
              className={cn(
                'px-4 py-2 text-sm font-semibold border-b-2 -mb-px transition-colors',
                activeSubTab === 'universities' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              University Allocations
            </button>
          </div>

          {loading ? (
            <div className="space-y-2">{[1, 2, 3].map(i => <div key={i} className="h-12 bg-muted rounded-xl animate-pulse" />)}</div>
          ) : activeSubTab === 'programs' ? (
            allocations.length === 0 ? (
              <Card><CardContent className="py-10 text-center text-muted-foreground text-sm">
                No programs allocated yet.
              </CardContent></Card>
            ) : (
              <Card>
                <CardHeader><CardTitle className="text-base">Allocated Programs ({allocations.length})</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {allocations.map(a => (
                    <div key={a.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/40">
                      <div>
                        <span className="font-medium text-sm">{a.program?.name}</span>
                        <span className="text-muted-foreground text-xs ml-2">({a.program?.code})</span>
                        {a.program?.courseType && (
                          <Badge variant="outline" className="ml-2 text-[10px]">{a.program?.courseType}</Badge>
                        )}
                      </div>
                      <Button variant="ghost" size="sm" className="text-error hover:text-error" onClick={() => handleRemove(a.id)}>
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )
          ) : (
            uniAllocations.length === 0 ? (
              <Card><CardContent className="py-10 text-center text-muted-foreground text-sm">
                No universities allocated yet.
              </CardContent></Card>
            ) : (
              <Card>
                <CardHeader><CardTitle className="text-base">Allocated Universities ({uniAllocations.length})</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {uniAllocations.map(a => (
                    <div key={a.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/40">
                      <div>
                        <span className="font-medium text-sm">{a.university?.name}</span>
                        <span className="text-muted-foreground text-xs ml-2">({a.university?.code})</span>
                      </div>
                      <Button variant="ghost" size="sm" className="text-error hover:text-error" onClick={() => handleRemoveUniversity(a.id)}>
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )
          )}
        </>
      )}

      {/* Program Allocation Dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Allocate Program</DialogTitle></DialogHeader>
          <div className="py-2">
            <Select value={selectedProgram} onValueChange={setSelectedProgram}>
              <SelectTrigger>
                <SelectValue placeholder="Select a program" />
              </SelectTrigger>
              <SelectContent>
                {availablePrograms.map(p => (
                  <SelectItem key={p.id} value={p.id}>{p.name} ({p.code})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setOpen(false); setSelectedProgram(''); }}>Cancel</Button>
            <Button onClick={handleAllocate} disabled={submitting || !selectedProgram}>
              {submitting ? 'Allocating...' : 'Allocate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* University Allocation Dialog */}
      <Dialog open={uniOpen} onOpenChange={setUniOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Allocate University</DialogTitle></DialogHeader>
          <div className="py-2">
            <Select value={selectedUniversity} onValueChange={setSelectedUniversity}>
              <SelectTrigger>
                <SelectValue placeholder="Select a university" />
              </SelectTrigger>
              <SelectContent>
                {availableUniversities.map(u => (
                  <SelectItem key={u.id} value={u.id}>{u.name} ({u.code})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setUniOpen(false); setSelectedUniversity(''); }}>Cancel</Button>
            <Button onClick={handleAllocateUniversity} disabled={submitting || !selectedUniversity}>
              {submitting ? 'Allocating...' : 'Allocate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
