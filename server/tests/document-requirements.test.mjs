import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer } from 'node:http';
import ts from 'typescript';

import prisma from '../dist/lib/prisma.js';
import enrollmentRoutes from '../dist/routes/enrollmentRoutes.js';
import { errorHandler } from '../dist/middleware/errorHandler.js';
import { generateToken } from '../dist/utils/jwt.js';
import { evaluateDocumentGate } from '../dist/utils/documentRequirementsGate.js';
import {
  deleteDocumentCategory,
  getEnrollmentDocuments,
  updateEnrollmentDocumentStatus,
} from '../dist/controllers/documentRequirementsController.js';
import {
  advanceEnrollmentDocumentReview,
  getPendingReviews,
} from '../dist/controllers/enrollmentReviewController.js';
import {
  validateChecklistFile,
  applyChecklistUploadSuccess,
  applyChecklistUploadFailure,
  computeChecklistSummary,
  buildChecklistSubmissionsPayload,
  documentNamesMatch as clientDocumentNamesMatch,
  getUncoveredCenterRequiredDocs,
  computeUnifiedDocumentSummary,
} from '../../client/src/lib/documentChecklist.ts';
import {
  buildUnifiedEnrollmentDocuments,
  documentNamesMatch as serverDocumentNamesMatch,
  documentMatchesRequirement,
  matchDocumentsToRequirements,
  normalizeDocumentCanonicalKey,
  resolveRequirementDocStatus,
} from '../dist/utils/academicQuestionsHelper.js';
import { createEnrollment, getAllEnrollments } from '../dist/controllers/enrollmentController.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.resolve(
  __dirname,
  '../prisma/migrations/20261216120000_add_document_requirements/migration.sql'
);

function invokeHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
    };
    try {
      handler(req, res, (err) => {
        if (err) reject(err);
        else resolve(res);
      });
    } catch (err) {
      reject(err);
    }
  });
}

function patchPrisma(patches) {
  const restores = [];
  for (const [model, methods] of Object.entries(patches)) {
    for (const [method, fn] of Object.entries(methods)) {
      const orig = prisma[model][method];
      prisma[model][method] = fn;
      restores.push(() => {
        prisma[model][method] = orig;
      });
    }
  }
  return () => {
    for (const restore of restores.reverse()) restore();
  };
}

test('Migration 20261216120000_add_document_requirements is strictly additive', () => {
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "program_categories"/);
  assert.match(sql, /ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "category_id" TEXT/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "document_requirements"/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "enrollment_documents"/);
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT)/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sql, /\bRENAME\s+(TO|COLUMN)\b/i);
  assert.doesNotMatch(sql, /\bALTER\s+COLUMN\b/i);
});

test('evaluateDocumentGate enforces only when enforceBlock is true, handles uploaded/exempt/rejected/optional, and skips uncategorized programs', () => {
  const reqRequired = { id: 'req-1', name: '10th Marksheet', isRequired: true, isActive: true };
  const reqOptional = { id: 'req-2', name: 'Migration Certificate', isRequired: false, isActive: true };
  const catEnforced = { id: 'cat-ug', name: 'UG', code: 'UG', enforceBlock: true };
  const catSoft = { id: 'cat-ug', name: 'UG', code: 'UG', enforceBlock: false };

  // 1. Missing required doc blocks when enforceBlock = true
  const blockedRes = evaluateDocumentGate({
    category: catEnforced,
    requirements: [reqRequired, reqOptional],
    submissions: [],
  });
  assert.equal(blockedRes.blocked, true);
  assert.deepEqual(blockedRes.missingNames, ['10th Marksheet']);
  assert.match(blockedRes.message || '', /10th Marksheet/);

  // 2. Same missing doc does NOT block when enforceBlock = false
  const softRes = evaluateDocumentGate({
    category: catSoft,
    requirements: [reqRequired, reqOptional],
    submissions: [],
  });
  assert.equal(softRes.blocked, false);
  assert.equal(softRes.enforceBlock, false);
  assert.deepEqual(softRes.missingNames, ['10th Marksheet']);

  // 3. Uploaded required doc passes even with optional doc missing
  const uploadedRes = evaluateDocumentGate({
    category: catEnforced,
    requirements: [reqRequired, reqOptional],
    submissions: [{ requirementId: 'req-1', status: 'uploaded', fileUrl: '/uploads/10th.pdf' }],
  });
  assert.equal(uploadedRes.blocked, false);
  assert.equal(uploadedRes.missingRequired.length, 0);

  // 4. Exempt required doc passes
  const exemptRes = evaluateDocumentGate({
    category: catEnforced,
    requirements: [reqRequired, reqOptional],
    submissions: [{ requirementId: 'req-1', status: 'exempt', note: 'Approved by dean' }],
  });
  assert.equal(exemptRes.blocked, false);

  // 5. Rejected required doc counts as missing and blocks when enforceBlock = true
  const rejectedRes = evaluateDocumentGate({
    category: catEnforced,
    requirements: [reqRequired, reqOptional],
    submissions: [{ requirementId: 'req-1', status: 'rejected', note: 'Blurry scan' }],
  });
  assert.equal(rejectedRes.blocked, true);
  assert.deepEqual(rejectedRes.missingNames, ['10th Marksheet']);

  // 6. Optional doc never blocks even if rejected
  const optionalOnlyRes = evaluateDocumentGate({
    category: catEnforced,
    requirements: [reqOptional],
    submissions: [{ requirementId: 'req-2', status: 'rejected', note: 'Optional' }],
  });
  assert.equal(optionalOnlyRes.blocked, false);
  assert.equal(optionalOnlyRes.totalRequired, 0);

  // 7. Program with no category behaves as today with no checklist
  const noCatRes = evaluateDocumentGate({
    category: null,
    requirements: [],
    submissions: [],
  });
  assert.equal(noCatRes.hasCategory, false);
  assert.equal(noCatRes.blocked, false);
  assert.equal(noCatRes.totalRequired, 0);
});

test('getEnrollmentDocuments resolves category requirements, exempt requires note, and category delete refuses when in use without replacement', async () => {
  let upsertArgs = null;
  const restore = patchPrisma({
    enrollment: {
      findFirst: async () => ({
        id: 'enr-1',
        studyCenterId: 'sc-1',
        programId: 'prog-1',
        studentName: 'Test Student',
        program: {
          id: 'prog-1',
          name: 'BCA',
          category: {
            id: 'cat-ug',
            name: 'UG',
            code: 'UG',
            enforceBlock: true,
            requirements: [
              { id: 'r-1', name: '10th Marksheet', kind: 'upload', isRequired: true, allowedTypes: ['pdf'], maxSizeMb: 5, formFields: [], sortOrder: 1 },
              { id: 'r-2', name: '12th Marksheet', kind: 'upload', isRequired: true, allowedTypes: ['pdf'], maxSizeMb: 5, formFields: [], sortOrder: 2 },
            ],
          },
        },
        enrollmentDocuments: [
          { id: 'ed-1', requirementId: 'r-1', status: 'uploaded', fileUrl: '/uploads/10th.pdf', fileName: '10th.pdf' },
        ],
      }),
    },
    documentRequirement: {
      findFirst: async () => ({ id: 'r-2' }),
    },
    enrollmentDocument: {
      upsert: async (args) => {
        upsertArgs = args;
        return { id: 'ed-2', ...args.create };
      },
    },
    programCategory: {
      findFirst: async () => ({ id: 'cat-ug', name: 'UG' }),
    },
    program: {
      count: async () => 3,
    },
  });

  try {
    const listRes = await invokeHandler(getEnrollmentDocuments, {
      user: { id: 'u-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'enr-1' },
    });
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.items.length, 2);
    assert.equal(listRes.body.data.items[0].status, 'uploaded');
    assert.equal(listRes.body.data.items[1].status, 'pending');
    assert.equal(listRes.body.data.summary.missingRequired, 1);

    // Exempt without note -> 400
    const exemptNoNote = await invokeHandler(updateEnrollmentDocumentStatus, {
      user: { id: 'fin-1', role: 'finance_admin', organizationId: 'org-1' },
      params: { id: 'enr-1', requirementId: 'r-2' },
      body: { status: 'exempt', note: '   ' },
    });
    assert.equal(exemptNoNote.statusCode, 400);

    // Exempt with note -> 200 and records verifiedBy + verifiedAt
    const exemptOk = await invokeHandler(updateEnrollmentDocumentStatus, {
      user: { id: 'fin-1', role: 'finance_admin', organizationId: 'org-1' },
      params: { id: 'enr-1', requirementId: 'r-2' },
      body: { status: 'exempt', note: 'Provisional admission approved' },
    });
    assert.equal(exemptOk.statusCode, 200);
    assert.equal(upsertArgs.create.verifiedBy, 'fin-1');
    assert.ok(upsertArgs.create.verifiedAt instanceof Date);

    // Delete category while 3 programs use it without replacement -> 400
    const delRefused = await invokeHandler(deleteDocumentCategory, {
      user: { id: 'admin-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'cat-ug' },
      body: {},
      query: {},
    });
    assert.equal(delRefused.statusCode, 400);
    assert.equal(delRefused.body.programCount, 3);
  } finally {
    restore();
  }
});

test('Static JSX import guard: every capitalised JSX tag in Document Requirements client files resolves to an import or local declaration', () => {
  const clientFiles = [
    '../../client/src/components/panels/EnrollStudentPanel.tsx',
    '../../client/src/components/panels/DocumentRequirementsPanel.tsx',
    '../../client/src/components/panels/DocumentsPendingPanel.tsx',
    '../../client/src/components/panels/CentersAdmissionsPanel.tsx',
    '../../client/src/components/panels/DeptEnrollmentReviewPanel.tsx',
    '../../client/src/components/panels/ProgramsPanel.tsx',
    '../../client/src/components/panels/StudyCentersPanel.tsx',
    '../../client/src/components/ui/dialog.tsx',
    '../../client/src/pages/ModernOrgAdminDashboard.tsx',
    '../../client/src/pages/ModernStudyCenterDashboard.tsx',
  ];

  for (const relPath of clientFiles) {
    const absPath = path.resolve(__dirname, relPath);
    const src = fs.readFileSync(absPath, 'utf8');
    const sf = ts.createSourceFile(absPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

    const declared = new Set();
    const jsxTags = new Set();

    function visit(node) {
      if (ts.isImportDeclaration(node) && node.importClause) {
        if (node.importClause.name) declared.add(node.importClause.name.text);
        const bindings = node.importClause.namedBindings;
        if (bindings) {
          if (ts.isNamespaceImport(bindings)) {
            declared.add(bindings.name.text);
          } else if (ts.isNamedImports(bindings)) {
            for (const el of bindings.elements) declared.add(el.name.text);
          }
        }
      } else if (
        (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
        node.name
      ) {
        declared.add(node.name.text);
      } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        declared.add(node.name.text);
      } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tagName = node.tagName;
        if (ts.isIdentifier(tagName) && /^[A-Z]/.test(tagName.text)) {
          jsxTags.add(tagName.text);
        } else if (ts.isPropertyAccessExpression(tagName)) {
          let root = tagName;
          while (ts.isPropertyAccessExpression(root)) root = root.expression;
          if (ts.isIdentifier(root) && /^[A-Z]/.test(root.text)) {
            jsxTags.add(root.text);
          }
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);

    const unresolved = Array.from(jsxTags).filter((tag) => !declared.has(tag));
    assert.deepEqual(
      unresolved,
      [],
      `Unresolved JSX component(s) in ${relPath}: ${unresolved.join(', ')}`
    );
  }
});

test('Checklist upload state: success flips row to uploaded and drops outstanding count, failure keeps pending with error, optional never counts, disallowed file rejected pre-upload', () => {
  const reqs = [
    { id: 'r-1', name: '10th Marksheet', isRequired: true, allowedTypes: ['pdf', 'jpg'], maxSizeMb: 5 },
    { id: 'r-2', name: '12th Marksheet', isRequired: true, allowedTypes: ['pdf'], maxSizeMb: 2 },
    { id: 'r-opt', name: 'Migration Certificate', isRequired: false, allowedTypes: ['pdf'], maxSizeMb: 5 },
  ];

  // Initial: 2 required outstanding; optional row never counts
  let state = {};
  let summary = computeChecklistSummary(reqs, state, true);
  assert.equal(summary.totalRequired, 2);
  assert.equal(summary.outstandingCount, 2);
  assert.equal(summary.blocked, true);

  // Disallowed file type rejected BEFORE upload
  const badExt = validateChecklistFile({ name: 'script.exe', size: 1024 }, reqs[0]);
  assert.equal(badExt.valid, false);
  assert.match(badExt.error || '', /not allowed/i);

  // Oversized file rejected BEFORE upload
  const tooBig = validateChecklistFile({ name: 'big.pdf', size: 3 * 1024 * 1024 }, reqs[1]);
  assert.equal(tooBig.valid, false);
  assert.match(tooBig.error || '', /too large/i);

  // Upload failure keeps row pending with error preserved
  state = applyChecklistUploadFailure(state, 'r-1', 'Network timeout');
  assert.equal(state['r-1'].status, 'pending');
  assert.equal(state['r-1'].error, 'Network timeout');
  assert.equal(computeChecklistSummary(reqs, state, true).outstandingCount, 2);

  // Upload success flips row to uploaded, clears error, drops outstanding count to 1
  state = applyChecklistUploadSuccess(state, 'r-1', {
    fileUrl: '/uploads/file-123.pdf',
    fileName: '10th.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 12000,
  });
  assert.equal(state['r-1'].status, 'uploaded');
  assert.equal(state['r-1'].fileName, '10th.pdf');
  assert.equal(state['r-1'].error, undefined);
  summary = computeChecklistSummary(reqs, state, true);
  assert.equal(summary.outstandingCount, 1);

  // Uploading second required doc clears block even while optional remains pending
  state = applyChecklistUploadSuccess(state, 'r-2', {
    fileUrl: '/uploads/file-456.pdf',
    fileName: '12th.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 15000,
  });
  summary = computeChecklistSummary(reqs, state, true);
  assert.equal(summary.outstandingCount, 0);
  assert.equal(summary.blocked, false);

  // Payload carries fileUrl, fileName, mimeType, sizeBytes for server persistence
  const payload = buildChecklistSubmissionsPayload(state);
  assert.equal(payload.length, 2);
  assert.equal(payload[0].requirementId, 'r-1');
  assert.equal(payload[0].fileUrl, '/uploads/file-123.pdf');
  assert.equal(payload[0].fileName, '10th.pdf');
  assert.equal(payload[0].mimeType, 'application/pdf');
  assert.equal(payload[0].sizeBytes, 12000);
});

test('Auto-advance on last verified required document and manual advanceEnrollmentDocumentReview', async () => {
  let enrollmentStatus = 'pending_doc_review';
  const docStatuses = { 'r-1': 'uploaded', 'r-2': 'uploaded' };
  let notifiedUsers = [];
  let reviewerRecorded = null;

  const restore = patchPrisma({
    enrollment: {
      findFirst: async () => ({
        id: 'enr-10',
        organizationId: 'org-1',
        status: enrollmentStatus,
        studentName: 'SGVU TEST',
        paymentType: 'center_wallet',
        program: {
          id: 'prog-10',
          name: 'BBA',
          university: { id: 'uni-1', name: 'SGVU', category: 'team_lease' },
          category: {
            id: 'cat-ug',
            name: 'UG',
            requirements: [
              { id: 'r-1', name: '10th Marksheet', isRequired: true, isActive: true },
              { id: 'r-2', name: '12th Marksheet', isRequired: true, isActive: true },
              { id: 'r-opt', name: 'Migration', isRequired: false, isActive: true },
            ],
          },
        },
        enrollmentDocuments: Object.entries(docStatuses).map(([requirementId, status]) => ({
          requirementId,
          status,
        })),
      }),
      findUnique: async () => ({
        id: 'enr-10',
        organizationId: 'org-1',
        status: enrollmentStatus,
        studentName: 'SGVU TEST',
        paymentType: 'center_wallet',
        program: {
          id: 'prog-10',
          name: 'BBA',
          university: { id: 'uni-1', name: 'SGVU', category: 'team_lease' },
        },
      }),
      update: async (args) => {
        enrollmentStatus = args.data.status;
        reviewerRecorded = args.data.departmentReviewer?.connect?.id || null;
        return {
          id: 'enr-10',
          studentName: 'SGVU TEST',
          status: enrollmentStatus,
          program: { id: 'prog-10', name: 'BBA' },
        };
      },
    },
    documentRequirement: {
      findFirst: async ({ where }) => ({ id: where.id }),
    },
    enrollmentDocument: {
      upsert: async ({ where, update }) => {
        const reqId = where.enrollmentId_requirementId.requirementId;
        docStatuses[reqId] = update.status;
        return { id: `doc-${reqId}`, requirementId: reqId, status: update.status };
      },
    },
    user: {
      findMany: async () => [{ id: 'fin-1' }, { id: 'fin-2' }],
    },
    notification: {
      createMany: async ({ data }) => {
        notifiedUsers = data.map((n) => n.userId);
        return { count: data.length };
      },
    },
  });

  try {
    // 1. Verify first required doc -> second still uploaded -> stays pending_doc_review
    const firstRes = await invokeHandler(updateEnrollmentDocumentStatus, {
      user: { id: 'org-admin-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'enr-10', requirementId: 'r-1' },
      body: { status: 'verified' },
    });
    assert.equal(firstRes.statusCode, 200);
    assert.equal(firstRes.body.stageAdvanced, false);
    assert.equal(firstRes.body.enrollmentStatus, 'pending_doc_review');
    assert.equal(enrollmentStatus, 'pending_doc_review');
    assert.equal(notifiedUsers.length, 0);

    // 2. Verify second (last) required doc -> optional still pending -> auto-advances to pending_finance_review
    const secondRes = await invokeHandler(updateEnrollmentDocumentStatus, {
      user: { id: 'org-admin-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'enr-10', requirementId: 'r-2' },
      body: { status: 'verified' },
    });
    assert.equal(secondRes.statusCode, 200);
    assert.equal(secondRes.body.stageAdvanced, true);
    assert.equal(secondRes.body.enrollmentStatus, 'pending_finance_review');
    assert.equal(enrollmentStatus, 'pending_finance_review');
    assert.equal(reviewerRecorded, 'org-admin-1');
    assert.deepEqual(notifiedUsers, ['fin-1', 'fin-2']);

    // 3. Manual advance rejects enrollment no longer in pending_doc_review
    const alreadyMoved = await invokeHandler(advanceEnrollmentDocumentReview, {
      user: { id: 'org-admin-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'enr-10' },
    });
    assert.equal(alreadyMoved.statusCode, 400);

    // 4. Manual advance moves an enrollment in pending_doc_review
    enrollmentStatus = 'pending_doc_review';
    notifiedUsers = [];
    const manualRes = await invokeHandler(advanceEnrollmentDocumentReview, {
      user: { id: 'org-admin-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'enr-10' },
    });
    assert.equal(manualRes.statusCode, 200);
    assert.equal(manualRes.body.enrollmentStatus, 'pending_finance_review');
    assert.equal(enrollmentStatus, 'pending_finance_review');
    assert.deepEqual(notifiedUsers, ['fin-1', 'fin-2']);
  } finally {
    restore();
  }
});

test('getPendingReviews includes unassigned centers for ops_admin while keeping ops_sub_admin and branch_manager strictly branch-scoped', async () => {
  const seenCenterFilters = {};

  const restore = patchPrisma({
    branch: {
      findMany: async () => [{ id: 'br-1', name: 'Calicut', salesDeptId: null, operationsDeptId: null, branchManagerId: null, additionalDepts: [] }],
      findFirst: async () => ({ id: 'br-1', organizationId: 'org-1', name: 'Calicut', salesDeptId: null, operationsDeptId: null, branchManagerId: null, additionalDepts: [] }),
      findUnique: async () => ({ id: 'br-1', organizationId: 'org-1', name: 'Calicut', salesDeptId: null, operationsDeptId: null, branchManagerId: null, additionalDepts: [] }),
    },
    user: {
      findMany: async () => [],
    },
    designation: {
      findMany: async () => [],
    },
    studyCenterInvite: {
      findMany: async () => [],
    },
    studyCenter: {
      findMany: async (args) => {
        if (args?.where?.OR) {
          // Branch-mapped centers only
          return [{ id: 'center-calicut' }];
        }
        // All org centers: one mapped to Calicut, one unassigned (Online Test)
        return [
          { id: 'center-calicut', referredBy: null },
          { id: 'center-online-test', referredBy: null },
        ];
      },
    },
    teamPermission: {
      findFirst: async () => null,
      findUnique: async () => null,
    },
    enrollment: {
      findMany: async (args) => {
        seenCenterFilters.last = args.where.studyCenterId?.in || null;
        return [];
      },
    },
  });

  try {
    // ops_admin with branchId -> sees branch center + unassigned center
    const opsAdminRes = await invokeHandler(getPendingReviews, {
      user: { id: 'u-ops', role: 'ops_admin', organizationId: 'org-1', branchId: 'br-1' },
      query: {},
    });
    assert.equal(opsAdminRes.statusCode, 200);
    assert.deepEqual([...seenCenterFilters.last].sort(), ['center-calicut', 'center-online-test']);

    // ops_sub_admin with branchId -> strictly branch-scoped (NO unassigned center)
    const opsSubRes = await invokeHandler(getPendingReviews, {
      user: { id: 'u-sub', role: 'ops_sub_admin', organizationId: 'org-1', branchId: 'br-1' },
      query: {},
    });
    assert.equal(opsSubRes.statusCode, 200);
    assert.deepEqual(seenCenterFilters.last, ['center-calicut']);

    // branch_manager with branchId -> strictly branch-scoped (NO unassigned center)
    const bmRes = await invokeHandler(getPendingReviews, {
      user: { id: 'u-bm', role: 'branch_manager', organizationId: 'org-1', branchId: 'br-1' },
      query: {},
    });
    assert.equal(bmRes.statusCode, 200);
    assert.deepEqual(seenCenterFilters.last, ['center-calicut']);
  } finally {
    restore();
  }
});

test('Enrollment review write routes refuse branch_manager (403) while allowing ops_admin (200) and branch_manager GET /review (200)', async () => {
  const usersById = {
    'bm-1': {
      id: 'bm-1',
      name: 'Branch Manager',
      email: 'bm@example.test',
      role: 'branch_manager',
      status: 'active',
      organizationId: 'org-1',
      branchId: 'br-1',
      isMainOffice: false,
    },
    'ops-1': {
      id: 'ops-1',
      name: 'Ops Admin',
      email: 'ops@example.test',
      role: 'ops_admin',
      status: 'active',
      organizationId: 'org-1',
      branchId: 'br-1',
      isMainOffice: false,
    },
  };

  const restore = patchPrisma({
    user: {
      findUnique: async ({ where }) => usersById[where.id] || null,
      findMany: async () => [{ id: 'fin-1' }],
    },
    branch: {
      findMany: async () => [{ id: 'br-1', name: 'Online Campus', salesDeptId: null, operationsDeptId: null, branchManagerId: 'bm-1', additionalDepts: [] }],
      findFirst: async () => ({ id: 'br-1', organizationId: 'org-1', name: 'Online Campus', salesDeptId: null, operationsDeptId: null, branchManagerId: 'bm-1', additionalDepts: [] }),
      findUnique: async () => ({ id: 'br-1', organizationId: 'org-1', name: 'Online Campus', salesDeptId: null, operationsDeptId: null, branchManagerId: 'bm-1', additionalDepts: [] }),
    },
    designation: {
      findMany: async () => [],
    },
    studyCenterInvite: {
      findMany: async () => [],
    },
    studyCenter: {
      findMany: async () => [{ id: 'center-1', referredBy: null }],
      findUnique: async () => null,
    },
    enrollment: {
      findMany: async () => [],
      findUnique: async () => ({
        id: 'enr-bm-1',
        organizationId: 'org-1',
        studyCenterId: 'center-1',
        studentName: 'Test Student',
        status: 'pending_doc_review',
        paymentType: 'center_wallet',
        documents: [{ name: '10th Marksheet', url: '/uploads/a.pdf', status: 'pending' }],
        program: { id: 'prog-1', name: 'BBA', university: { id: 'uni-1', name: 'SGVU', category: 'team_lease' } },
      }),
      update: async ({ data }) => ({
        id: 'enr-bm-1',
        organizationId: 'org-1',
        studyCenterId: 'center-1',
        studentName: 'Test Student',
        status: data.status || 'pending_finance_review',
        program: { id: 'prog-1', name: 'BBA' },
      }),
    },
    enrollmentPayment: {
      findMany: async () => [],
    },
    notification: {
      createMany: async () => ({ count: 1 }),
    },
  });
  const origTransaction = prisma.$transaction;
  prisma.$transaction = async (fn) =>
    fn({
      enrollmentPayment: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
      studyCenterWallet: { update: async () => ({}) },
    });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/enrollment', enrollmentRoutes);
  app.use(errorHandler);

  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const bmToken = generateToken('bm-1');
  const opsToken = generateToken('ops-1');

  try {
    // branch_manager GET /review -> 200 (read-only allowed)
    const bmList = await fetch(`${baseUrl}/api/v1/enrollment/review`, {
      headers: { Authorization: `Bearer ${bmToken}` },
    });
    assert.equal(bmList.status, 200);

    // branch_manager PUT /review/:id/approve -> 403
    const bmApprove = await fetch(`${baseUrl}/api/v1/enrollment/review/enr-bm-1/approve`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${bmToken}`, 'Content-Type': 'application/json' },
    });
    assert.equal(bmApprove.status, 403);

    // branch_manager PUT /review/:id/reject -> 403
    const bmReject = await fetch(`${baseUrl}/api/v1/enrollment/review/enr-bm-1/reject`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${bmToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ remarks: 'Not allowed' }),
    });
    assert.equal(bmReject.status, 403);

    // branch_manager PUT /review/:id/document -> 403
    const bmDoc = await fetch(`${baseUrl}/api/v1/enrollment/review/enr-bm-1/document`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${bmToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ docName: '10th Marksheet', status: 'approved' }),
    });
    assert.equal(bmDoc.status, 403);

    // ops_admin PUT /review/:id/approve -> 200
    const opsApprove = await fetch(`${baseUrl}/api/v1/enrollment/review/enr-bm-1/approve`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
    });
    assert.equal(opsApprove.status, 200);

    // ops_admin PUT /review/:id/reject -> 200
    const opsReject = await fetch(`${baseUrl}/api/v1/enrollment/review/enr-bm-1/reject`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ remarks: 'Missing signature' }),
    });
    assert.equal(opsReject.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    prisma.$transaction = origTransaction;
    restore();
  }
});

test('Single upload area: normalized document matching and checklistSubmissions satisfying center doc_* requirements', async () => {
  for (const fn of [clientDocumentNamesMatch, serverDocumentNamesMatch]) {
    assert.equal(fn('Aadhaar Card', 'Aadhar'), true);
    assert.equal(fn('10th Certificate', '10th Mark Sheet'), true);
    assert.equal(fn('10th Certificate', 'SSLC'), true);
    assert.equal(fn('12th Certificate', '+2 Marklist'), true);
    assert.equal(fn('12th Certificate', 'Plus Two Marklist'), true);
    assert.equal(fn('Degree Certificate', 'Graduation'), true);
    assert.equal(fn('Aadhaar Card', '10th Mark Sheet'), false);
  }

  // Center requires doc_aadhaar, doc_10th, doc_12th; applicant uploads them via checklistSubmissions only (documents: [])
  const restore = patchPrisma({
    studyCenter: {
      findUnique: async () => ({
        id: 'sc-1',
        customEnrollmentFields: {
          doc_aadhaar: 'required',
          doc_10th: 'required',
          doc_12th: 'required',
          doc_degree: 'optional',
        },
      }),
    },
    documentRequirement: {
      findMany: async ({ where }) => {
        const all = [
          { id: 'req-10', name: '10th Mark Sheet' },
          { id: 'req-aadhaar', name: 'Aadhaar Card' },
          { id: 'req-12', name: '+2 Marklist' },
        ];
        return all.filter((r) => where.id.in.includes(r.id));
      },
    },
    program: {
      // Returning null after center validation proves center doc_* check passed (404 Program not found, not 400 doc required)
      findUnique: async () => null,
    },
  });

  try {
    // 1. Missing +2 Marklist -> 400 Document '12th Certificate' is required
    const missingRes = await invokeHandler(createEnrollment, {
      user: { id: 'c-1', role: 'center_admin', organizationId: 'org-1', studyCenterId: 'sc-1' },
      body: {
        studentName: 'BCOM TEST',
        studentEmail: 'bcom.missing@example.test',
        studentPhone: '9999999999',
        studentAddress: 'Calicut',
        dob: '2002-01-01',
        programId: 'prog-bcom',
        documents: [],
        checklistSubmissions: [
          { requirementId: 'req-10', status: 'uploaded', fileUrl: '/uploads/10.pdf' },
          { requirementId: 'req-aadhaar', status: 'uploaded', fileUrl: '/uploads/aadhaar.pdf' },
        ],
      },
    });
    assert.equal(missingRes.statusCode, 400);
    assert.match(missingRes.body.message, /12th Certificate/);

    // 2. All three present in checklistSubmissions -> passes center doc_* validation cleanly (reaches program lookup -> 404)
    const okRes = await invokeHandler(createEnrollment, {
      user: { id: 'c-1', role: 'center_admin', organizationId: 'org-1', studyCenterId: 'sc-1' },
      body: {
        studentName: 'BCOM TEST',
        studentEmail: 'bcom.ok@example.test',
        studentPhone: '9999999999',
        studentAddress: 'Calicut',
        dob: '2002-01-01',
        programId: 'prog-bcom',
        documents: [],
        checklistSubmissions: [
          { requirementId: 'req-10', status: 'uploaded', fileUrl: '/uploads/10.pdf' },
          { requirementId: 'req-aadhaar', status: 'uploaded', fileUrl: '/uploads/aadhaar.pdf' },
          { requirementId: 'req-12', status: 'uploaded', fileUrl: '/uploads/12.pdf' },
        ],
      },
    });
    assert.equal(okRes.statusCode, 404);
    assert.equal(okRes.body.message, 'Program not found');
  } finally {
    restore();
  }
});

test('Category with requirements is sole source of truth (ignores centre doc_degree), while no-category programs still enforce centre doc_*', async () => {
  const ugReqs = [
    { id: 'req-10', name: '10th Mark Sheet', isRequired: true },
    { id: 'req-aadhaar', name: 'Aadhaar Card', isRequired: true },
    { id: 'req-12', name: '+2 Marklist', isRequired: true },
  ];

  const centerWithDegree = {
    doc_aadhaar: 'required',
    doc_10th: 'required',
    doc_12th: 'required',
    doc_degree: 'required',
  };

  // 1. Category with 3 UG requirements + centre doc_degree required -> 0 extra centre cards, 3 of 3 required
  const extraWhenCategory = getUncoveredCenterRequiredDocs(centerWithDegree, ugReqs);
  assert.deepEqual(extraWhenCategory, []);

  const zeroSummary = computeUnifiedDocumentSummary({
    requirements: ugReqs,
    checklistMap: {},
    enforceBlock: true,
    uncoveredCenterDocs: extraWhenCategory,
    uploadedDocuments: [],
  });
  assert.equal(zeroSummary.totalRequired, 3);
  assert.equal(zeroSummary.outstandingCount, 3);
  assert.equal(zeroSummary.blockingMissingCount, 3);
  assert.equal(zeroSummary.blocked, true);

  // Uploading the 3 UG docs (without Degree Certificate) clears the gate completely
  const threeSummary = computeUnifiedDocumentSummary({
    requirements: ugReqs,
    checklistMap: {
      'req-10': { status: 'uploaded', fileUrl: '/uploads/10.pdf' },
      'req-aadhaar': { status: 'uploaded', fileUrl: '/uploads/aadhaar.pdf' },
      'req-12': { status: 'uploaded', fileUrl: '/uploads/12.pdf' },
    },
    enforceBlock: true,
    uncoveredCenterDocs: extraWhenCategory,
    uploadedDocuments: [],
  });
  assert.equal(threeSummary.totalRequired, 3);
  assert.equal(threeSummary.outstandingCount, 0);
  assert.equal(threeSummary.blockingMissingCount, 0);
  assert.equal(threeSummary.blocked, false);

  // 2. Program with NO category -> centre doc_* still returned and enforced
  const extraWhenNoCategory = getUncoveredCenterRequiredDocs(centerWithDegree, []);
  assert.deepEqual(
    extraWhenNoCategory.map((d) => d.key),
    ['doc_aadhaar', 'doc_10th', 'doc_12th', 'doc_degree']
  );

  // 3. Server createEnrollment:
  //    (a) UG program with category requirements + centre doc_degree required -> skips doc_* check (passes past center validation)
  //    (b) Program with NO category + centre doc_degree required -> blocked with 400 for missing Degree Certificate
  let mockProgramHasCategory = true;
  const restore = patchPrisma({
    studyCenter: {
      findUnique: async () => ({ id: 'sc-1', customEnrollmentFields: centerWithDegree }),
    },
    documentRequirement: {
      findMany: async () => ugReqs.map((r) => ({ id: r.id, name: r.name })),
    },
    program: {
      findUnique: async (args) => {
        if (args?.select?.category) {
          return mockProgramHasCategory
            ? { categoryId: 'cat-ug', category: { requirements: [{ id: 'req-10' }] } }
            : { categoryId: null, category: null };
        }
        // Return null on main program lookup to prove centre doc_* validation passed (404, not 400)
        return null;
      },
    },
  });

  try {
    // (a) Program with UG category requirements: 3 UG docs submitted, NO Degree Certificate -> passes centre validation (reaches 404 Program not found)
    mockProgramHasCategory = true;
    const catRes = await invokeHandler(createEnrollment, {
      user: { id: 'c-1', role: 'center_admin', organizationId: 'org-1', studyCenterId: 'sc-1' },
      body: {
        studentName: 'BCOM UG ONLY',
        studentEmail: 'bcom.ug@example.test',
        studentPhone: '9999999999',
        studentAddress: 'Calicut',
        dob: '2002-01-01',
        programId: 'prog-bcom',
        documents: [],
        checklistSubmissions: [
          { requirementId: 'req-10', status: 'uploaded', fileUrl: '/uploads/10.pdf' },
          { requirementId: 'req-aadhaar', status: 'uploaded', fileUrl: '/uploads/aadhaar.pdf' },
          { requirementId: 'req-12', status: 'uploaded', fileUrl: '/uploads/12.pdf' },
        ],
      },
    });
    assert.equal(catRes.statusCode, 404);
    assert.equal(catRes.body.message, 'Program not found');

    // (b) Program with NO category: centre doc_degree required and missing -> blocked with 400
    mockProgramHasCategory = false;
    const noCatBlocked = await invokeHandler(createEnrollment, {
      user: { id: 'c-1', role: 'center_admin', organizationId: 'org-1', studyCenterId: 'sc-1' },
      body: {
        studentName: 'NO CAT CHECK',
        studentEmail: 'nocat.deg@example.test',
        studentPhone: '9999999999',
        studentAddress: 'Calicut',
        dob: '2002-01-01',
        programId: 'prog-nocat',
        documents: [
          { name: 'aadhaar.pdf', reqName: 'Aadhaar Card', url: '/uploads/a.pdf' },
          { name: '10th.pdf', reqName: '10th Certificate', url: '/uploads/10.pdf' },
          { name: '12th.pdf', reqName: '12th Certificate', url: '/uploads/12.pdf' },
        ],
      },
    });
    assert.equal(noCatBlocked.statusCode, 400);
    assert.match(noCatBlocked.body.message, /Degree Certificate/);
  } finally {
    restore();
  }
});

test('documentMatchesRequirement: canonical matching (10th/SSLC/Matric, 12th/+2/Plus Two/Inter/PUC/Higher Secondary, Aadhaar/Adhar, Degree/typo) and requirementId beating name mismatch', () => {
  // Canonical keys
  for (const label of ['10th Mark Sheet', '10th Certificate', '10th Mark List', 'SSLC', 'Matric Certificate']) {
    assert.equal(normalizeDocumentCanonicalKey(label), 'tenth', `Expected tenth for "${label}"`);
  }
  for (const label of ['12th Certificate', '+2 Marklist', 'Plus Two Marklist', 'Inter Marksheet', 'PUC Certificate', 'Higher Secondary']) {
    assert.equal(normalizeDocumentCanonicalKey(label), 'twelfth', `Expected twelfth for "${label}"`);
  }
  for (const label of ['Aadhaar Card', 'Aadhar', 'Adhar Card']) {
    assert.equal(normalizeDocumentCanonicalKey(label), 'aadhaar', `Expected aadhaar for "${label}"`);
  }
  for (const label of ['Degree Certificate', 'Degree Certifiacte', 'Graduation Marklist']) {
    assert.equal(normalizeDocumentCanonicalKey(label), 'degree', `Expected degree for "${label}"`);
  }

  // Legacy null requirementId matches by canonical key
  assert.equal(
    documentMatchesRequirement({ reqName: '10th Certificate', requirementId: null }, { id: 'r-10', name: '10th Mark Sheet' }),
    true
  );
  assert.equal(
    documentMatchesRequirement({ reqName: '12th Certificate', requirementId: null }, { id: 'r-12', name: '+2 Marklist' }),
    true
  );
  assert.equal(
    documentMatchesRequirement({ reqName: 'Adhar Card', requirementId: null }, { id: 'r-aadhaar', name: 'Aadhaar Card' }),
    true
  );
  assert.equal(
    documentMatchesRequirement({ reqName: 'Degree Certifiacte', requirementId: null }, { id: 'r-deg', name: 'Degree Certificate' }),
    true
  );

  // requirementId beats a name mismatch
  assert.equal(
    documentMatchesRequirement({ reqName: 'Completely Different Name', requirementId: 'r-10' }, { id: 'r-10', name: '10th Mark Sheet' }),
    true
  );
  assert.equal(
    documentMatchesRequirement({ reqName: '10th Mark Sheet', requirementId: 'r-other' }, { id: 'r-10', name: '10th Mark Sheet' }),
    false
  );

  // Status resolution: legacy approved -> verified; legacy url without status -> uploaded
  assert.equal(resolveRequirementDocStatus(null, { status: 'approved', url: '/uploads/10.pdf' }), 'verified');
  assert.equal(resolveRequirementDocStatus(null, { url: '/uploads/12.pdf' }), 'uploaded');
  assert.equal(resolveRequirementDocStatus(null, null), 'pending');
});

test('documentMatchesRequirement & matchDocumentsToRequirements: signature excluded, 1-to-1 file consumption, and no-file/missing requirement stays pending', () => {
  // 1. Signature has its own canonical key and never satisfies Aadhaar or any other requirement
  assert.equal(normalizeDocumentCanonicalKey('Signature'), 'signature');
  assert.equal(normalizeDocumentCanonicalKey('Student Sign'), 'signature');
  assert.equal(
    documentMatchesRequirement(
      { name: 'Signature', reqName: 'Signature', url: '/uploads/sig.jpg', requirementId: null },
      { id: 'r-aadhaar', name: 'Aadhaar Card' }
    ),
    false
  );
  assert.equal(
    documentMatchesRequirement(
      { name: 'Signature', reqName: 'Signature', url: '/uploads/sig.jpg', requirementId: 'r-aadhaar' },
      { id: 'r-aadhaar', name: 'Aadhaar Card' }
    ),
    false
  );
  assert.equal(
    documentMatchesRequirement(
      { name: 'Signature', reqName: 'Signature', url: '/uploads/sig.jpg', requirementId: null },
      { id: 'r-sig', name: 'Signature' }
    ),
    false
  );

  // 2. Two requirements never consume one file: only the requirement matching the document's canonical key takes it
  const ugReqs = [
    { id: 'r-10', name: '10th Mark Sheet' },
    { id: 'r-12', name: '+2 Marklist' },
    { id: 'r-aadhaar', name: 'Aadhaar Card' },
  ];
  const singleAmbiguousFile = [
    {
      name: '20433_Inter_Marksheet_0.jpeg',
      reqName: '10th Certificate',
      url: '/uploads/10th-only.jpg',
      requirementId: null,
    },
  ];
  const matchedSingle = matchDocumentsToRequirements(singleAmbiguousFile, ugReqs);
  assert.equal(matchedSingle.get('r-10')?.url, '/uploads/10th-only.jpg');
  assert.equal(matchedSingle.get('r-12'), undefined, '+2 Marklist must not reuse the 10th file');
  assert.equal(matchedSingle.get('r-aadhaar'), undefined);

  // Even when two requirements share the same canonical key, one stored file satisfies at most one
  const dupKeyReqs = [
    { id: 'r-10a', name: '10th Mark Sheet' },
    { id: 'r-10b', name: 'SSLC Certificate' },
  ];
  const matchedDupKey = matchDocumentsToRequirements(
    [{ name: 'sslc.pdf', reqName: '10th Certificate', url: '/uploads/sslc.pdf', requirementId: null }],
    dupKeyReqs
  );
  assert.equal(matchedDupKey.size, 1, 'One stored file may satisfy at most one requirement');

  // 3. Requirement with no matching document with a file stays missing (never paired with leftover Signature)
  const yousafLegacy = [
    { name: 'Signature', reqName: 'Signature', url: '/uploads/sig.jpeg', requirementId: null },
    { name: 'SSLC_Certificate.pdf', reqName: '10th Certificate', url: '/uploads/sslc.pdf', requirementId: null },
    { name: 'Higher_Secondary_Certificate.pdf', reqName: '12th Certificate', url: '/uploads/hsc.pdf', requirementId: null },
  ];
  const matchedYousaf = matchDocumentsToRequirements(yousafLegacy, ugReqs);
  assert.equal(matchedYousaf.get('r-10')?.url, '/uploads/sslc.pdf');
  assert.equal(matchedYousaf.get('r-12')?.url, '/uploads/hsc.pdf');
  assert.equal(matchedYousaf.get('r-aadhaar'), undefined, 'Aadhaar must not pair with leftover Signature');
  assert.equal(resolveRequirementDocStatus(null, matchedYousaf.get('r-aadhaar') || null), 'pending');

  // Legacy entry without a file URL must still report pending (missing), even if marked approved
  assert.equal(resolveRequirementDocStatus(null, { status: 'approved', url: '' }), 'pending');
  assert.equal(resolveRequirementDocStatus(null, { status: 'uploaded', url: null }), 'pending');
});

test('Unlinked files never satisfy a requirement, and buildUnifiedEnrollmentDocuments agrees with Documents Pending report', () => {
  const aadhaarReq = { id: 'r-aadhaar', name: 'Aadhaar Card' };
  const tenthReq = { id: 'r-10', name: '10th Mark Sheet' };
  const twelfthReq = { id: 'r-12', name: '+2 Marklist' };

  // 1. Unlinked / Additional Documents files must never satisfy a required document
  const unlinkedCandidates = [
    { name: 'scan_001.pdf', url: '/uploads/scan1.pdf', requirementId: null },
    { name: 'aadhaar_copy.pdf', reqName: 'Additional Documents', url: '/uploads/add1.pdf', requirementId: null },
    { name: 'aadhaar_copy.pdf', isAdditional: true, url: '/uploads/add2.pdf', requirementId: null },
    { name: 'aadhaar_copy.pdf', type: 'additional', url: '/uploads/add3.pdf', requirementId: null },
    { name: 'Refund Receipt', type: 'refund_receipt', url: '/uploads/rec.pdf', requirementId: null },
  ];
  for (const doc of unlinkedCandidates) {
    assert.equal(
      documentMatchesRequirement(doc, aadhaarReq),
      false,
      `Unlinked/additional doc ${JSON.stringify(doc)} must not satisfy Aadhaar Card`
    );
  }
  const matchedUnlinked = matchDocumentsToRequirements(unlinkedCandidates, [tenthReq, twelfthReq, aadhaarReq]);
  assert.equal(matchedUnlinked.size, 0, 'No unlinked file may satisfy any requirement');

  // 2. Drawer list and checklist/report agree for enrollment with enrollment_documents rows
  //    (e.g. MOHAMMAD YOUSAF K A: Aadhaar in enrollment_documents, not in legacy Enrollment.documents)
  const yousafRecord = {
    enrollmentDocuments: [
      { id: 'ed-1', requirementId: 'r-10', status: 'uploaded', fileName: 'SSLC.pdf', fileUrl: '/uploads/sslc.pdf', requirement: tenthReq },
      { id: 'ed-2', requirementId: 'r-aadhaar', status: 'uploaded', fileName: 'Aadhaar.pdf', fileUrl: '/uploads/aadhaar.pdf', requirement: aadhaarReq },
      { id: 'ed-3', requirementId: 'r-12', status: 'uploaded', fileName: 'HSC.pdf', fileUrl: '/uploads/hsc.pdf', requirement: twelfthReq },
    ],
    documents: [
      { name: 'Signature', reqName: 'Signature', url: '/uploads/sig.jpg', requirementId: null },
      { name: 'SSLC.pdf', reqName: '10th Certificate', url: '/uploads/sslc.pdf', requirementId: null },
      { name: 'HSC.pdf', reqName: '12th Certificate', url: '/uploads/hsc.pdf', requirementId: null },
    ],
    program: { category: { requirements: [tenthReq, twelfthReq, aadhaarReq] } },
  };
  const drawerDocs = buildUnifiedEnrollmentDocuments(yousafRecord);
  const drawerReqIds = new Set(drawerDocs.map((d) => d.requirementId).filter(Boolean));
  assert.equal(drawerDocs.length, 4, '3 requirement docs + 1 Signature (extra)');
  assert.equal(drawerReqIds.has('r-aadhaar'), true, 'Drawer must include Aadhaar from enrollment_documents');
  assert.equal(drawerDocs.find((d) => d.requirementId === 'r-aadhaar')?.url, '/uploads/aadhaar.pdf');
  const sigExtra = drawerDocs.find((d) => d.isExtra && d.reqName === 'Signature (extra)');
  assert.ok(sigExtra, 'Signature must appear as a clearly labelled extra entry');
  assert.equal(sigExtra.url, '/uploads/sig.jpg');
  assert.equal(sigExtra.requirementId, null);
  assert.equal(documentMatchesRequirement(sigExtra, aadhaarReq), false, 'Signature (extra) must never satisfy a requirement');

  // Verify report status agrees: all 3 satisfied -> 0 missing
  const docByReq = new Map(yousafRecord.enrollmentDocuments.map((d) => [d.requirementId, d]));
  const missingInReport = [tenthReq, twelfthReq, aadhaarReq].filter((r) => {
    const status = resolveRequirementDocStatus(docByReq.get(r.id), null);
    return status !== 'uploaded' && status !== 'verified' && status !== 'exempt';
  });
  assert.equal(missingInReport.length, 0);

  // 3. Mixed record (SGVU TEST): 2 verified rows in enrollment_documents + 1 legacy 12th Certificate fallback
  const sgvuRecord = {
    enrollmentDocuments: [
      { id: 'ed-10', requirementId: 'r-10', status: 'verified', fileName: null, fileUrl: null, requirement: tenthReq },
      { id: 'ed-aa', requirementId: 'r-aadhaar', status: 'verified', fileName: null, fileUrl: null, requirement: aadhaarReq },
    ],
    documents: [
      { name: '19782_Student_Signature.jpg', reqName: '12th Certificate', url: '/uploads/12th.jpg', requirementId: null },
    ],
    program: { category: { requirements: [tenthReq, twelfthReq, aadhaarReq] } },
  };
  const sgvuDrawer = buildUnifiedEnrollmentDocuments(sgvuRecord);
  assert.equal(sgvuDrawer.length, 3);
  assert.equal(sgvuDrawer.find((d) => d.requirementId === 'r-12')?.url, '/uploads/12th.jpg');
  assert.equal(sgvuDrawer.find((d) => d.requirementId === 'r-10')?.status, 'approved');
});

test('Extras/Signature never satisfy a requirement, and /enrollment/all agrees with review drawer on requirement docs', async () => {
  const tenthReq = { id: 'r-10', name: '10th Mark Sheet', isActive: true };
  const twelfthReq = { id: 'r-12', name: '+2 Marklist', isActive: true };
  const aadhaarReq = { id: 'r-aadhaar', name: 'Aadhaar Card', isActive: true };

  const sampleEnrollment = {
    id: 'enr-yousaf',
    organizationId: 'org-1',
    studyCenterId: 'sc-1',
    status: 'pending_doc_review',
    studyCenter: { id: 'sc-1', name: 'Center A', code: 'CA', referredBy: null, branchName: 'Main' },
    program: {
      id: 'p-1',
      name: 'BCOM',
      university: { name: 'Uni', code: 'U' },
      category: { id: 'cat-ug', name: 'UG', requirements: [tenthReq, twelfthReq, aadhaarReq] },
    },
    session: { id: 's-1', name: '2026' },
    enrollmentDocuments: [
      { id: 'ed-1', requirementId: 'r-10', status: 'uploaded', fileName: 'SSLC.pdf', fileUrl: '/uploads/sslc.pdf', requirement: tenthReq },
      { id: 'ed-2', requirementId: 'r-aadhaar', status: 'uploaded', fileName: 'Aadhaar.pdf', fileUrl: '/uploads/aadhaar.pdf', requirement: aadhaarReq },
      { id: 'ed-3', requirementId: 'r-12', status: 'uploaded', fileName: 'HSC.pdf', fileUrl: '/uploads/hsc.pdf', requirement: twelfthReq },
    ],
    documents: [
      { name: 'Signature', reqName: 'Signature', url: '/uploads/sig.jpeg', requirementId: null },
      { name: 'pan_copy.pdf', url: '/uploads/pan.pdf', requirementId: null },
      { name: 'SSLC.pdf', reqName: '10th Certificate', url: '/uploads/sslc.pdf', requirementId: null },
      { name: 'HSC.pdf', reqName: '12th Certificate', url: '/uploads/hsc.pdf', requirementId: null },
    ],
  };

  // Extra entries produced by buildUnifiedEnrollmentDocuments never satisfy any requirement
  const unified = buildUnifiedEnrollmentDocuments(sampleEnrollment);
  const extras = unified.filter((d) => d.isExtra);
  assert.equal(extras.length, 2, 'Should include Signature (extra) and Additional Document');
  assert.equal(extras.some((d) => d.reqName === 'Signature (extra)'), true);
  assert.equal(extras.some((d) => d.reqName === 'Additional Document'), true);
  assert.equal(matchDocumentsToRequirements(extras, [tenthReq, twelfthReq, aadhaarReq]).size, 0);

  // /api/v1/enrollment/all and getPendingReviews return the same requirement docs + extras
  const restore = patchPrisma({
    enrollment: {
      findMany: async () => [sampleEnrollment],
    },
    branch: { findMany: async () => [] },
    studyCenter: { findMany: async () => [] },
    user: { findMany: async () => [] },
  });
  try {
    const adminUser = { id: 'u-admin', role: 'org_admin', organizationId: 'org-1' };
    const allRes = await invokeHandler(getAllEnrollments, { user: adminUser, query: {} });
    const revRes = await invokeHandler(getPendingReviews, { user: adminUser, query: {} });
    assert.equal(allRes.statusCode, 200);
    assert.equal(revRes.statusCode, 200);
    const allDocs = allRes.body.data[0].documents;
    const revDocs = revRes.body.data[0].documents;
    assert.deepEqual(
      allDocs.filter((d) => !d.isExtra).map((d) => ({ requirementId: d.requirementId, reqName: d.reqName, url: d.url })),
      revDocs.filter((d) => !d.isExtra).map((d) => ({ requirementId: d.requirementId, reqName: d.reqName, url: d.url }))
    );
    assert.equal(allDocs.some((d) => d.reqName === 'Aadhaar Card' && d.url === '/uploads/aadhaar.pdf'), true);
    assert.equal(allDocs.some((d) => d.reqName === 'Signature (extra)' && d.url === '/uploads/sig.jpeg'), true);
  } finally {
    restore();
  }
});
