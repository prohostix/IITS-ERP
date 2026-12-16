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
 * Canonicalizes document names so equivalent labels match reliably:
 * - 10th / tenth / SSLC / Matric -> "tenth"
 * - 12th / twelfth / +2 / Plus Two / Inter / PUC / Higher Secondary -> "twelfth"
 * - Aadhaar / Aadhar / Adhar -> "aadhaar"
 * - Degree / Graduation -> "degree"
 * Normalises case, spaces and punctuation, and strips filler words like
 * Certificate, Mark Sheet, Marklist (including common typos like Certifiacte).
 */
export function normalizeDocumentCanonicalKey(rawName: string | null | undefined): string {
  const s = String(rawName || '')
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  if (/\baadhaa?r\b|\badhar\b/.test(s)) return 'aadhaar';
  if (/\b(10th|tenth|sslc|matric|matriculation)\b/.test(s) || /\bclass\s*(10|x)\b/.test(s)) {
    return 'tenth';
  }
  if (
    /\b(12th|twelfth|plus\s*two|inter|intermediate|puc|higher\s*secondary|hsc)\b/.test(s) ||
    /(^|\s)\+2(\s|$)/.test(s) ||
    /\bclass\s*(12|xii)\b/.test(s)
  ) {
    return 'twelfth';
  }
  if (/\b(degree|graduation)\b/.test(s)) return 'degree';
  return s
    .replace(/\b(mark\s*sheet|mark\s*list|marksheet|marklist|certifi?cate|certifiacte|card)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function documentNamesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = normalizeDocumentCanonicalKey(a);
  const kb = normalizeDocumentCanonicalKey(b);
  return Boolean(ka && kb && ka === kb);
}

/**
 * Single matcher deciding whether a stored document entry satisfies a DocumentRequirement:
 * 1. If the document carries a non-empty requirementId, match strictly by requirementId
 *    (beats any name mismatch when a requirement is renamed).
 * 2. Otherwise match by canonical key derived from reqName/name vs requirement.name.
 */
export function documentMatchesRequirement(
  doc: Record<string, any> | null | undefined,
  requirement: { id: string; name: string } | null | undefined
): boolean {
  if (!doc || !requirement) return false;

  if (typeof doc.requirementId === 'string' && doc.requirementId.trim()) {
    return doc.requirementId.trim() === requirement.id;
  }

  const reqKey = normalizeDocumentCanonicalKey(requirement.name);
  if (!reqKey) return false;
  const candidates = [doc.reqName, doc.name].filter((c) => typeof c === 'string' && c.trim());
  return candidates.some((c) => normalizeDocumentCanonicalKey(c) === reqKey);
}

/**
 * Finds the matching document entry in Enrollment.documents for a DocumentRequirement.
 * Prefers an exact requirementId match first, then falls back to canonical key match
 * on legacy entries where requirementId is null/absent.
 */
export function matchDocumentByRequirementIdFirst<T extends Record<string, any>>(
  documents: T[] | null | undefined,
  requirement: { id: string; name: string }
): T | undefined {
  if (!Array.isArray(documents) || !requirement) return undefined;

  const byId = documents.find(
    (d) => d && typeof d.requirementId === 'string' && d.requirementId.trim() === requirement.id
  );
  if (byId) return byId;

  return documents.find(
    (d) =>
      d &&
      (d.requirementId === null || d.requirementId === undefined || d.requirementId === '') &&
      documentMatchesRequirement(d, requirement)
  );
}

/**
 * Resolves the effective checklist status for a requirement from either its
 * EnrollmentDocument row or a matched legacy Enrollment.documents entry.
 * Legacy "approved" status maps to "verified" so approved legacy uploads count as verified.
 */
export function resolveRequirementDocStatus(
  checklistDoc: { status?: string | null } | null | undefined,
  legacyDoc: { status?: string | null; url?: string | null } | null | undefined
): string {
  if (checklistDoc?.status) {
    return String(checklistDoc.status).toLowerCase();
  }
  if (legacyDoc) {
    const legacyStatus = String(legacyDoc.status || '').toLowerCase();
    if (legacyStatus === 'approved' || legacyStatus === 'verified') return 'verified';
    if (legacyStatus === 'rejected') return 'rejected';
    if (legacyStatus === 'exempt') return 'exempt';
    if (legacyDoc.url) return 'uploaded';
  }
  return 'pending';
}
