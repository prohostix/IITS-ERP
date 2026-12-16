import prisma from '../lib/prisma.js';

export const SATISFYING_DOC_STATUSES = new Set(['uploaded', 'verified', 'exempt']);

export interface RequirementLike {
  id: string;
  name: string;
  kind?: string;
  isRequired: boolean;
  isActive?: boolean;
  helpText?: string | null;
  allowedTypes?: string[];
  maxSizeMb?: number;
  formFields?: any;
  sortOrder?: number;
}

export interface SubmissionLike {
  requirementId: string;
  status?: string | null;
  fileUrl?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  formData?: any;
  note?: string | null;
}

export interface CategoryLike {
  id: string;
  name: string;
  code?: string;
  enforceBlock: boolean;
}

export interface DocumentGateResult {
  hasCategory: boolean;
  enforceBlock: boolean;
  blocked: boolean;
  totalRequired: number;
  satisfiedRequired: number;
  missingRequired: RequirementLike[];
  missingNames: string[];
  message: string | null;
}

/**
 * Pure, deterministic evaluation of document requirements for an enrollment.
 * - If the program has no category, returns hasCategory: false, blocked: false.
 * - Optional requirements never block.
 * - A required requirement is satisfied only when status is uploaded, verified, or exempt.
 * - Pending, rejected, or missing records count as missing.
 * - Blocks ONLY when category.enforceBlock is true and at least one required item is missing.
 */
export function evaluateDocumentGate(params: {
  category: CategoryLike | null | undefined;
  requirements: RequirementLike[];
  submissions: SubmissionLike[];
}): DocumentGateResult {
  const { category, requirements, submissions } = params;
  if (!category) {
    return {
      hasCategory: false,
      enforceBlock: false,
      blocked: false,
      totalRequired: 0,
      satisfiedRequired: 0,
      missingRequired: [],
      missingNames: [],
      message: null,
    };
  }

  const activeReqs = (requirements || []).filter((r) => r.isActive !== false);
  const subByReqId = new Map<string, SubmissionLike>();
  for (const s of submissions || []) {
    if (s && s.requirementId) {
      subByReqId.set(s.requirementId, s);
    }
  }

  const requiredReqs = activeReqs.filter((r) => Boolean(r.isRequired));
  const missingRequired: RequirementLike[] = [];

  for (const req of requiredReqs) {
    const sub = subByReqId.get(req.id);
    const status = (sub?.status || '').toLowerCase();
    const isSatisfied =
      SATISFYING_DOC_STATUSES.has(status) ||
      // When submitting inline on enrollment creation before DB row exists,
      // a submission with fileUrl or non-empty formData counts as uploaded
      // unless explicitly marked pending or rejected.
      (!status && Boolean(sub && (sub.fileUrl || (sub.formData && Object.keys(sub.formData).length > 0))));

    if (!isSatisfied) {
      missingRequired.push(req);
    }
  }

  const enforceBlock = Boolean(category.enforceBlock);
  const blocked = enforceBlock && missingRequired.length > 0;
  const missingNames = missingRequired.map((r) => r.name);
  const message = blocked
    ? `Missing required documents for ${category.name}: ${missingNames.join(', ')}`
    : null;

  return {
    hasCategory: true,
    enforceBlock,
    blocked,
    totalRequired: requiredReqs.length,
    satisfiedRequired: requiredReqs.length - missingRequired.length,
    missingRequired,
    missingNames,
    message,
  };
}

/**
 * Loads the program's category and active document requirements and evaluates the gate.
 */
export async function checkEnrollmentDocumentGate(
  programId: string,
  organizationId: string,
  providedSubmissions: SubmissionLike[] = []
): Promise<DocumentGateResult & { category: CategoryLike | null; requirements: RequirementLike[] }> {
  const program = await prisma.program.findUnique({
    where: { id: programId },
    select: {
      id: true,
      organizationId: true,
      categoryId: true,
      category: {
        select: {
          id: true,
          name: true,
          code: true,
          enforceBlock: true,
          requirements: {
            where: { isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          },
        },
      },
    },
  });

  const inSameOrg = !program?.organizationId || program.organizationId === organizationId;
  const category = inSameOrg && program?.category
    ? {
        id: program.category.id,
        name: program.category.name,
        code: program.category.code,
        enforceBlock: program.category.enforceBlock,
      }
    : null;
  const requirements = (inSameOrg && program?.category?.requirements) ? program.category.requirements : [];

  const result = evaluateDocumentGate({
    category,
    requirements,
    submissions: providedSubmissions,
  });

  return {
    ...result,
    category,
    requirements,
  };
}

/**
 * Persists any inline checklist submissions provided during enrollment creation
 * into enrollment_documents. Skips unknown requirementIds safely.
 */
export async function persistInitialEnrollmentDocuments(params: {
  enrollmentId: string;
  requirements: RequirementLike[];
  submissions: SubmissionLike[];
  uploadedBy: string;
}) {
  const { enrollmentId, requirements, submissions, uploadedBy } = params;
  if (!submissions || submissions.length === 0 || !requirements || requirements.length === 0) return;

  const validReqIds = new Set(requirements.map((r) => r.id));
  const now = new Date();

  for (const sub of submissions) {
    if (!sub?.requirementId || !validReqIds.has(sub.requirementId)) continue;
    const hasPayload = Boolean(sub.fileUrl || (sub.formData && Object.keys(sub.formData).length > 0));
    if (!hasPayload) continue;

    await prisma.enrollmentDocument.upsert({
      where: {
        enrollmentId_requirementId: {
          enrollmentId,
          requirementId: sub.requirementId,
        },
      },
      create: {
        enrollmentId,
        requirementId: sub.requirementId,
        status: 'uploaded',
        fileUrl: sub.fileUrl || null,
        fileName: sub.fileName || null,
        mimeType: sub.mimeType || null,
        sizeBytes: typeof sub.sizeBytes === 'number' ? sub.sizeBytes : null,
        formData: sub.formData ?? undefined,
        uploadedBy,
        uploadedAt: now,
      },
      update: {
        status: 'uploaded',
        fileUrl: sub.fileUrl || null,
        fileName: sub.fileName || null,
        mimeType: sub.mimeType || null,
        sizeBytes: typeof sub.sizeBytes === 'number' ? sub.sizeBytes : null,
        formData: sub.formData ?? undefined,
        note: null,
        uploadedBy,
        uploadedAt: now,
      },
    });
  }
}
