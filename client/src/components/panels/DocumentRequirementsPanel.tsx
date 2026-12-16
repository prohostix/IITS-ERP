import { useState, useEffect, useCallback } from 'react';
import {
  Plus, Edit, Trash2, Copy, ArrowUp, ArrowDown, ShieldAlert, ShieldCheck,
  FileText, Upload, ClipboardList, FolderOpen, X
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';

interface ProgramCategory {
  id: string;
  name: string;
  code: string;
  sortOrder: number;
  isActive: boolean;
  enforceBlock: boolean;
  programCount: number;
  requirementCount: number;
}

interface FormFieldDef {
  label: string;
  type: 'text' | 'number' | 'date' | 'textarea';
  required: boolean;
}

interface DocumentRequirement {
  id: string;
  categoryId: string;
  name: string;
  helpText?: string | null;
  kind: 'upload' | 'form';
  isRequired: boolean;
  allowedTypes: string[];
  maxSizeMb: number;
  formFields: FormFieldDef[];
  sortOrder: number;
  isActive: boolean;
}

const DEFAULT_EXTS = 'pdf, jpg, jpeg, png';

export function DocumentRequirementsPanel() {
  const { user } = useAuth();
  const canManage = user?.role === 'org_admin' || user?.role === 'superadmin';

  const [categories, setCategories] = useState<ProgramCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [requirements, setRequirements] = useState<DocumentRequirement[]>([]);
  const [loadingCats, setLoadingCats] = useState(true);
  const [loadingReqs, setLoadingReqs] = useState(false);

  // Add Category dialog
  const [catDialogOpen, setCatDialogOpen] = useState(false);
  const [catForm, setCatForm] = useState({ name: '', code: '', enforceBlock: false });
  const [savingCat, setSavingCat] = useState(false);

  // Delete Category dialog (with replacement picker if programs use it)
  const [deleteCatTarget, setDeleteCatTarget] = useState<ProgramCategory | null>(null);
  const [replacementCategoryId, setReplacementCategoryId] = useState('');

  // Add/Edit Requirement dialog
  const [reqDialogOpen, setReqDialogOpen] = useState(false);
  const [editingReq, setEditingReq] = useState<DocumentRequirement | null>(null);
  const [reqForm, setReqForm] = useState({
    name: '',
    helpText: '',
    kind: 'upload' as 'upload' | 'form',
    isRequired: true,
    allowedTypesStr: DEFAULT_EXTS,
    maxSizeMb: 5,
    formFields: [] as FormFieldDef[],
  });
  const [savingReq, setSavingReq] = useState(false);

  // Copy requirements dialog
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [copySourceId, setCopySourceId] = useState('');
  const [copying, setCopying] = useState(false);

  const fetchCategories = useCallback(async () => {
    setLoadingCats(true);
    try {
      const res = await api.get('/document-categories');
      const list: ProgramCategory[] = res.data.data || [];
      setCategories(list);
      setSelectedCategoryId((prev) => (prev && list.some((c) => c.id === prev) ? prev : list[0]?.id || null));
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to load categories');
    } finally {
      setLoadingCats(false);
    }
  }, []);

  const fetchRequirements = useCallback(async (categoryId: string | null) => {
    if (!categoryId) {
      setRequirements([]);
      return;
    }
    setLoadingReqs(true);
    try {
      const res = await api.get('/document-requirements', { params: { categoryId } });
      setRequirements(res.data.data || []);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to load document requirements');
    } finally {
      setLoadingReqs(false);
    }
  }, []);

  useEffect(() => {
    fetchCategories();
  }, [fetchCategories]);

  useEffect(() => {
    fetchRequirements(selectedCategoryId);
  }, [selectedCategoryId, fetchRequirements]);

  const selectedCategory = categories.find((c) => c.id === selectedCategoryId) || null;

  const handleToggleEnforce = async (cat: ProgramCategory, nextVal: boolean) => {
    if (!canManage) return;
    try {
      const res = await api.patch(`/document-categories/${cat.id}`, { enforceBlock: nextVal });
      const updated = res.data.data;
      setCategories((prev) => prev.map((c) => (c.id === cat.id ? { ...c, ...updated } : c)));
      toast.success(
        nextVal
          ? `Enforcement enabled for ${cat.name} — missing required documents will block enrolment`
          : `Enforcement turned off for ${cat.name} — documents are still collected without blocking`
      );
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update enforcement setting');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catForm.name.trim()) return;
    setSavingCat(true);
    try {
      const res = await api.post('/document-categories', {
        name: catForm.name.trim(),
        code: catForm.code.trim() || undefined,
        enforceBlock: catForm.enforceBlock,
      });
      toast.success(`Category "${catForm.name.trim()}" created`);
      setCatDialogOpen(false);
      setCatForm({ name: '', code: '', enforceBlock: false });
      await fetchCategories();
      if (res.data.data?.id) setSelectedCategoryId(res.data.data.id);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to create category');
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async () => {
    if (!deleteCatTarget) return;
    try {
      await api.delete(`/document-categories/${deleteCatTarget.id}`, {
        data: replacementCategoryId ? { replacementCategoryId } : undefined,
      });
      toast.success(`Category "${deleteCatTarget.name}" deleted`);
      setDeleteCatTarget(null);
      setReplacementCategoryId('');
      fetchCategories();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete category');
    }
  };

  const openAddReq = () => {
    setEditingReq(null);
    setReqForm({
      name: '',
      helpText: '',
      kind: 'upload',
      isRequired: true,
      allowedTypesStr: DEFAULT_EXTS,
      maxSizeMb: 5,
      formFields: [],
    });
    setReqDialogOpen(true);
  };

  const openEditReq = (r: DocumentRequirement) => {
    setEditingReq(r);
    setReqForm({
      name: r.name,
      helpText: r.helpText || '',
      kind: r.kind,
      isRequired: r.isRequired,
      allowedTypesStr: (r.allowedTypes || []).join(', '),
      maxSizeMb: r.maxSizeMb || 5,
      formFields: Array.isArray(r.formFields) ? r.formFields : [],
    });
    setReqDialogOpen(true);
  };

  const handleSaveRequirement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCategoryId || !reqForm.name.trim()) return;
    setSavingReq(true);
    try {
      const payload = {
        categoryId: selectedCategoryId,
        name: reqForm.name.trim(),
        helpText: reqForm.helpText.trim() || null,
        kind: reqForm.kind,
        isRequired: reqForm.isRequired,
        allowedTypes: reqForm.allowedTypesStr
          .split(',')
          .map((s) => s.replace(/^\./, '').trim().toLowerCase())
          .filter(Boolean),
        maxSizeMb: Number(reqForm.maxSizeMb) || 5,
        formFields: reqForm.kind === 'form' ? reqForm.formFields : [],
      };
      if (editingReq) {
        await api.patch(`/document-requirements/${editingReq.id}`, payload);
        toast.success('Requirement updated');
      } else {
        await api.post('/document-requirements', payload);
        toast.success('Requirement added');
      }
      setReqDialogOpen(false);
      fetchRequirements(selectedCategoryId);
      fetchCategories();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save requirement');
    } finally {
      setSavingReq(false);
    }
  };

  const handleToggleRequired = async (reqItem: DocumentRequirement, nextRequired: boolean) => {
    if (!canManage) return;
    try {
      await api.patch(`/document-requirements/${reqItem.id}`, { isRequired: nextRequired });
      setRequirements((prev) =>
        prev.map((r) => (r.id === reqItem.id ? { ...r, isRequired: nextRequired } : r))
      );
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update requirement');
    }
  };

  const handleMoveRequirement = async (index: number, direction: -1 | 1) => {
    if (!selectedCategoryId || !canManage) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= requirements.length) return;
    const next = [...requirements];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    setRequirements(next);
    try {
      await api.patch('/document-requirements/reorder', {
        categoryId: selectedCategoryId,
        orderedIds: next.map((r) => r.id),
      });
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to reorder requirements');
      fetchRequirements(selectedCategoryId);
    }
  };

  const handleDeleteRequirement = async (reqItem: DocumentRequirement) => {
    if (!canManage) return;
    if (!confirm(`Delete requirement "${reqItem.name}"?`)) return;
    try {
      const res = await api.delete(`/document-requirements/${reqItem.id}`);
      toast.success(res.data.message || 'Requirement removed');
      fetchRequirements(selectedCategoryId);
      fetchCategories();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete requirement');
    }
  };

  const handleCopyRequirements = async () => {
    if (!selectedCategoryId || !copySourceId) return;
    setCopying(true);
    try {
      const res = await api.post(`/document-categories/${selectedCategoryId}/copy-requirements`, {
        sourceCategoryId: copySourceId,
      });
      toast.success(`Copied ${res.data.copiedCount || 0} requirements`);
      setCopyDialogOpen(false);
      setCopySourceId('');
      fetchRequirements(selectedCategoryId);
      fetchCategories();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to copy requirements');
    } finally {
      setCopying(false);
    }
  };

  const addFormFieldRow = () => {
    setReqForm((prev) => ({
      ...prev,
      formFields: [...prev.formFields, { label: '', type: 'text', required: true }],
    }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Document Requirements</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Configure required student documents per program category and control whether missing documents block enrolment.
          </p>
        </div>
        {canManage && (
          <Button onClick={() => setCatDialogOpen(true)}>
            <Plus className="w-4 h-4 mr-2" />
            Add Category
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-6 items-start">
        {/* Left: Categories */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-primary" />
              Program Categories
            </CardTitle>
            <CardDescription className="text-xs">
              Select a category to manage its checklist.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {loadingCats ? (
              <div className="space-y-2 py-2">
                <div className="h-10 rounded-md bg-muted animate-pulse" />
                <div className="h-10 rounded-md bg-muted animate-pulse" />
                <div className="h-10 rounded-md bg-muted animate-pulse" />
              </div>
            ) : categories.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No categories yet.</p>
            ) : (
              categories.map((cat) => {
                const isSelected = cat.id === selectedCategoryId;
                return (
                  <div
                    key={cat.id}
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={cn(
                      'flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border cursor-pointer transition-colors',
                      isSelected
                        ? 'bg-primary/10 border-primary/40 text-foreground'
                        : 'bg-card border-transparent hover:bg-muted/60'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-sm truncate">{cat.name}</span>
                        {cat.enforceBlock && (
                          <Badge variant="default" className="text-[10px] px-1.5 py-0">Enforced</Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {cat.requirementCount} {cat.requirementCount === 1 ? 'doc' : 'docs'} · {cat.programCount} {cat.programCount === 1 ? 'program' : 'programs'}
                      </p>
                    </div>
                    {canManage && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteCatTarget(cat);
                          setReplacementCategoryId('');
                        }}
                        title="Delete category"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Right: Selected Category details & requirements table */}
        <Card className="min-w-0">
          {!selectedCategory ? (
            <CardContent className="py-12 text-center text-muted-foreground text-sm">
              Select a program category on the left to view or edit its document requirements.
            </CardContent>
          ) : (
            <>
              <CardHeader className="border-b border-border space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-lg">{selectedCategory.name}</CardTitle>
                      <Badge variant="outline" className="text-xs font-mono">{selectedCategory.code}</Badge>
                    </div>
                    <CardDescription className="text-xs mt-0.5">
                      {selectedCategory.programCount} linked {selectedCategory.programCount === 1 ? 'program' : 'programs'} · {requirements.length} active {requirements.length === 1 ? 'requirement' : 'requirements'}
                    </CardDescription>
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => { setCopySourceId(''); setCopyDialogOpen(true); }}
                        disabled={categories.length < 2}
                      >
                        <Copy className="w-3.5 h-3.5 mr-1.5" />
                        Copy from category
                      </Button>
                      <Button size="sm" onClick={openAddReq}>
                        <Plus className="w-3.5 h-3.5 mr-1.5" />
                        Add Requirement
                      </Button>
                    </div>
                  )}
                </div>

                {/* Enforce switch banner */}
                <div
                  className={cn(
                    'flex items-center justify-between gap-4 p-3.5 rounded-lg border',
                    selectedCategory.enforceBlock
                      ? 'bg-amber-500/10 border-amber-500/30'
                      : 'bg-muted/40 border-border'
                  )}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {selectedCategory.enforceBlock ? (
                      <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-muted-foreground mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        Enforce required documents on enrolment: {selectedCategory.enforceBlock ? 'ON' : 'OFF'}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        When off, documents are collected on the checklist, but enrolment is not blocked.
                      </p>
                    </div>
                  </div>
                  <Switch
                    checked={selectedCategory.enforceBlock}
                    disabled={!canManage}
                    onCheckedChange={(val) => handleToggleEnforce(selectedCategory, val)}
                  />
                </div>
              </CardHeader>

              <CardContent className="p-0">
                {loadingReqs ? (
                  <div className="p-6 space-y-2">
                    <div className="h-10 bg-muted rounded animate-pulse" />
                    <div className="h-10 bg-muted rounded animate-pulse" />
                  </div>
                ) : requirements.length === 0 ? (
                  <div className="py-12 px-6 text-center">
                    <FileText className="w-8 h-8 mx-auto text-muted-foreground/40 mb-2" />
                    <p className="text-sm font-medium">No document requirements yet</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Add a requirement or copy an existing checklist from another category.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                          <th className="py-2.5 px-4 font-medium">Document</th>
                          <th className="py-2.5 px-3 font-medium">Type</th>
                          <th className="py-2.5 px-3 font-medium">Required</th>
                          <th className="py-2.5 px-3 font-medium">Format / Fields</th>
                          <th className="py-2.5 px-3 font-medium">Order</th>
                          {canManage && <th className="py-2.5 px-4 font-medium text-right">Actions</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {requirements.map((r, idx) => (
                          <tr key={r.id} className="hover:bg-muted/30">
                            <td className="py-3 px-4">
                              <p className="font-medium text-foreground">{r.name}</p>
                              {r.helpText && (
                                <p className="text-xs text-muted-foreground mt-0.5">{r.helpText}</p>
                              )}
                            </td>
                            <td className="py-3 px-3">
                              <Badge variant="outline" className="text-xs capitalize gap-1">
                                {r.kind === 'form' ? <ClipboardList className="w-3 h-3" /> : <Upload className="w-3 h-3" />}
                                {r.kind}
                              </Badge>
                            </td>
                            <td className="py-3 px-3">
                              <Switch
                                checked={r.isRequired}
                                disabled={!canManage}
                                onCheckedChange={(val) => handleToggleRequired(r, val)}
                              />
                            </td>
                            <td className="py-3 px-3 text-xs text-muted-foreground">
                              {r.kind === 'form' ? (
                                <span>{(r.formFields || []).length} form {(r.formFields || []).length === 1 ? 'field' : 'fields'}</span>
                              ) : (
                                <span>
                                  {(r.allowedTypes || []).map((t) => t.toUpperCase()).join(', ')} · max {r.maxSizeMb} MB
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  disabled={!canManage || idx === 0}
                                  onClick={() => handleMoveRequirement(idx, -1)}
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  disabled={!canManage || idx === requirements.length - 1}
                                  onClick={() => handleMoveRequirement(idx, 1)}
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </td>
                            {canManage && (
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEditReq(r)}>
                                    <Edit className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-destructive"
                                    onClick={() => handleDeleteRequirement(r)}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </>
          )}
        </Card>
      </div>

      {/* Add Category Dialog */}
      <Dialog open={catDialogOpen} onOpenChange={setCatDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Program Category</DialogTitle>
            <DialogDescription>Group programs that share the same document checklist.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCategory} className="space-y-4">
            <div>
              <Label>Category Name</Label>
              <Input
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                placeholder="e.g. Diploma"
                required
                className="mt-1"
              />
            </div>
            <div>
              <Label>Code (optional)</Label>
              <Input
                value={catForm.code}
                onChange={(e) => setCatForm({ ...catForm, code: e.target.value })}
                placeholder="e.g. DIP"
                className="mt-1"
              />
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg border border-border">
              <div>
                <p className="text-sm font-medium">Enforce on enrolment</p>
                <p className="text-xs text-muted-foreground">Start off to collect without blocking.</p>
              </div>
              <Switch
                checked={catForm.enforceBlock}
                onCheckedChange={(val) => setCatForm({ ...catForm, enforceBlock: val })}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCatDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={savingCat}>{savingCat ? 'Saving...' : 'Create Category'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Category Dialog */}
      <Dialog open={Boolean(deleteCatTarget)} onOpenChange={(open) => { if (!open) setDeleteCatTarget(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Category "{deleteCatTarget?.name}"</DialogTitle>
            <DialogDescription>
              {deleteCatTarget && deleteCatTarget.programCount > 0
                ? `${deleteCatTarget.programCount} programs currently use this category. Pick a replacement category to reassign them before deleting.`
                : 'This will remove the category and any unused requirements under it.'}
            </DialogDescription>
          </DialogHeader>
          {deleteCatTarget && deleteCatTarget.programCount > 0 && (
            <div>
              <Label>Replacement Category</Label>
              <Select value={replacementCategoryId} onValueChange={setReplacementCategoryId}>
                <SelectTrigger className="mt-1"><SelectValue placeholder="Choose replacement category" /></SelectTrigger>
                <SelectContent>
                  {categories.filter((c) => c.id !== deleteCatTarget.id).map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteCatTarget(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={Boolean(deleteCatTarget && deleteCatTarget.programCount > 0 && !replacementCategoryId)}
              onClick={handleDeleteCategory}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Requirement Dialog */}
      <Dialog open={reqDialogOpen} onOpenChange={setReqDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col p-0 gap-0 overflow-hidden">
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border shrink-0">
            <DialogTitle>{editingReq ? 'Edit Document Requirement' : 'Add Document Requirement'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveRequirement} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
              <div>
                <Label>Document Name</Label>
                <Input
                  value={reqForm.name}
                  onChange={(e) => setReqForm({ ...reqForm, name: e.target.value })}
                  placeholder="e.g. 10th Marksheet, Aadhaar Card"
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <Label>Help Text (optional)</Label>
                <Input
                  value={reqForm.helpText}
                  onChange={(e) => setReqForm({ ...reqForm, helpText: e.target.value })}
                  placeholder="Clear scan of both sides"
                  className="mt-1"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Kind</Label>
                  <Select
                    value={reqForm.kind}
                    onValueChange={(v: any) => setReqForm({ ...reqForm, kind: v })}
                  >
                    <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="upload">File Upload</SelectItem>
                      <SelectItem value="form">Inline Form</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <Switch
                      checked={reqForm.isRequired}
                      onCheckedChange={(v) => setReqForm({ ...reqForm, isRequired: v })}
                    />
                    <span>Required</span>
                  </label>
                </div>
              </div>

              {reqForm.kind === 'upload' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label>Allowed Extensions</Label>
                    <Input
                      value={reqForm.allowedTypesStr}
                      onChange={(e) => setReqForm({ ...reqForm, allowedTypesStr: e.target.value })}
                      placeholder="pdf, jpg, jpeg, png"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label>Max File Size (MB)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={25}
                      value={reqForm.maxSizeMb}
                      onChange={(e) => setReqForm({ ...reqForm, maxSizeMb: Number(e.target.value) })}
                      className="mt-1"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Form Fields</Label>
                    <Button type="button" variant="outline" size="sm" onClick={addFormFieldRow}>
                      <Plus className="w-3.5 h-3.5 mr-1" /> Add Field
                    </Button>
                  </div>
                  {reqForm.formFields.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Add at least one field for the inline form.</p>
                  ) : (
                    reqForm.formFields.map((f, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <Input
                          value={f.label}
                          onChange={(e) => {
                            const next = [...reqForm.formFields];
                            next[idx] = { ...next[idx], label: e.target.value };
                            setReqForm({ ...reqForm, formFields: next });
                          }}
                          placeholder="Field label"
                          className="flex-1"
                        />
                        <Select
                          value={f.type}
                          onValueChange={(v: any) => {
                            const next = [...reqForm.formFields];
                            next[idx] = { ...next[idx], type: v };
                            setReqForm({ ...reqForm, formFields: next });
                          }}
                        >
                          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="text">Text</SelectItem>
                            <SelectItem value="number">Number</SelectItem>
                            <SelectItem value="date">Date</SelectItem>
                            <SelectItem value="textarea">Notes</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            setReqForm({
                              ...reqForm,
                              formFields: reqForm.formFields.filter((_, i) => i !== idx),
                            })
                          }
                        >
                          <X className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-border shrink-0 bg-background">
              <Button type="button" variant="outline" onClick={() => setReqDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={savingReq}>{savingReq ? 'Saving...' : 'Save Requirement'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Copy Requirements Dialog */}
      <Dialog open={copyDialogOpen} onOpenChange={setCopyDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Copy Requirements into "{selectedCategory?.name}"</DialogTitle>
            <DialogDescription>
              Copies all active requirements from the selected category. Existing requirements with the same name are skipped.
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label>Source Category</Label>
            <Select value={copySourceId} onValueChange={setCopySourceId}>
              <SelectTrigger className="mt-1"><SelectValue placeholder="Choose category to copy from" /></SelectTrigger>
              <SelectContent>
                {categories.filter((c) => c.id !== selectedCategoryId).map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} ({c.requirementCount} docs)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCopyDialogOpen(false)}>Cancel</Button>
            <Button disabled={!copySourceId || copying} onClick={handleCopyRequirements}>
              {copying ? 'Copying...' : 'Copy Requirements'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
