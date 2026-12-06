import { useEffect, useState } from 'react';
import { Shield, Save, RotateCcw, Building2, Layers, Users, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import api from '@/lib/api';

interface SubAdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  branchId: string | null;
  branch?: { id: string; name: string; code?: string | null } | null;
}

interface BranchOption {
  id: string;
  name: string;
  code?: string | null;
}

interface SectionOption {
  id: string;
  label: string;
}

interface SavedPermission {
  id?: string;
  subAdminUserId: string;
  allowedBranchIds: string[] | null;
  allowedSections: string[] | null;
  updatedAt?: string;
}

interface DraftState {
  allBranches: boolean;
  branchIds: string[];
  allSections: boolean;
  sections: string[];
}

export function TeamPermissionsPanel() {
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [team, setTeam] = useState<'hr' | 'finance'>('hr');
  const [subAdmins, setSubAdmins] = useState<SubAdminUser[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [savedMap, setSavedMap] = useState<Record<string, SavedPermission>>({});
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});

  const loadMeta = async () => {
    setLoading(true);
    try {
      const res = await api.get('/team-permissions/meta');
      const d = res.data?.data;
      if (!d) return;
      setTeam(d.team);
      setSubAdmins(d.subAdmins || []);
      setBranches(d.branches || []);
      setSections(d.sections || []);
      const perms: Record<string, SavedPermission> = d.permissions || {};
      setSavedMap(perms);

      const nextDrafts: Record<string, DraftState> = {};
      for (const u of d.subAdmins || []) {
        const p = perms[u.id];
        nextDrafts[u.id] = {
          allBranches: !p || p.allowedBranchIds === null,
          branchIds: p?.allowedBranchIds ?? [],
          allSections: !p || p.allowedSections === null,
          sections: p?.allowedSections ?? [],
        };
      }
      setDrafts(nextDrafts);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load team permissions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMeta();
  }, []);

  const updateDraft = (userId: string, updater: (prev: DraftState) => DraftState) => {
    setDrafts((prev) => ({
      ...prev,
      [userId]: updater(
        prev[userId] || { allBranches: true, branchIds: [], allSections: true, sections: [] }
      ),
    }));
  };

  const toggleItem = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const handleSave = async (subAdmin: SubAdminUser) => {
    const draft = drafts[subAdmin.id];
    if (!draft) return;
    setSavingId(subAdmin.id);
    try {
      await api.put(`/team-permissions/${subAdmin.id}`, {
        allowedBranchIds: draft.allBranches ? null : draft.branchIds,
        allowedSections: draft.allSections ? null : draft.sections,
      });
      toast.success(`Saved permissions for ${subAdmin.name}`);
      await loadMeta();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to save permissions');
    } finally {
      setSavingId(null);
    }
  };

  const handleReset = async (subAdmin: SubAdminUser) => {
    setSavingId(subAdmin.id);
    try {
      await api.delete(`/team-permissions/${subAdmin.id}`);
      toast.success(`Reset ${subAdmin.name} to default access`);
      await loadMeta();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to reset permissions');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Shield className="w-6 h-6 text-primary" />
            {team === 'hr' ? 'HR Team Permissions' : 'Finance Team Permissions'}
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Control which branches and sections each {team === 'hr' ? 'HR Sub-Admin' : 'Finance Sub-Admin'} on your team can access. Restrictions narrow access only and never widen beyond a user&apos;s own branch.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadMeta} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {loading ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Loading team members and branches...
          </CardContent>
        </Card>
      ) : subAdmins.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground flex flex-col items-center gap-2">
            <Users className="w-8 h-8 opacity-40" />
            <p>No active {team === 'hr' ? 'HR Sub-Admins' : 'Finance Sub-Admins'} found in your organization.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6">
          {subAdmins.map((u) => {
            const draft = drafts[u.id] || {
              allBranches: true,
              branchIds: [],
              allSections: true,
              sections: [],
            };
            const hasSaved = Boolean(savedMap[u.id]);
            const isSaving = savingId === u.id;

            return (
              <Card key={u.id} className="border-border/70">
                <CardHeader className="pb-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        {u.name}
                        <Badge variant={hasSaved ? 'default' : 'secondary'}>
                          {hasSaved ? 'Custom Policy' : 'Default Access'}
                        </Badge>
                        {u.branch?.name ? (
                          <Badge variant="outline">{u.branch.name}</Badge>
                        ) : (
                          <Badge variant="outline">Main Office</Badge>
                        )}
                      </CardTitle>
                      <CardDescription>{u.email}</CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      {hasSaved && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isSaving}
                          onClick={() => handleReset(u)}
                        >
                          <RotateCcw className="w-4 h-4 mr-1.5" />
                          Reset Default
                        </Button>
                      )}
                      <Button
                        size="sm"
                        disabled={isSaving}
                        onClick={() => handleSave(u)}
                      >
                        <Save className="w-4 h-4 mr-1.5" />
                        {isSaving ? 'Saving...' : 'Save Permissions'}
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-6">
                  {/* Branches */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold flex items-center gap-1.5">
                        <Building2 className="w-4 h-4 text-primary" />
                        Allowed Branches
                      </span>
                      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.allBranches}
                          onChange={(e) =>
                            updateDraft(u.id, (prev) => ({
                              ...prev,
                              allBranches: e.target.checked,
                            }))
                          }
                        />
                        No branch restriction (all branches)
                      </label>
                    </div>
                    {!draft.allBranches && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {branches.map((b) => (
                          <label
                            key={b.id}
                            className="flex items-center gap-2 p-2.5 rounded-lg border border-border/60 hover:bg-muted/40 cursor-pointer text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={draft.branchIds.includes(b.id)}
                              onChange={() =>
                                updateDraft(u.id, (prev) => ({
                                  ...prev,
                                  branchIds: toggleItem(prev.branchIds, b.id),
                                }))
                              }
                            />
                            <span className="truncate">
                              {b.name}
                              {b.code ? ` (${b.code})` : ''}
                            </span>
                          </label>
                        ))}
                        {branches.length === 0 && (
                          <p className="text-xs text-muted-foreground">No branches configured yet.</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Sections */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-primary" />
                        Allowed Sections
                      </span>
                      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.allSections}
                          onChange={(e) =>
                            updateDraft(u.id, (prev) => ({
                              ...prev,
                              allSections: e.target.checked,
                            }))
                          }
                        />
                        All {team === 'hr' ? 'HR' : 'Finance'} sections
                      </label>
                    </div>
                    {!draft.allSections && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {sections.map((s) => (
                          <label
                            key={s.id}
                            className="flex items-center gap-2 p-2.5 rounded-lg border border-border/60 hover:bg-muted/40 cursor-pointer text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={draft.sections.includes(s.id)}
                              onChange={() =>
                                updateDraft(u.id, (prev) => ({
                                  ...prev,
                                  sections: toggleItem(prev.sections, s.id),
                                }))
                              }
                            />
                            <span className="truncate">{s.label}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
