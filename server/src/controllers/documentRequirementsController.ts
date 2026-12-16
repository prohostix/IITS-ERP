// @ts-nocheck
import { Response } from 'express';
import path from 'path';
import prisma from '../lib/prisma.js';
import { AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { evaluateDocumentGate, SATISFYING_DOC_STATUSES } from '../utils/documentRequirementsGate.js';
import {
  ACADEMIC_LEVELS,
  ACADEMIC_ANSWER_TYPES,
  matchDocumentsToRequirements,
  resolveRequirementDocStatus,
} from '../utils/academicQuestionsHelper.js';
import { advanceAfterDocumentReview } from './enrollmentReviewController.js';

const VALID_KINDS = new Set(['upload', 'form']);
const VALID_STATUS_UPDATES = new Set(['verified', 'rejected', 'exempt']);

// ============================================================
// 1. PROGRAM CATEGORIES (/api/v1/document-categories)
// ============================================================

export const listDocumentCategories = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const categories = await prisma.programCategory.findMany({
    where: { organizationId },
    include: {
      _count: {
        select: {
          programs: { where: { isDeleted: false } },
          requirements: { where: { isActive: true } },
          academicQuestions: { where: { isActive: true } },
        },
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });

  const data = categories.map((c) => ({
    ...c,
    programCount: c._count.programs,
    requirementCount: c._count.requirements,
    questionCount: c._count.academicQuestions,
  }));

  res.json({ success: true, count: data.length, data });
});

export const createDocumentCategory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { name, code, sortOrder, isActive, enforceBlock } = req.body || {};

  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName) {
    res.status(400).json({ success: false, message: 'Category name is required' });
    return;
  }
  const cleanCode =
    typeof code === 'string' && code.trim()
      ? code.trim().toUpperCase()
      : cleanName.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 20);

  const existing = await prisma.programCategory.findFirst({
    where: { organizationId, name: { equals: cleanName, mode: 'insensitive' } },
  });
  if (existing) {
    res.status(409).json({ success: false, message: `Category "${cleanName}" already exists` });
    return;
  }

  const maxSort = await prisma.programCategory.aggregate({
    where: { organizationId },
    _max: { sortOrder: true },
  });

  const created = await prisma.programCategory.create({
    data: {
      organizationId,
      name: cleanName,
      code: cleanCode,
      sortOrder: typeof sortOrder === 'number' ? sortOrder : (maxSort._max.sortOrder ?? 0) + 1,
      isActive: isActive !== undefined ? Boolean(isActive) : true,
      enforceBlock: Boolean(enforceBlock),
    },
  });

  res.status(201).json({ success: true, data: { ...created, programCount: 0, requirementCount: 0 } });
});

export const updateDocumentCategory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id } = req.params;

  const existing = await prisma.programCategory.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Category not found' });
    return;
  }

  const { name, code, sortOrder, isActive, enforceBlock } = req.body || {};
  const data: any = {};

  if (name !== undefined) {
    const cleanName = String(name).trim();
    if (!cleanName) {
      res.status(400).json({ success: false, message: 'Category name cannot be empty' });
      return;
    }
    const dup = await prisma.programCategory.findFirst({
      where: { organizationId, name: { equals: cleanName, mode: 'insensitive' }, NOT: { id } },
    });
    if (dup) {
      res.status(409).json({ success: false, message: `Category "${cleanName}" already exists` });
      return;
    }
    data.name = cleanName;
  }
  if (code !== undefined) data.code = String(code).trim().toUpperCase();
  if (sortOrder !== undefined && !isNaN(Number(sortOrder))) data.sortOrder = Number(sortOrder);
  if (isActive !== undefined) data.isActive = Boolean(isActive);
  if (enforceBlock !== undefined) data.enforceBlock = Boolean(enforceBlock);

  const updated = await prisma.programCategory.update({
    where: { id },
    data,
    include: {
      _count: {
        select: {
          programs: { where: { isDeleted: false } },
          requirements: { where: { isActive: true } },
        },
      },
    },
  });

  res.json({
    success: true,
    data: {
      ...updated,
      programCount: updated._count.programs,
      requirementCount: updated._count.requirements,
    },
  });
});

export const deleteDocumentCategory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id } = req.params;
  const replacementCategoryId =
    (req.body?.replacementCategoryId || req.query?.replacementCategoryId || '').toString().trim() || null;

  const existing = await prisma.programCategory.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Category not found' });
    return;
  }

  const programCount = await prisma.program.count({
    where: { organizationId, categoryId: id, isDeleted: false },
  });

  if (programCount > 0 && !replacementCategoryId) {
    res.status(400).json({
      success: false,
      message: `Cannot delete "${existing.name}" because ${programCount} ${programCount === 1 ? 'program still uses' : 'programs still use'} it. Select a replacement category first.`,
      programCount,
    });
    return;
  }

  if (replacementCategoryId) {
    if (replacementCategoryId === id) {
      res.status(400).json({ success: false, message: 'Replacement category must be different from the category being deleted' });
      return;
    }
    const replacement = await prisma.programCategory.findFirst({
      where: { id: replacementCategoryId, organizationId },
    });
    if (!replacement) {
      res.status(404).json({ success: false, message: 'Replacement category not found' });
      return;
    }
  }

  // Check if any requirements under this category have enrollment_documents (RESTRICT FK)
  const submittedDocsCount = await prisma.enrollmentDocument.count({
    where: { requirement: { categoryId: id } },
  });
  if (submittedDocsCount > 0) {
    res.status(409).json({
      success: false,
      message: `Cannot delete "${existing.name}" because ${submittedDocsCount} student document submissions reference its requirements.`,
    });
    return;
  }

  await prisma.$transaction(async (tx) => {
    if (replacementCategoryId && programCount > 0) {
      await tx.program.updateMany({
        where: { organizationId, categoryId: id },
        data: { categoryId: replacementCategoryId },
      });
    }
    await tx.programCategory.delete({ where: { id } });
  });

  res.json({ success: true, message: 'Category deleted' });
});

export const copyCategoryRequirements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const targetCategoryId = req.params.id;
  const { sourceCategoryId } = req.body || {};

  if (!sourceCategoryId || sourceCategoryId === targetCategoryId) {
    res.status(400).json({ success: false, message: 'Choose a different source category to copy from' });
    return;
  }

  const [targetCat, sourceCat] = await Promise.all([
    prisma.programCategory.findFirst({ where: { id: targetCategoryId, organizationId } }),
    prisma.programCategory.findFirst({ where: { id: sourceCategoryId, organizationId } }),
  ]);

  if (!targetCat || !sourceCat) {
    res.status(404).json({ success: false, message: 'Category not found' });
    return;
  }

  const [sourceReqs, existingTargetReqs] = await Promise.all([
    prisma.documentRequirement.findMany({
      where: { categoryId: sourceCategoryId, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.documentRequirement.findMany({
      where: { categoryId: targetCategoryId },
      select: { name: true, sortOrder: true },
    }),
  ]);

  const existingNames = new Set(existingTargetReqs.map((r) => r.name.trim().toLowerCase()));
  let nextSort = existingTargetReqs.reduce((m, r) => Math.max(m, r.sortOrder || 0), 0);

  const toCreate = sourceReqs.filter((r) => !existingNames.has(r.name.trim().toLowerCase()));
  const created = [];

  for (const r of toCreate) {
    nextSort += 1;
    const item = await prisma.documentRequirement.create({
      data: {
        categoryId: targetCategoryId,
        name: r.name,
        helpText: r.helpText,
        kind: r.kind,
        isRequired: r.isRequired,
        allowedTypes: Array.isArray(r.allowedTypes) ? r.allowedTypes : ['pdf', 'jpg', 'jpeg', 'png'],
        maxSizeMb: r.maxSizeMb || 5,
        formFields: r.formFields ?? [],
        sortOrder: nextSort,
        isActive: true,
      },
    });
    created.push(item);
  }

  res.status(201).json({
    success: true,
    copiedCount: created.length,
    skippedCount: sourceReqs.length - created.length,
    data: created,
  });
});

// ============================================================
// 2. DOCUMENT REQUIREMENTS (/api/v1/document-requirements)
// ============================================================

export const listDocumentRequirements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { categoryId, includeInactive } = req.query as any;

  const where: any = {
    category: { organizationId },
  };
  if (categoryId) where.categoryId = String(categoryId);
  if (includeInactive !== 'true') where.isActive = true;

  const requirements = await prisma.documentRequirement.findMany({
    where,
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  res.json({ success: true, count: requirements.length, data: requirements });
});

export const getProgramDocumentRequirements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { programId } = req.params;

  const program = await prisma.program.findFirst({
    where: { id: programId, organizationId },
    select: {
      id: true,
      name: true,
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
          academicQuestions: {
            where: { isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          },
        },
      },
    },
  });

  if (!program) {
    res.status(404).json({ success: false, message: 'Program not found' });
    return;
  }

  if (!program.category) {
    res.json({
      success: true,
      data: {
        programId: program.id,
        category: null,
        enforceBlock: false,
        requirements: [],
        academicQuestions: [],
      },
    });
    return;
  }

  res.json({
    success: true,
    data: {
      programId: program.id,
      category: {
        id: program.category.id,
        name: program.category.name,
        code: program.category.code,
        enforceBlock: program.category.enforceBlock,
      },
      enforceBlock: program.category.enforceBlock,
      requirements: program.category.requirements,
      academicQuestions: program.category.academicQuestions || [],
    },
  });
});

export const createDocumentRequirement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const {
    categoryId,
    name,
    helpText,
    kind = 'upload',
    isRequired = true,
    allowedTypes,
    maxSizeMb,
    formFields,
    sortOrder,
    isActive = true,
  } = req.body || {};

  if (!categoryId || !name || !String(name).trim()) {
    res.status(400).json({ success: false, message: 'categoryId and requirement name are required' });
    return;
  }
  if (!VALID_KINDS.has(kind)) {
    res.status(400).json({ success: false, message: 'kind must be "upload" or "form"' });
    return;
  }

  const category = await prisma.programCategory.findFirst({
    where: { id: categoryId, organizationId },
  });
  if (!category) {
    res.status(404).json({ success: false, message: 'Category not found' });
    return;
  }

  const maxSort = await prisma.documentRequirement.aggregate({
    where: { categoryId },
    _max: { sortOrder: true },
  });

  const cleanTypes = Array.isArray(allowedTypes)
    ? allowedTypes.map((t: any) => String(t).replace(/^\./, '').trim().toLowerCase()).filter(Boolean)
    : ['pdf', 'jpg', 'jpeg', 'png'];

  const cleanFields = Array.isArray(formFields)
    ? formFields
        .filter((f: any) => f && typeof f.label === 'string' && f.label.trim())
        .map((f: any) => ({
          label: f.label.trim(),
          type: ['text', 'number', 'date', 'textarea', 'select'].includes(f.type) ? f.type : 'text',
          required: Boolean(f.required),
        }))
    : [];

  const created = await prisma.documentRequirement.create({
    data: {
      categoryId,
      name: String(name).trim(),
      helpText: helpText ? String(helpText).trim() : null,
      kind,
      isRequired: Boolean(isRequired),
      allowedTypes: cleanTypes.length > 0 ? cleanTypes : ['pdf', 'jpg', 'jpeg', 'png'],
      maxSizeMb: maxSizeMb && Number(maxSizeMb) > 0 ? Math.min(25, Math.round(Number(maxSizeMb))) : 5,
      formFields: cleanFields,
      sortOrder: typeof sortOrder === 'number' ? sortOrder : (maxSort._max.sortOrder ?? 0) + 1,
      isActive: Boolean(isActive),
    },
  });

  res.status(201).json({ success: true, data: created });
});

export const updateDocumentRequirement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id } = req.params;

  const existing = await prisma.documentRequirement.findFirst({
    where: { id, category: { organizationId } },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Document requirement not found' });
    return;
  }

  const { name, helpText, kind, isRequired, allowedTypes, maxSizeMb, formFields, sortOrder, isActive } =
    req.body || {};
  const data: any = {};

  if (name !== undefined) {
    const cleanName = String(name).trim();
    if (!cleanName) {
      res.status(400).json({ success: false, message: 'Name cannot be empty' });
      return;
    }
    data.name = cleanName;
  }
  if (helpText !== undefined) data.helpText = helpText ? String(helpText).trim() : null;
  if (kind !== undefined) {
    if (!VALID_KINDS.has(kind)) {
      res.status(400).json({ success: false, message: 'kind must be "upload" or "form"' });
      return;
    }
    data.kind = kind;
  }
  if (isRequired !== undefined) data.isRequired = Boolean(isRequired);
  if (allowedTypes !== undefined && Array.isArray(allowedTypes)) {
    const cleanTypes = allowedTypes
      .map((t: any) => String(t).replace(/^\./, '').trim().toLowerCase())
      .filter(Boolean);
    if (cleanTypes.length > 0) data.allowedTypes = cleanTypes;
  }
  if (maxSizeMb !== undefined && Number(maxSizeMb) > 0) {
    data.maxSizeMb = Math.min(25, Math.round(Number(maxSizeMb)));
  }
  if (formFields !== undefined && Array.isArray(formFields)) {
    data.formFields = formFields
      .filter((f: any) => f && typeof f.label === 'string' && f.label.trim())
      .map((f: any) => ({
        label: f.label.trim(),
        type: ['text', 'number', 'date', 'textarea', 'select'].includes(f.type) ? f.type : 'text',
        required: Boolean(f.required),
      }));
  }
  if (sortOrder !== undefined && !isNaN(Number(sortOrder))) data.sortOrder = Number(sortOrder);
  if (isActive !== undefined) data.isActive = Boolean(isActive);

  const updated = await prisma.documentRequirement.update({ where: { id }, data });
  res.json({ success: true, data: updated });
});

export const reorderDocumentRequirements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { categoryId, orderedIds } = req.body || {};

  if (!categoryId || !Array.isArray(orderedIds) || orderedIds.length === 0) {
    res.status(400).json({ success: false, message: 'categoryId and orderedIds array are required' });
    return;
  }

  const category = await prisma.programCategory.findFirst({
    where: { id: categoryId, organizationId },
  });
  if (!category) {
    res.status(404).json({ success: false, message: 'Category not found' });
    return;
  }

  await prisma.$transaction(
    orderedIds.map((reqId: string, idx: number) =>
      prisma.documentRequirement.updateMany({
        where: { id: String(reqId), categoryId },
        data: { sortOrder: idx + 1 },
      })
    )
  );

  const updated = await prisma.documentRequirement.findMany({
    where: { categoryId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  res.json({ success: true, data: updated });
});

export const deleteDocumentRequirement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id } = req.params;

  const existing = await prisma.documentRequirement.findFirst({
    where: { id, category: { organizationId } },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Document requirement not found' });
    return;
  }

  const refs = await prisma.enrollmentDocument.count({ where: { requirementId: id } });
  if (refs > 0) {
    await prisma.documentRequirement.update({
      where: { id },
      data: { isActive: false },
    });
    res.json({
      success: true,
      archived: true,
      message: 'Requirement has existing student submissions and was deactivated instead of deleted.',
    });
    return;
  }

  await prisma.documentRequirement.delete({ where: { id } });
  res.json({ success: true, archived: false, message: 'Document requirement deleted' });
});

// ============================================================
// 3. ENROLLMENT DOCUMENTS (/api/v1/enrollments/:id/documents)
// ============================================================

export const getEnrollmentDocuments = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id: enrollmentId } = req.params;

  const enrollment = await prisma.enrollment.findFirst({
    where: { id: enrollmentId, organizationId },
    select: {
      id: true,
      studyCenterId: true,
      programId: true,
      studentName: true,
      documents: true,
      program: {
        select: {
          id: true,
          name: true,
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
      },
      enrollmentDocuments: true,
    },
  });

  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  if (req.user.role === 'center_admin' && req.user.studyCenterId && enrollment.studyCenterId !== req.user.studyCenterId) {
    res.status(403).json({ success: false, message: 'Access denied' });
    return;
  }

  const category = enrollment.program?.category || null;
  const requirements = category?.requirements || [];
  const docByReqId = new Map((enrollment.enrollmentDocuments || []).map((d) => [d.requirementId, d]));
  const unmatchedReqs = requirements.filter((r) => !docByReqId.has(r.id)).map((r) => ({ id: r.id, name: r.name }));
  const legacyByReqId = matchDocumentsToRequirements(
    Array.isArray(enrollment.documents) ? (enrollment.documents as any[]) : [],
    unmatchedReqs
  );

  const items = requirements.map((r) => {
    const doc = docByReqId.get(r.id) || null;
    const legacyDoc = !doc ? legacyByReqId.get(r.id) || null : null;
    const resolvedStatus = resolveRequirementDocStatus(doc, legacyDoc);
    return {
      requirementId: r.id,
      name: r.name,
      helpText: r.helpText,
      kind: r.kind,
      isRequired: r.isRequired,
      allowedTypes: r.allowedTypes,
      maxSizeMb: r.maxSizeMb,
      formFields: r.formFields,
      sortOrder: r.sortOrder,
      documentId: doc?.id || null,
      status: resolvedStatus,
      fileUrl: doc?.fileUrl || legacyDoc?.url || null,
      fileName: doc?.fileName || legacyDoc?.name || null,
      mimeType: doc?.mimeType || null,
      sizeBytes: doc?.sizeBytes ?? null,
      formData: doc?.formData ?? null,
      note: doc?.note || legacyDoc?.remarks || null,
      uploadedBy: doc?.uploadedBy || null,
      uploadedAt: doc?.uploadedAt || null,
      verifiedBy: doc?.verifiedBy || null,
      verifiedAt: doc?.verifiedAt || null,
    };
  });

  const gate = evaluateDocumentGate({
    category: category
      ? { id: category.id, name: category.name, code: category.code, enforceBlock: category.enforceBlock }
      : null,
    requirements,
    submissions: items.map((i) => ({ requirementId: i.requirementId, status: i.status })),
  });

  res.json({
    success: true,
    data: {
      enrollmentId: enrollment.id,
      programId: enrollment.programId,
      category: category
        ? { id: category.id, name: category.name, code: category.code, enforceBlock: category.enforceBlock }
        : null,
      enforceBlock: gate.enforceBlock,
      summary: {
        totalRequired: gate.totalRequired,
        satisfiedRequired: gate.satisfiedRequired,
        missingRequired: gate.missingRequired.length,
        missingNames: gate.missingNames,
        blocked: gate.blocked,
      },
      items,
    },
  });
});

export const submitEnrollmentDocument = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id: enrollmentId, requirementId } = req.params;

  const enrollment = await prisma.enrollment.findFirst({
    where: { id: enrollmentId, organizationId },
    select: { id: true, studyCenterId: true, program: { select: { categoryId: true } } },
  });
  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  if (req.user.role === 'center_admin' && req.user.studyCenterId && enrollment.studyCenterId !== req.user.studyCenterId) {
    res.status(403).json({ success: false, message: 'Access denied' });
    return;
  }

  const requirement = await prisma.documentRequirement.findFirst({
    where: {
      id: requirementId,
      isActive: true,
      category: { organizationId },
    },
  });
  if (!requirement) {
    res.status(404).json({ success: false, message: 'Document requirement not found' });
    return;
  }

  const now = new Date();
  let fileUrl: string | null = null;
  let fileName: string | null = null;
  let mimeType: string | null = null;
  let sizeBytes: number | null = null;
  let formData: any = undefined;

  if (requirement.kind === 'form') {
    const rawFormData =
      typeof req.body?.formData === 'string'
        ? JSON.parse(req.body.formData)
        : req.body?.formData;
    if (!rawFormData || typeof rawFormData !== 'object') {
      res.status(400).json({ success: false, message: 'formData object is required for form requirements' });
      return;
    }
    const fields = Array.isArray(requirement.formFields) ? requirement.formFields : [];
    const missingFields = fields
      .filter((f: any) => f.required && (rawFormData[f.label] === undefined || String(rawFormData[f.label]).trim() === ''))
      .map((f: any) => f.label);
    if (missingFields.length > 0) {
      res.status(400).json({
        success: false,
        message: `Missing required fields: ${missingFields.join(', ')}`,
      });
      return;
    }
    formData = rawFormData;
  } else {
    // Upload kind: accept either multipart req.file OR already-uploaded fileUrl in JSON body
    if (req.file) {
      const ext = path.extname(req.file.originalname || '').replace(/^\./, '').toLowerCase();
      const allowed = Array.isArray(requirement.allowedTypes)
        ? requirement.allowedTypes.map((t) => t.toLowerCase())
        : [];
      if (allowed.length > 0 && ext && !allowed.includes(ext)) {
        res.status(400).json({
          success: false,
          message: `File type ".${ext}" is not allowed. Accepted types: ${allowed.join(', ')}`,
        });
        return;
      }
      const maxBytes = (requirement.maxSizeMb || 5) * 1024 * 1024;
      if (req.file.size > maxBytes) {
        res.status(400).json({
          success: false,
          message: `File exceeds the maximum allowed size of ${requirement.maxSizeMb || 5} MB`,
        });
        return;
      }
      fileUrl = `/uploads/${req.file.filename}`;
      fileName = req.file.originalname;
      mimeType = req.file.mimetype;
      sizeBytes = req.file.size;
    } else if (req.body?.fileUrl) {
      fileUrl = String(req.body.fileUrl);
      fileName = req.body.fileName ? String(req.body.fileName) : null;
      mimeType = req.body.mimeType ? String(req.body.mimeType) : null;
      sizeBytes = req.body.sizeBytes !== undefined ? Number(req.body.sizeBytes) : null;
    } else {
      res.status(400).json({ success: false, message: 'A file upload is required' });
      return;
    }
  }

  const saved = await prisma.enrollmentDocument.upsert({
    where: {
      enrollmentId_requirementId: { enrollmentId, requirementId },
    },
    create: {
      enrollmentId,
      requirementId,
      status: 'uploaded',
      fileUrl,
      fileName,
      mimeType,
      sizeBytes,
      formData,
      note: null,
      uploadedBy: req.user.id,
      uploadedAt: now,
    },
    update: {
      status: 'uploaded',
      fileUrl,
      fileName,
      mimeType,
      sizeBytes,
      formData,
      note: null,
      uploadedBy: req.user.id,
      uploadedAt: now,
      verifiedBy: null,
      verifiedAt: null,
    },
  });

  res.status(200).json({ success: true, data: saved });
});

export const updateEnrollmentDocumentStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id: enrollmentId, requirementId } = req.params;
  const { status, note } = req.body || {};

  if (!VALID_STATUS_UPDATES.has(status)) {
    res.status(400).json({ success: false, message: 'status must be verified, rejected, or exempt' });
    return;
  }

  const cleanNote = typeof note === 'string' ? note.trim() : '';
  if ((status === 'rejected' || status === 'exempt') && !cleanNote) {
    res.status(400).json({
      success: false,
      message: `A note is required when marking a document as ${status}`,
    });
    return;
  }

  const [enrollment, requirement] = await Promise.all([
    prisma.enrollment.findFirst({ where: { id: enrollmentId, organizationId }, select: { id: true, status: true } }),
    prisma.documentRequirement.findFirst({ where: { id: requirementId, category: { organizationId } }, select: { id: true } }),
  ]);

  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }
  if (!requirement) {
    res.status(404).json({ success: false, message: 'Document requirement not found' });
    return;
  }

  const now = new Date();
  const updated = await prisma.enrollmentDocument.upsert({
    where: {
      enrollmentId_requirementId: { enrollmentId, requirementId },
    },
    create: {
      enrollmentId,
      requirementId,
      status,
      note: cleanNote || null,
      verifiedBy: req.user.id,
      verifiedAt: now,
    },
    update: {
      status,
      note: cleanNote || null,
      verifiedBy: req.user.id,
      verifiedAt: now,
    },
  });

  let enrollmentStatus: string | undefined = enrollment.status;
  let stageAdvanced = false;

  if (status === 'verified') {
    const fullEnrollment = await prisma.enrollment.findFirst({
      where: { id: enrollmentId, organizationId },
      include: {
        program: {
          include: {
            university: true,
            category: {
              include: {
                requirements: {
                  where: { isActive: true },
                  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                },
              },
            },
          },
        },
        enrollmentDocuments: {
          select: { requirementId: true, status: true, fileUrl: true, formData: true },
        },
      },
    });

    if (fullEnrollment) {
      enrollmentStatus = fullEnrollment.status;
      const category = fullEnrollment.program?.category || null;
      const requiredReqs = (category?.requirements || []).filter(
        (r: any) => r.isActive !== false && Boolean(r.isRequired)
      );

      if (category && requiredReqs.length > 0 && fullEnrollment.status === 'pending_doc_review') {
        const docByReq = new Map(
          (fullEnrollment.enrollmentDocuments || []).map((d: any) => [d.requirementId, d])
        );
        const legacyDocs = Array.isArray(fullEnrollment.documents) ? (fullEnrollment.documents as any[]) : [];
        const unmatchedReqs = requiredReqs
          .filter((r: any) => !docByReq.has(r.id))
          .map((r: any) => ({ id: r.id, name: r.name }));
        const legacyByReq = matchDocumentsToRequirements(legacyDocs, unmatchedReqs);
        const outstanding = requiredReqs.filter((r: any) => {
          const checklistDoc = docByReq.get(r.id) || null;
          const legacyDoc = !checklistDoc ? legacyByReq.get(r.id) || null : null;
          const docStatus = resolveRequirementDocStatus(checklistDoc, legacyDoc);
          return docStatus !== 'verified' && docStatus !== 'exempt';
        });

        if (outstanding.length === 0) {
          const advanceResult = await advanceAfterDocumentReview(
            enrollmentId,
            req.user.id,
            organizationId
          );
          if (advanceResult.ok) {
            enrollmentStatus = advanceResult.nextStatus;
            stageAdvanced = true;
          }
        }
      }
    }
  }

  res.json({ success: true, data: updated, enrollmentStatus, stageAdvanced });
});

// ============================================================
// 4. DOCUMENTS PENDING REPORT (/api/v1/reports/documents-pending)
// ============================================================

export const getDocumentsPendingReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { centerId, sessionId } = req.query as any;

  const where: any = {
    organizationId,
    status: { notIn: ['rejected', 'department_rejected', 'ops_rejected', 'university_rejected', 'cancelled', 'dropout', 'refunded'] },
    program: {
      categoryId: { not: null },
    },
  };

  if (req.user.role === 'center_admin' && req.user.studyCenterId) {
    where.studyCenterId = req.user.studyCenterId;
  } else if (centerId && centerId !== 'all') {
    where.studyCenterId = String(centerId);
  }
  if (sessionId && sessionId !== 'all') {
    where.sessionId = String(sessionId);
  }

  const enrollments = await prisma.enrollment.findMany({
    where,
    select: {
      id: true,
      studentName: true,
      studentEmail: true,
      studentPhone: true,
      enrollmentNumber: true,
      status: true,
      documents: true,
      createdAt: true,
      studyCenter: { select: { id: true, name: true, code: true } },
      session: { select: { id: true, name: true } },
      program: {
        select: {
          id: true,
          name: true,
          code: true,
          category: {
            select: {
              id: true,
              name: true,
              code: true,
              enforceBlock: true,
              requirements: {
                where: { isActive: true, isRequired: true },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                select: { id: true, name: true, kind: true },
              },
            },
          },
        },
      },
      enrollmentDocuments: {
        select: { requirementId: true, status: true, note: true, fileUrl: true, formData: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  });

  const rows: any[] = [];
  for (const e of enrollments) {
    const requiredReqs = e.program?.category?.requirements || [];
    if (requiredReqs.length === 0) continue;

    const docByReq = new Map((e.enrollmentDocuments || []).map((d) => [d.requirementId, d]));
    const unmatchedReqs = requiredReqs
      .filter((r) => !docByReq.has(r.id))
      .map((r) => ({ id: r.id, name: r.name }));
    const legacyByReq = matchDocumentsToRequirements(
      Array.isArray(e.documents) ? (e.documents as any[]) : [],
      unmatchedReqs
    );
    const missing: Array<{ requirementId: string; name: string; status: string; note: string | null }> = [];

    for (const r of requiredReqs) {
      const doc = docByReq.get(r.id);
      const legacyDoc = !doc ? legacyByReq.get(r.id) || null : null;
      const status = resolveRequirementDocStatus(doc, legacyDoc);
      if (!SATISFYING_DOC_STATUSES.has(status)) {
        missing.push({
          requirementId: r.id,
          name: r.name,
          status,
          note: doc?.note || legacyDoc?.remarks || null,
        });
      }
    }

    if (missing.length > 0) {
      rows.push({
        enrollmentId: e.id,
        enrollmentNumber: e.enrollmentNumber || null,
        studentName: e.studentName,
        studentEmail: e.studentEmail,
        studentPhone: e.studentPhone,
        enrollmentStatus: e.status,
        studyCenter: e.studyCenter,
        session: e.session,
        program: { id: e.program.id, name: e.program.name, code: e.program.code },
        category: { id: e.program.category.id, name: e.program.category.name, enforceBlock: e.program.category.enforceBlock },
        totalRequired: requiredReqs.length,
        missingCount: missing.length,
        rejectedCount: missing.filter((m) => m.status === 'rejected').length,
        missingDocuments: missing,
        createdAt: e.createdAt,
      });
    }
  }

  res.json({ success: true, count: rows.length, data: rows });
});

// ============================================================
// 5. ACADEMIC QUESTIONS (/api/v1/document-requirements/academic-questions)
// ============================================================

export const listAcademicQuestions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { categoryId, includeInactive } = req.query as any;

  const where: any = {
    category: { organizationId },
  };
  if (categoryId) where.categoryId = String(categoryId);
  if (includeInactive !== 'true') where.isActive = true;

  const questions = await prisma.academicQuestion.findMany({
    where,
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  res.json({ success: true, count: questions.length, data: questions });
});

export const createAcademicQuestion = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { categoryId, level, label, answerType, options, isRequired, sortOrder } = req.body || {};

  if (!categoryId) {
    res.status(400).json({ success: false, message: 'categoryId is required' });
    return;
  }
  const cleanLabel = typeof label === 'string' ? label.trim() : '';
  if (!cleanLabel) {
    res.status(400).json({ success: false, message: 'Question label cannot be empty' });
    return;
  }
  if (!ACADEMIC_LEVELS.has(String(level))) {
    res.status(400).json({ success: false, message: 'level must be one of tenth, twelfth, or degree' });
    return;
  }
  const resolvedType = answerType ? String(answerType) : 'text';
  if (!ACADEMIC_ANSWER_TYPES.has(resolvedType)) {
    res.status(400).json({
      success: false,
      message: 'answerType must be one of text, number, year, date, dropdown, or yesno',
    });
    return;
  }

  let cleanOptions: string[] = [];
  if (resolvedType === 'dropdown') {
    const rawOpts = Array.isArray(options)
      ? options
      : typeof options === 'string'
        ? options.split(',').map((s) => s.trim())
        : [];
    cleanOptions = rawOpts.map((o: any) => String(o ?? '').trim()).filter(Boolean);
    if (cleanOptions.length === 0) {
      res.status(400).json({
        success: false,
        message: 'A dropdown question must have at least one option',
      });
      return;
    }
  }

  const category = await prisma.programCategory.findFirst({
    where: { id: String(categoryId), organizationId },
  });
  if (!category) {
    res.status(404).json({ success: false, message: 'Category not found' });
    return;
  }

  const maxSort = await prisma.academicQuestion.aggregate({
    where: { categoryId: category.id, isActive: true },
    _max: { sortOrder: true },
  });

  const created = await prisma.academicQuestion.create({
    data: {
      categoryId: category.id,
      level: String(level),
      label: cleanLabel,
      answerType: resolvedType,
      options: cleanOptions,
      isRequired: isRequired !== undefined ? Boolean(isRequired) : true,
      sortOrder: typeof sortOrder === 'number' ? sortOrder : (maxSort._max.sortOrder ?? -1) + 1,
      isActive: true,
    },
  });

  res.status(201).json({ success: true, data: created });
});

export const updateAcademicQuestion = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { id } = req.params;

  const existing = await prisma.academicQuestion.findFirst({
    where: { id, category: { organizationId } },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Academic question not found' });
    return;
  }

  const { level, label, answerType, options, isRequired, sortOrder, isActive } = req.body || {};
  const data: any = {};

  if (label !== undefined) {
    const cleanLabel = String(label).trim();
    if (!cleanLabel) {
      res.status(400).json({ success: false, message: 'Question label cannot be empty' });
      return;
    }
    data.label = cleanLabel;
  }

  if (level !== undefined) {
    if (!ACADEMIC_LEVELS.has(String(level))) {
      res.status(400).json({ success: false, message: 'level must be one of tenth, twelfth, or degree' });
      return;
    }
    data.level = String(level);
  }

  const nextType = answerType !== undefined ? String(answerType) : existing.answerType;
  if (answerType !== undefined) {
    if (!ACADEMIC_ANSWER_TYPES.has(nextType)) {
      res.status(400).json({
        success: false,
        message: 'answerType must be one of text, number, year, date, dropdown, or yesno',
      });
      return;
    }
    data.answerType = nextType;
  }

  if (nextType === 'dropdown') {
    const rawOpts =
      options !== undefined
        ? Array.isArray(options)
          ? options
          : typeof options === 'string'
            ? options.split(',').map((s) => s.trim())
            : []
        : Array.isArray(existing.options)
          ? existing.options
          : [];
    const cleanOptions = rawOpts.map((o: any) => String(o ?? '').trim()).filter(Boolean);
    if (cleanOptions.length === 0) {
      res.status(400).json({
        success: false,
        message: 'A dropdown question must have at least one option',
      });
      return;
    }
    if (options !== undefined || answerType !== undefined) {
      data.options = cleanOptions;
    }
  } else if (options !== undefined || answerType !== undefined) {
    data.options = [];
  }

  if (isRequired !== undefined) data.isRequired = Boolean(isRequired);
  if (typeof sortOrder === 'number') data.sortOrder = sortOrder;
  if (isActive !== undefined) data.isActive = Boolean(isActive);

  const updated = await prisma.academicQuestion.update({
    where: { id },
    data,
  });

  res.json({ success: true, data: updated });
});

export const reorderAcademicQuestions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { categoryId, orderedIds } = req.body || {};

  if (!categoryId || !Array.isArray(orderedIds) || orderedIds.length === 0) {
    res.status(400).json({ success: false, message: 'categoryId and orderedIds array are required' });
    return;
  }

  const category = await prisma.programCategory.findFirst({
    where: { id: String(categoryId), organizationId },
  });
  if (!category) {
    res.status(404).json({ success: false, message: 'Category not found' });
    return;
  }

  const existing = await prisma.academicQuestion.findMany({
    where: { categoryId: category.id },
    select: { id: true },
  });
  const validIds = new Set(existing.map((q) => q.id));

  const updates = orderedIds
    .filter((id: any) => typeof id === 'string' && validIds.has(id))
    .map((id: string, index: number) =>
      prisma.academicQuestion.update({
        where: { id },
        data: { sortOrder: index },
      })
    );

  if (updates.length > 0) {
    await prisma.$transaction(updates);
  }

  const updatedList = await prisma.academicQuestion.findMany({
    where: { categoryId: category.id, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  res.json({ success: true, data: updatedList });
});

export const copyAcademicQuestionsFromCategory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { fromCategoryId, toCategoryId } = req.body || {};

  if (!fromCategoryId || !toCategoryId) {
    res.status(400).json({ success: false, message: 'fromCategoryId and toCategoryId are required' });
    return;
  }
  if (fromCategoryId === toCategoryId) {
    res.status(400).json({ success: false, message: 'Source and target categories must be different' });
    return;
  }

  const [source, target] = await Promise.all([
    prisma.programCategory.findFirst({
      where: { id: String(fromCategoryId), organizationId },
      include: {
        academicQuestions: {
          where: { isActive: true },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
      },
    }),
    prisma.programCategory.findFirst({
      where: { id: String(toCategoryId), organizationId },
      include: {
        academicQuestions: {
          where: { isActive: true },
          select: { sortOrder: true },
        },
      },
    }),
  ]);

  if (!source) {
    res.status(404).json({ success: false, message: 'Source category not found' });
    return;
  }
  if (!target) {
    res.status(404).json({ success: false, message: 'Target category not found' });
    return;
  }

  const sourceQuestions = source.academicQuestions || [];
  let nextSort = (target.academicQuestions || []).reduce(
    (max, q) => (q.sortOrder > max ? q.sortOrder : max),
    -1
  ) + 1;

  const created = [];
  for (const q of sourceQuestions) {
    const row = await prisma.academicQuestion.create({
      data: {
        categoryId: target.id,
        level: q.level,
        label: q.label,
        answerType: q.answerType,
        options: Array.isArray(q.options) ? q.options : [],
        isRequired: q.isRequired,
        sortOrder: nextSort++,
        isActive: true,
      },
    });
    created.push(row);
  }

  res.status(201).json({
    success: true,
    copiedCount: created.length,
    data: created,
  });
});
