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
 * - Signature / Sign -> "signature" (excluded from document requirement matching)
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
  if (/\bsign(ature)?\b/.test(s)) return 'signature';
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

const EXCLUDED_CANONICAL_KEYS = new Set([
  'signature',
  'additional',
  'additional document',
  'additional documents',
  'other',
  'refund receipt',
]);

export function hasDocumentFile(doc: Record<string, any> | null | undefined): boolean {
  if (!doc) return false;
  const url = typeof doc.url === 'string' ? doc.url.trim() : '';
  const fileUrl = typeof doc.fileUrl === 'string' ? doc.fileUrl.trim() : '';
  return Boolean(url || fileUrl);
}

function isUnlinkedAdditionalDocument(doc: Record<string, any> | null | undefined): boolean {
  if (!doc) return false;
  if (doc.isAdditional === true) return true;
  const docType = String(doc.type || '').trim().toLowerCase();
  if (docType === 'additional' || docType === 'additional_document' || docType === 'refund_receipt') {
    return true;
  }
  const docCategory = String(doc.category || '').trim().toLowerCase();
  if (docCategory === 'additional') return true;
  if (typeof doc.reqName === 'string' && doc.reqName.trim()) {
    const reqKey = normalizeDocumentCanonicalKey(doc.reqName);
    if (EXCLUDED_CANONICAL_KEYS.has(reqKey)) return true;
  }
  return false;
}

function isSignatureDocument(doc: Record<string, any> | null | undefined): boolean {
  if (!doc) return false;
  return getDocumentCanonicalKey(doc) === 'signature';
}

function getDocumentCanonicalKey(doc: Record<string, any> | null | undefined): string {
  if (!doc) return '';
  // Prefer reqName (the document type slot) when present so a filename like
  // "20433_Inter_Marksheet_0.jpeg" uploaded under reqName "10th Certificate"
  // only gets the canonical key of its slot ("tenth"), not a second key from the filename.
  if (typeof doc.reqName === 'string' && doc.reqName.trim()) {
    const key = normalizeDocumentCanonicalKey(doc.reqName);
    if (key) return key;
  }
  for (const fallback of [doc.name, doc.fileName]) {
    if (typeof fallback === 'string' && fallback.trim()) {
      const key = normalizeDocumentCanonicalKey(fallback);
      if (key) return key;
    }
  }
  return '';
}

export function documentNamesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = normalizeDocumentCanonicalKey(a);
  const kb = normalizeDocumentCanonicalKey(b);
  if (!ka || !kb || EXCLUDED_CANONICAL_KEYS.has(ka) || EXCLUDED_CANONICAL_KEYS.has(kb)) {
    return false;
  }
  return ka === kb;
}

/**
 * Single matcher deciding whether a stored document entry satisfies a DocumentRequirement:
 * 1. Signature documents are never allowed to satisfy any document requirement.
 * 2. If the document carries a non-empty requirementId, match strictly by requirementId
 *    (beats any name mismatch when a requirement is renamed).
 * 3. Otherwise match by the document's single canonical key (reqName preferred over name)
 *    against requirement.name.
 */
export function documentMatchesRequirement(
  doc: Record<string, any> | null | undefined,
  requirement: { id: string; name: string } | null | undefined
): boolean {
  if (!doc || !requirement) return false;
  if (isSignatureDocument(doc) || isUnlinkedAdditionalDocument(doc)) return false;

  if (typeof doc.requirementId === 'string' && doc.requirementId.trim()) {
    return doc.requirementId.trim() === requirement.id;
  }

  const reqKey = normalizeDocumentCanonicalKey(requirement.name);
  if (!reqKey || EXCLUDED_CANONICAL_KEYS.has(reqKey)) return false;

  const docKey = getDocumentCanonicalKey(doc);
  if (!docKey || EXCLUDED_CANONICAL_KEYS.has(docKey)) return false;
  return docKey === reqKey;
}

/**
 * Finds the matching document entry in Enrollment.documents for a DocumentRequirement.
 * Prefers an exact requirementId match first, then falls back to canonical key match
 * on legacy entries where requirementId is null/absent.
 * Optional `usedDocs` prevents one stored document from satisfying more than one requirement.
 */
export function matchDocumentByRequirementIdFirst<T extends Record<string, any>>(
  documents: T[] | null | undefined,
  requirement: { id: string; name: string },
  usedDocs?: Set<T>
): T | undefined {
  if (!Array.isArray(documents) || !requirement) return undefined;

  const isAvailable = (d: T | null | undefined): d is T =>
    Boolean(d) && (!usedDocs || !usedDocs.has(d)) && !isSignatureDocument(d) && !isUnlinkedAdditionalDocument(d);

  const byId = documents.find(
    (d) => isAvailable(d) && typeof d.requirementId === 'string' && d.requirementId.trim() === requirement.id
  );
  if (byId) {
    if (usedDocs) usedDocs.add(byId);
    return byId;
  }

  const byCanonical = documents.find(
    (d) =>
      isAvailable(d) &&
      (d.requirementId === null || d.requirementId === undefined || d.requirementId === '') &&
      documentMatchesRequirement(d, requirement)
  );
  if (byCanonical && usedDocs) {
    usedDocs.add(byCanonical);
  }
  return byCanonical;
}

/**
 * Assigns stored documents to requirements 1-to-1 so one stored document can satisfy
 * at most one requirement.
 * Pass 1: exact requirementId matches (beats name mismatches).
 * Pass 2: canonical-key matches on remaining unused legacy entries without requirementId.
 * Signature documents are excluded, and unmatched requirements receive no leftover document.
 */
export function matchDocumentsToRequirements<T extends Record<string, any>>(
  documents: T[] | null | undefined,
  requirements: Array<{ id: string; name: string }>
): Map<string, T> {
  const matched = new Map<string, T>();
  if (!Array.isArray(documents) || !Array.isArray(requirements) || requirements.length === 0) {
    return matched;
  }

  const used = new Set<T>();

  // Pass 1: exact requirementId match
  for (const req of requirements) {
    const byId = documents.find(
      (d) =>
        d &&
        !used.has(d) &&
        !isSignatureDocument(d) &&
        !isUnlinkedAdditionalDocument(d) &&
        typeof d.requirementId === 'string' &&
        d.requirementId.trim() === req.id
    );
    if (byId) {
      used.add(byId);
      matched.set(req.id, byId);
    }
  }

  // Pass 2: canonical key match on remaining unused legacy entries (requirementId null/empty)
  for (const req of requirements) {
    if (matched.has(req.id)) continue;
    const byCanonical = documents.find(
      (d) =>
        d &&
        !used.has(d) &&
        !isSignatureDocument(d) &&
        !isUnlinkedAdditionalDocument(d) &&
        (d.requirementId === null || d.requirementId === undefined || d.requirementId === '') &&
        documentMatchesRequirement(d, req)
    );
    if (byCanonical) {
      used.add(byCanonical);
      matched.set(req.id, byCanonical);
    }
  }

  return matched;
}

/**
 * Resolves the effective checklist status for a requirement from either its
 * EnrollmentDocument row or a matched legacy Enrollment.documents entry.
 * Legacy "approved" status maps to "verified" so approved legacy uploads count as verified,
 * provided the legacy entry actually has a file attached.
 * If no matching document with a file exists (and it is not explicitly verified/exempt/rejected),
 * returns "pending" (missing).
 */
export function resolveRequirementDocStatus(
  checklistDoc: { status?: string | null; fileUrl?: string | null; formData?: any } | null | undefined,
  legacyDoc: { status?: string | null; url?: string | null; fileUrl?: string | null } | null | undefined
): string {
  if (checklistDoc?.status) {
    const status = String(checklistDoc.status).toLowerCase();
    if (
      status === 'uploaded' &&
      checklistDoc.fileUrl !== undefined &&
      !hasDocumentFile(checklistDoc) &&
      !checklistDoc.formData &&
      !hasDocumentFile(legacyDoc)
    ) {
      return 'pending';
    }
    return status;
  }
  if (legacyDoc) {
    const legacyStatus = String(legacyDoc.status || '').toLowerCase();
    if (legacyStatus === 'rejected') return 'rejected';
    if (legacyStatus === 'exempt') return 'exempt';
    if (!hasDocumentFile(legacyDoc)) return 'pending';
    if (legacyStatus === 'approved' || legacyStatus === 'verified') return 'verified';
    return 'uploaded';
  }
  return 'pending';
}

function mapChecklistStatusToDrawerStatus(rawStatus: string | null | undefined): string {
  const s = String(rawStatus || '').toLowerCase();
  if (s === 'verified' || s === 'exempt') return 'approved';
  if (s === 'rejected') return 'rejected';
  if (s === 'uploaded') return 'uploaded';
  return 'pending';
}

/**
 * Single source of truth for displaying an enrollment's documents in the ops review drawer
 * and the student detail drawer.
 * Reads `enrollmentDocuments` rows first (matching the checklist and Documents Pending report),
 * falling back to the legacy `Enrollment.documents` list only when no `enrollmentDocuments`
 * rows exist (or for a category requirement that has no `enrollmentDocuments` row yet).
 */
export function buildUnifiedEnrollmentDocuments(enrollment: {
  enrollmentDocuments?: Array<{
    id?: string;
    requirementId: string;
    status?: string | null;
    fileUrl?: string | null;
    fileName?: string | null;
    note?: string | null;
    requirement?: { id: string; name: string } | null;
  }> | null;
  documents?: any;
  program?: {
    category?: {
      requirements?: Array<{ id: string; name: string; isActive?: boolean; sortOrder?: number }> | null;
    } | null;
  } | null;
}): Array<Record<string, any>> {
  const checklistRows = Array.isArray(enrollment?.enrollmentDocuments) ? enrollment.enrollmentDocuments : [];
  const legacyDocs = Array.isArray(enrollment?.documents) ? (enrollment.documents as Array<Record<string, any>>) : [];

  if (checklistRows.length === 0) {
    return legacyDocs;
  }

  const reqs = (enrollment?.program?.category?.requirements || []).filter((r) => r.isActive !== false);
  const reqNameById = new Map<string, string>();
  for (const r of reqs) {
    reqNameById.set(r.id, r.name);
  }
  for (const row of checklistRows) {
    if (row.requirement?.id && row.requirement?.name) {
      reqNameById.set(row.requirement.id, row.requirement.name);
    }
  }

  const allReqsForMatching = Array.from(reqNameById.entries()).map(([id, name]) => ({ id, name }));
  const legacyByReqId = matchDocumentsToRequirements(legacyDocs, allReqsForMatching);
  const checklistByReqId = new Map(checklistRows.map((row) => [row.requirementId, row]));

  const unified: Array<Record<string, any>> = [];
  const emittedReqIds = new Set<string>();

  for (const row of checklistRows) {
    emittedReqIds.add(row.requirementId);
    const reqName = row.requirement?.name || reqNameById.get(row.requirementId) || row.fileName || 'Document';
    const matchedLegacy = legacyByReqId.get(row.requirementId) || null;
    unified.push({
      id: row.id,
      requirementId: row.requirementId,
      reqName,
      name: row.fileName || matchedLegacy?.name || reqName,
      url: row.fileUrl || matchedLegacy?.url || null,
      status: mapChecklistStatusToDrawerStatus(row.status),
      remarks: row.note || matchedLegacy?.remarks || null,
    });
  }

  // For category requirements with no enrollment_documents row yet (e.g. SGVU TEST +2 Marklist),
  // include the matched legacy document if it has a file so drawers match the checklist and report.
  for (const req of reqs) {
    if (emittedReqIds.has(req.id)) continue;
    const legacyDoc = legacyByReqId.get(req.id);
    if (legacyDoc && hasDocumentFile(legacyDoc)) {
      unified.push({
        ...legacyDoc,
        requirementId: req.id,
        reqName: req.name,
        name: legacyDoc.name || req.name,
        url: legacyDoc.url || legacyDoc.fileUrl || null,
        status: resolveRequirementDocStatus(null, legacyDoc) === 'verified' ? 'approved' : (legacyDoc.status || 'uploaded'),
      });
    }
  }

  // Append clearly labelled display-only extras (Signature and Additional Documents)
  // that were not matched to any requirement. They carry isExtra/isAdditional and
  // requirementId: null so they never satisfy a requirement or affect the pending report.
  const consumedLegacyDocs = new Set(legacyByReqId.values());
  const emittedUrls = new Set(unified.map((u) => u.url).filter(Boolean));
  for (const d of legacyDocs) {
    if (!d || !hasDocumentFile(d)) continue;
    if (consumedLegacyDocs.has(d)) continue;
    const docUrl = d.url || d.fileUrl || null;
    if (docUrl && emittedUrls.has(docUrl)) continue;
    if (isSignatureDocument(d)) {
      if (docUrl) emittedUrls.add(docUrl);
      unified.push({
        ...d,
        requirementId: null,
        reqName: 'Signature (extra)',
        name: d.name || 'Signature',
        url: docUrl,
        isExtra: true,
        isAdditional: true,
      });
    } else if (isUnlinkedAdditionalDocument(d) || !d.reqName) {
      if (docUrl) emittedUrls.add(docUrl);
      unified.push({
        ...d,
        requirementId: null,
        reqName: 'Additional Document',
        name: d.name || d.reqName || 'Additional Document',
        url: docUrl,
        isExtra: true,
        isAdditional: true,
      });
    }
  }

  return unified;
}
