import { useState, useEffect } from 'react';
import { GraduationCap, Save } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import api from '@/lib/api';

export interface AcademicQuestionItem {
  id: string;
  categoryId?: string;
  level: 'tenth' | 'twelfth' | 'degree' | string;
  label: string;
  answerType: 'text' | 'number' | 'year' | 'date' | 'dropdown' | 'yesno' | string;
  options?: string[];
  isRequired: boolean;
  sortOrder?: number;
  isActive?: boolean;
}

export interface AcademicAnswerItem {
  questionId: string;
  level: string;
  label: string;
  answerType: string;
  value: string;
}

export const LEVEL_ORDER = ['tenth', 'twelfth', 'degree'] as const;

export const LEVEL_TITLES: Record<string, string> = {
  tenth: '10th / High School',
  twelfth: '12th / Intermediate',
  degree: 'Degree / Graduation',
};

export const LEVEL_OPTIONAL_TITLES: Record<string, string> = {
  tenth: '10th / High School — optional',
  twelfth: '12th / Intermediate — optional',
  degree: 'Degree already completed — optional',
};

interface AcademicAnswersEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studentId: string | null;
  studentName: string;
  programId?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  initialAnswers?: AcademicAnswerItem[] | null;
  initialQuestions?: AcademicQuestionItem[] | null;
  onSaved?: (savedAnswers: AcademicAnswerItem[]) => void;
}

export function AcademicAnswersEditDialog({
  open,
  onOpenChange,
  studentId,
  studentName,
  programId,
  categoryId,
  categoryName,
  initialAnswers,
  initialQuestions,
  onSaved,
}: AcademicAnswersEditDialogProps) {
  const [questions, setQuestions] = useState<AcademicQuestionItem[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const initMap: Record<string, string> = {};
    for (const a of Array.isArray(initialAnswers) ? initialAnswers : []) {
      if (a?.questionId) initMap[a.questionId] = a.value ?? '';
    }
    setValues(initMap);

    if (Array.isArray(initialQuestions) && initialQuestions.length > 0) {
      setQuestions(initialQuestions);
      return;
    }

    if (categoryId) {
      setLoading(true);
      api
        .get('/document-requirements/academic-questions', { params: { categoryId } })
        .then((res) => setQuestions(res.data?.data || []))
        .catch(() => setQuestions([]))
        .finally(() => setLoading(false));
    } else if (programId) {
      setLoading(true);
      api
        .get(`/document-requirements/program/${programId}`)
        .then((res) => setQuestions(res.data?.data?.academicQuestions || []))
        .catch(() => setQuestions([]))
        .finally(() => setLoading(false));
    } else {
      setQuestions([]);
    }
  }, [open, categoryId, programId, initialAnswers, initialQuestions]);

  const handleSave = async () => {
    if (!studentId) return;
    setSaving(true);
    try {
      // Build snapshot array for active questions + preserve historical answers for removed questions
      const activeIds = new Set(questions.map((q) => q.id));
      const payload: AcademicAnswerItem[] = [];

      for (const q of questions) {
        const val = (values[q.id] ?? '').trim();
        if (val) {
          payload.push({
            questionId: q.id,
            level: q.level,
            label: q.label,
            answerType: q.answerType,
            value: val,
          });
        }
      }

      for (const prev of Array.isArray(initialAnswers) ? initialAnswers : []) {
        if (prev?.questionId && !activeIds.has(prev.questionId) && String(prev.value ?? '').trim()) {
          payload.push(prev);
        }
      }

      const res = await api.patch(`/students/${studentId}/academic-answers`, {
        academicAnswers: payload,
      });
      toast.success('Academic details saved');
      onSaved?.(res.data?.data?.academicAnswers || payload);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save academic details');
    } finally {
      setSaving(false);
    }
  };

  const grouped = LEVEL_ORDER.map((lvl) => ({
    level: lvl,
    items: questions.filter((q) => q.level === lvl),
  })).filter((g) => g.items.length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[85vh] flex flex-col p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-primary" />
            Edit Academic Details
          </DialogTitle>
          <DialogDescription>
            {studentName}
            {categoryName ? ` · Category: ${categoryName}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-5">
          {loading ? (
            <div className="space-y-2">
              <div className="h-10 bg-muted rounded animate-pulse" />
              <div className="h-10 bg-muted rounded animate-pulse" />
            </div>
          ) : grouped.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">
              No academic questions configured for this student&apos;s program category.
            </p>
          ) : (
            grouped.map(({ level, items }) => {
              const allOptional = items.every((q) => !q.isRequired);
              return (
                <div key={level} className="space-y-3 rounded-lg border border-border p-4 bg-muted/15">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      {allOptional ? LEVEL_OPTIONAL_TITLES[level] || `${level} — optional` : LEVEL_TITLES[level] || level}
                    </h4>
                    {allOptional && (
                      <Badge variant="secondary" className="text-[10px]">Optional</Badge>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {items.map((q) => {
                      const val = values[q.id] ?? '';
                      return (
                        <div key={q.id} className="space-y-1">
                          <Label className="text-xs font-medium flex items-center gap-1.5">
                            <span>{q.label}</span>
                            {q.isRequired ? (
                              <span className="text-destructive">*</span>
                            ) : (
                              <span className="text-[10px] text-muted-foreground font-normal">(optional)</span>
                            )}
                          </Label>
                          {q.answerType === 'dropdown' ? (
                            <Select
                              value={val || '__empty__'}
                              onValueChange={(v) => setValues((prev) => ({ ...prev, [q.id]: v === '__empty__' ? '' : v }))}
                            >
                              <SelectTrigger className="h-9 text-xs">
                                <SelectValue placeholder="Select option" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__empty__">— Not set —</SelectItem>
                                {(Array.isArray(q.options) ? q.options : []).map((opt) => (
                                  <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : q.answerType === 'yesno' ? (
                            <Select
                              value={val || '__empty__'}
                              onValueChange={(v) => setValues((prev) => ({ ...prev, [q.id]: v === '__empty__' ? '' : v }))}
                            >
                              <SelectTrigger className="h-9 text-xs">
                                <SelectValue placeholder="Select Yes / No" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__empty__">— Not set —</SelectItem>
                                <SelectItem value="Yes">Yes</SelectItem>
                                <SelectItem value="No">No</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : q.answerType === 'date' ? (
                            <Input
                              type="date"
                              className="h-9 text-xs"
                              value={val}
                              onChange={(e) => setValues((prev) => ({ ...prev, [q.id]: e.target.value }))}
                            />
                          ) : q.answerType === 'year' ? (
                            <Input
                              type="number"
                              min={1950}
                              max={2100}
                              placeholder="e.g. 2022"
                              className="h-9 text-xs"
                              value={val}
                              onChange={(e) => setValues((prev) => ({ ...prev, [q.id]: e.target.value }))}
                            />
                          ) : q.answerType === 'number' ? (
                            <Input
                              type="number"
                              step="any"
                              className="h-9 text-xs"
                              value={val}
                              onChange={(e) => setValues((prev) => ({ ...prev, [q.id]: e.target.value }))}
                            />
                          ) : (
                            <Input
                              type="text"
                              className="h-9 text-xs"
                              value={val}
                              onChange={(e) => setValues((prev) => ({ ...prev, [q.id]: e.target.value }))}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <DialogFooter className="px-6 py-4 border-t border-border shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving || loading || grouped.length === 0}>
            <Save className="w-4 h-4 mr-1.5" />
            {saving ? 'Saving...' : 'Save Academic Details'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
