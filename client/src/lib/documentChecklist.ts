export interface ChecklistRequirement {
  id: string;
  name: string;
  helpText?: string | null;
  kind?: 'upload' | 'form' | string;
  isRequired: boolean;
  allowedTypes?: string[];
  maxSizeMb?: number;
  formFields?: Array<{ label: string; type: string; required?: boolean }>;
}

export interface ChecklistRowState {
  status: string;
  fileUrl?: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  formData?: Record<string, string>;
  note?: string;
  error?: string;
}

export type ChecklistStateMap = Record<string, ChecklistRowState>;

export function validateChecklistFile(
  file: { name: string; size: number },
  requirement: Pick<ChecklistRequirement, 'allowedTypes' | 'maxSizeMb'>
): { valid: boolean; error: string | null } {
  const allowed = Array.isArray(requirement.allowedTypes)
    ? requirement.allowedTypes.map((t) => String(t).replace(/^\./, '').trim().toLowerCase()).filter(Boolean)
    : [];

  if (allowed.length > 0) {
    const parts = String(file.name || '').split('.');
    const ext = parts.length > 1 ? parts[parts.length - 1].trim().toLowerCase() : '';
    if (!ext || !allowed.includes(ext)) {
      return {
        valid: false,
        error: `File type "${ext ? `.${ext}` : 'unknown'}" is not allowed. Accepted: ${allowed.map((t) => t.toUpperCase()).join(', ')}.`,
      };
    }
  }

  const maxMb = requirement.maxSizeMb && requirement.maxSizeMb > 0 ? requirement.maxSizeMb : 5;
  const maxBytes = maxMb * 1024 * 1024;
  if (typeof file.size === 'number' && file.size > maxBytes) {
    const actualMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File is too large (${actualMb} MB). Maximum allowed size is ${maxMb} MB.`,
    };
  }

  return { valid: true, error: null };
}

export function applyChecklistUploadSuccess(
  prev: ChecklistStateMap,
  requirementId: string,
  uploaded: { fileUrl: string; fileName: string; mimeType?: string; sizeBytes?: number }
): ChecklistStateMap {
  return {
    ...prev,
    [requirementId]: {
      ...prev[requirementId],
      status: 'uploaded',
      fileUrl: uploaded.fileUrl,
      fileName: uploaded.fileName,
      mimeType: uploaded.mimeType,
      sizeBytes: uploaded.sizeBytes,
      note: undefined,
      error: undefined,
    },
  };
}

export function applyChecklistUploadFailure(
  prev: ChecklistStateMap,
  requirementId: string,
  errorMessage: string
): ChecklistStateMap {
  const existing = prev[requirementId];
  const nextStatus =
    existing && ['uploaded', 'verified', 'exempt'].includes((existing.status || '').toLowerCase())
      ? existing.status
      : 'pending';
  return {
    ...prev,
    [requirementId]: {
      ...existing,
      status: nextStatus,
      error: errorMessage || 'Upload failed',
    },
  };
}

export function computeChecklistSummary(
  requirements: ChecklistRequirement[],
  checklistMap: ChecklistStateMap,
  enforceBlock: boolean
) {
  const requiredReqs = (requirements || []).filter((r) => Boolean(r.isRequired));
  const missingReqs = requiredReqs.filter((r) => {
    const st = (checklistMap[r.id]?.status || '').toLowerCase();
    return !['uploaded', 'verified', 'exempt'].includes(st);
  });
  return {
    totalRequired: requiredReqs.length,
    outstandingCount: missingReqs.length,
    missingReqs,
    blocked: Boolean(enforceBlock) && missingReqs.length > 0,
  };
}

export function buildChecklistSubmissionsPayload(checklistMap: ChecklistStateMap) {
  return Object.entries(checklistMap)
    .filter(([, v]) => v && (v.fileUrl || (v.formData && Object.keys(v.formData).length > 0)))
    .map(([requirementId, v]) => ({
      requirementId,
      status: v.status,
      fileUrl: v.fileUrl || null,
      fileName: v.fileName || null,
      mimeType: v.mimeType || null,
      sizeBytes: v.sizeBytes ?? null,
      formData: v.formData || null,
    }));
}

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

export interface BranchDocDef {
  key: string;
  label: string;
}

export const BRANCH_DOCUMENT_DEFS: readonly BranchDocDef[] = [
  { key: 'doc_aadhaar', label: 'Aadhaar Card' },
  { key: 'doc_10th', label: '10th Certificate' },
  { key: 'doc_12th', label: '12th Certificate' },
  { key: 'doc_degree', label: 'Degree Certificate' },
];

export function getUncoveredCenterRequiredDocs(
  customEnrollmentFields: unknown,
  categoryRequirements: Array<{ name: string }>
): BranchDocDef[] {
  // Single source of truth: when the program's category has requirements,
  // ignore the study centre's old doc_* list completely.
  const reqs = Array.isArray(categoryRequirements) ? categoryRequirements : [];
  if (reqs.length > 0) return [];

  if (!customEnrollmentFields) return [];
  let config: Record<string, any> = {};
  if (typeof customEnrollmentFields === 'string') {
    try {
      config = JSON.parse(customEnrollmentFields) || {};
    } catch {
      return [];
    }
  } else if (typeof customEnrollmentFields === 'object' && !Array.isArray(customEnrollmentFields)) {
    config = customEnrollmentFields as Record<string, any>;
  }
  return BRANCH_DOCUMENT_DEFS.filter((doc) => config[doc.key] === 'required');
}

export function computeUnifiedDocumentSummary(params: {
  requirements: ChecklistRequirement[];
  checklistMap: ChecklistStateMap;
  enforceBlock: boolean;
  uncoveredCenterDocs: BranchDocDef[];
  uploadedDocuments: Array<{ name?: string; reqName?: string; url?: string }>;
}) {
  const { requirements, checklistMap, enforceBlock, uncoveredCenterDocs, uploadedDocuments } = params;
  const docs = Array.isArray(uploadedDocuments) ? uploadedDocuments : [];
  const requiredReqs = (requirements || []).filter((r) => Boolean(r.isRequired));

  const missingCategoryReqs = requiredReqs.filter((r) => {
    const st = (checklistMap[r.id]?.status || '').toLowerCase();
    if (['uploaded', 'verified', 'exempt'].includes(st)) return false;
    const draftMatch = docs.some((d) => Boolean(d?.url) && documentNamesMatch(d.reqName || d.name, r.name));
    return !draftMatch;
  });

  const missingCenterDocs = (uncoveredCenterDocs || []).filter(
    (doc) =>
      !docs.some(
        (d) =>
          Boolean(d?.url) &&
          (d.reqName === doc.label || documentNamesMatch(d.reqName || d.name, doc.label))
      )
  );

  const totalRequired = requiredReqs.length + (uncoveredCenterDocs || []).length;
  const outstandingCount = missingCategoryReqs.length + missingCenterDocs.length;
  const blockingMissingCount = (enforceBlock ? missingCategoryReqs.length : 0) + missingCenterDocs.length;
  const blocked = blockingMissingCount > 0;

  return {
    totalRequired,
    outstandingCount,
    blockingMissingCount,
    missingCategoryReqs,
    missingCenterDocs,
    blocked,
  };
}
