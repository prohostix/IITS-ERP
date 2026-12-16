export const ACADEMIC_LEVELS = new Set(['tenth', 'twelfth', 'degree']);
export const ACADEMIC_ANSWER_TYPES = new Set(['text', 'number', 'year', 'date', 'dropdown', 'yesno']);

export interface AcademicQuestionLike {
  id: string;
  level: string;
  label: string;
  answerType: string;
  options?: any;
  isRequired: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

export interface AcademicAnswerItem {
  questionId: string;
  level: string;
  label: string;
  answerType: string;
  value: string;
}

export function isNonEmptyAnswer(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  return String(val).trim().length > 0;
}

/**
 * Normalizes submitted academic answers into snapshot objects
 * { questionId, level, label, answerType, value }.
 * - Uses current question metadata when questionId matches an active question.
 * - Preserves historical snapshot metadata for answers whose question was deleted/deactivated.
 */
export function normalizeAcademicAnswers(
  questions: AcademicQuestionLike[],
  rawAnswers: unknown
): AcademicAnswerItem[] {
  const list = Array.isArray(rawAnswers) ? rawAnswers : [];
  const qById = new Map<string, AcademicQuestionLike>();
  for (const q of questions || []) {
    if (q && q.id) qById.set(q.id, q);
  }

  const byQuestionId = new Map<string, AcademicAnswerItem>();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const raw = entry as any;
    const questionId = typeof raw.questionId === 'string' ? raw.questionId.trim() : '';
    if (!questionId) continue;
    const valStr = raw.value === undefined || raw.value === null ? '' : String(raw.value).trim();
    if (!valStr) continue;

    const q = qById.get(questionId);
    byQuestionId.set(questionId, {
      questionId,
      level: q?.level || String(raw.level || 'tenth'),
      label: q?.label || String(raw.label || 'Question'),
      answerType: q?.answerType || String(raw.answerType || 'text'),
      value: valStr,
    });
  }

  return Array.from(byQuestionId.values());
}

/**
 * Validates that every active required question has a non-empty answer.
 * Returns normalized snapshot answers + missing required labels (if any).
 */
export function validateAcademicAnswers(
  questions: AcademicQuestionLike[],
  rawAnswers: unknown
): {
  ok: boolean;
  normalized: AcademicAnswerItem[];
  missingLabels: string[];
  firstMissingLabel: string | null;
} {
  const activeQuestions = (questions || []).filter((q) => q.isActive !== false);
  const normalized = normalizeAcademicAnswers(activeQuestions, rawAnswers);
  const answeredIds = new Set(
    normalized.filter((a) => isNonEmptyAnswer(a.value)).map((a) => a.questionId)
  );

  const missingLabels: string[] = [];
  for (const q of activeQuestions) {
    if (q.isRequired && !answeredIds.has(q.id)) {
      missingLabels.push(q.label);
    }
  }

  return {
    ok: missingLabels.length === 0,
    normalized,
    missingLabels,
    firstMissingLabel: missingLabels[0] || null,
  };
}

/**
 * Computes which active required questions are unanswered for a student's enrollment.
 */
export function findMissingAcademicQuestions(
  questions: AcademicQuestionLike[],
  storedAnswers: unknown
): Array<{ questionId: string; level: string; label: string }> {
  const activeRequired = (questions || []).filter((q) => q.isActive !== false && Boolean(q.isRequired));
  if (activeRequired.length === 0) return [];

  const list = Array.isArray(storedAnswers) ? storedAnswers : [];
  const answeredIds = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const raw = entry as any;
    if (typeof raw.questionId === 'string' && isNonEmptyAnswer(raw.value)) {
      answeredIds.add(raw.questionId);
    }
  }

  return activeRequired
    .filter((q) => !answeredIds.has(q.id))
    .map((q) => ({ questionId: q.id, level: q.level, label: q.label }));
}

/**
 * Matches an uploaded document entry from Enrollment.documents against a DocumentRequirement.
 * Rule (Defect 5): match by requirementId first; fall back to name ONLY when requirementId is null/absent.
 * This ensures renaming a requirement never breaks matching for already-uploaded documents.
 */
export function matchDocumentByRequirementIdFirst<T extends Record<string, any>>(
  documents: T[] | null | undefined,
  requirement: { id: string; name: string }
): T | undefined {
  if (!Array.isArray(documents) || !requirement) return undefined;

  // 1. Primary: stable requirementId match
  const byId = documents.find(
    (d) => d && typeof d.requirementId === 'string' && d.requirementId === requirement.id
  );
  if (byId) return byId;

  // 2. Fallback: name match ONLY for legacy entries where requirementId is null/undefined
  const targetName = String(requirement.name || '').trim().toLowerCase();
  if (!targetName) return undefined;
  return documents.find((d) => {
    if (!d) return false;
    if (d.requirementId !== null && d.requirementId !== undefined && d.requirementId !== '') {
      return false;
    }
    const storedName = String(d.reqName || d.name || '').trim().toLowerCase();
    return storedName === targetName;
  });
}

/**
 * Canonicalizes document names so equivalent labels (e.g. "Aadhaar Card" / "Aadhar",
 * "10th Certificate" / "10th Mark Sheet" / "SSLC", "12th Certificate" / "+2 Marklist",
 * "Degree Certificate" / "Graduation") match consistently across center config and category requirements.
 */
export function normalizeDocumentCanonicalKey(rawName: string | null | undefined): string {
  const s = String(rawName || '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  if (/\baadhaa?r\b/.test(s)) return 'doc_aadhaar';
  if (/\b(10th|tenth|sslc)\b/.test(s) || /\bclass\s*(10|x)\b/.test(s)) return 'doc_10th';
  if (/\b(12th|twelfth|plus\s*two)\b/.test(s) || /(^|\s)\+2(\s|$)/.test(s) || /\bclass\s*(12|xii)\b/.test(s)) return 'doc_12th';
  if (/\b(degree|graduation)\b/.test(s)) return 'doc_degree';
  return s
    .replace(/\b(mark\s*sheet|mark\s*list|marksheet|marklist|certificate)\b/g, 'certificate')
    .replace(/\s+/g, ' ')
    .trim();
}

export function documentNamesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = normalizeDocumentCanonicalKey(a);
  const kb = normalizeDocumentCanonicalKey(b);
  return Boolean(ka && kb && ka === kb);
}
