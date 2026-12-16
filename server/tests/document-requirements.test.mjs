import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import prisma from '../dist/lib/prisma.js';
import { evaluateDocumentGate } from '../dist/utils/documentRequirementsGate.js';
import {
  deleteDocumentCategory,
  getEnrollmentDocuments,
  updateEnrollmentDocumentStatus,
} from '../dist/controllers/documentRequirementsController.js';
import {
  validateChecklistFile,
  applyChecklistUploadSuccess,
  applyChecklistUploadFailure,
  computeChecklistSummary,
  buildChecklistSubmissionsPayload,
} from '../../client/src/lib/documentChecklist.ts';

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
