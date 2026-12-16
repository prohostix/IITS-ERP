import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import prisma from '../dist/lib/prisma.js';
import {
  validateAcademicAnswers,
  findMissingAcademicQuestions,
  matchDocumentByRequirementIdFirst,
} from '../dist/utils/academicQuestionsHelper.js';
import {
  createAcademicQuestion,
  updateAcademicQuestion,
  reorderAcademicQuestions,
  copyAcademicQuestionsFromCategory,
  getEnrollmentDocuments,
} from '../dist/controllers/documentRequirementsController.js';
import {
  updateStudentAcademicAnswers,
  getAcademicAnswersMissing,
} from '../dist/controllers/studentController.js';
import { createEnrollment } from '../dist/controllers/enrollmentController.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.resolve(
  __dirname,
  '../prisma/migrations/20261216160000_add_academic_questions_and_doc_req_id/migration.sql'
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

test('Migration 20261216160000_add_academic_questions_and_doc_req_id is strictly additive', () => {
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "academic_questions"/);
  assert.match(sql, /ALTER TABLE "Enrollment" ADD COLUMN IF NOT EXISTS "academicAnswers" JSONB/);
  assert.match(sql, /requirementId/);
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT)/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
});

test('Academic questions CRUD: create, validation, edit, reorder, and copy-from-category (append)', async () => {
  const store = [];
  let seq = 1;
  const origTx = prisma.$transaction;

  const restore = patchPrisma({
    programCategory: {
      findFirst: async ({ where }) => {
        if (where.id === 'cat-ug') {
          return {
            id: 'cat-ug',
            name: 'UG',
            academicQuestions: store.filter((q) => q.categoryId === 'cat-ug' && q.isActive),
          };
        }
        if (where.id === 'cat-pg') {
          return {
            id: 'cat-pg',
            name: 'PG',
            academicQuestions: store.filter((q) => q.categoryId === 'cat-pg' && q.isActive),
          };
        }
        return null;
      },
    },
    academicQuestion: {
      aggregate: async ({ where }) => {
        const rows = store.filter((q) => q.categoryId === where.categoryId && q.isActive);
        const max = rows.reduce((m, r) => (r.sortOrder > m ? r.sortOrder : m), -1);
        return { _max: { sortOrder: rows.length ? max : null } };
      },
      create: async ({ data }) => {
        const row = { id: `aq-${seq++}`, ...data };
        store.push(row);
        return row;
      },
      findFirst: async ({ where }) => store.find((q) => q.id === where.id) || null,
      findMany: async ({ where }) =>
        store
          .filter((q) => q.categoryId === where.categoryId && (where.isActive === undefined || q.isActive === where.isActive))
          .sort((a, b) => a.sortOrder - b.sortOrder),
      update: async ({ where, data }) => {
        const idx = store.findIndex((q) => q.id === where.id);
        store[idx] = { ...store[idx], ...data };
        return store[idx];
      },
    },
  });
  prisma.$transaction = async (ops) => Promise.all(ops);

  const adminUser = { id: 'admin-1', role: 'org_admin', organizationId: 'org-1' };

  try {
    // Reject dropdown without options
    const badDropdown = await invokeHandler(createAcademicQuestion, {
      user: adminUser,
      body: { categoryId: 'cat-ug', level: 'twelfth', label: 'Stream', answerType: 'dropdown', options: [] },
    });
    assert.equal(badDropdown.statusCode, 400);

    // Reject invalid level
    const badLevel = await invokeHandler(createAcademicQuestion, {
      user: adminUser,
      body: { categoryId: 'cat-ug', level: 'phd', label: 'Thesis', answerType: 'text' },
    });
    assert.equal(badLevel.statusCode, 400);

    // Create 2 questions on UG
    const q1 = await invokeHandler(createAcademicQuestion, {
      user: adminUser,
      body: { categoryId: 'cat-ug', level: 'tenth', label: '10th Board', answerType: 'text', isRequired: true },
    });
    assert.equal(q1.statusCode, 201);

    const q2 = await invokeHandler(createAcademicQuestion, {
      user: adminUser,
      body: { categoryId: 'cat-ug', level: 'twelfth', label: 'Stream', answerType: 'dropdown', options: ['Science', 'Commerce'], isRequired: true },
    });
    assert.equal(q2.statusCode, 201);

    // Edit question label and toggle required
    const edited = await invokeHandler(updateAcademicQuestion, {
      user: adminUser,
      params: { id: q1.body.data.id },
      body: { label: '10th Board / University', isRequired: false },
    });
    assert.equal(edited.statusCode, 200);
    assert.equal(edited.body.data.label, '10th Board / University');
    assert.equal(edited.body.data.isRequired, false);

    // Reorder questions
    const reordered = await invokeHandler(reorderAcademicQuestions, {
      user: adminUser,
      body: { categoryId: 'cat-ug', orderedIds: [q2.body.data.id, q1.body.data.id] },
    });
    assert.equal(reordered.statusCode, 200);
    assert.equal(reordered.body.data[0].id, q2.body.data.id);
    assert.equal(reordered.body.data[1].id, q1.body.data.id);

    // Copy from UG to PG (appends without replacing)
    const copied = await invokeHandler(copyAcademicQuestionsFromCategory, {
      user: adminUser,
      body: { fromCategoryId: 'cat-ug', toCategoryId: 'cat-pg' },
    });
    assert.equal(copied.statusCode, 201);
    assert.equal(copied.body.copiedCount, 2);
    assert.equal(store.filter((q) => q.categoryId === 'cat-pg').length, 2);
  } finally {
    prisma.$transaction = origTx;
    restore();
  }
});

test('Required academic question blocks enrollment creation when unanswered and passes when answered', async () => {
  const questions = [
    { id: 'q-10-board', level: 'tenth', label: '10th Board Name', answerType: 'text', isRequired: true, isActive: true },
    { id: 'q-deg-opt', level: 'degree', label: 'Previous Degree', answerType: 'text', isRequired: false, isActive: true },
  ];

  // Pure validation checks
  const blocked = validateAcademicAnswers(questions, []);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.firstMissingLabel, '10th Board Name');

  const ok = validateAcademicAnswers(questions, [
    { questionId: 'q-10-board', value: 'CBSE' },
  ]);
  assert.equal(ok.ok, true);
  assert.equal(ok.normalized.length, 1);
  assert.equal(ok.normalized[0].label, '10th Board Name');
  assert.equal(ok.normalized[0].value, 'CBSE');

  // Controller-level block check on createEnrollment
  const restore = patchPrisma({
    studyCenter: { findUnique: async () => ({ id: 'sc-1', customEnrollmentFields: null }) },
    program: {
      findUnique: async () => ({
        id: 'prog-1',
        organizationId: 'org-1',
        universityId: 'uni-1',
        categoryId: 'cat-ug',
        category: { id: 'cat-ug', name: 'UG', code: 'UG', enforceBlock: false, requirements: [] },
      }),
    },
    admissionSession: { findFirst: async () => ({ id: 'sess-1', universityId: 'uni-1', status: 'active' }) },
    enrollment: { findFirst: async () => null },
    academicQuestion: { findMany: async () => questions },
  });

  try {
    const res = await invokeHandler(createEnrollment, {
      user: { id: 'c-1', role: 'center_admin', organizationId: 'org-1', studyCenterId: 'sc-1' },
      body: {
        studentName: 'Test Student',
        studentEmail: 'test.academic@example.test',
        studentPhone: '9999999999',
        studentAddress: 'Calicut',
        dob: '2000-01-01',
        programId: 'prog-1',
        sessionId: 'sess-1',
        academicAnswers: [],
      },
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /10th Board Name/);
  } finally {
    restore();
  }
});

test('PATCH /students/:id/academic-answers refuses branch_manager and unrelated roles (403), allows org_admin and ops_admin (200), and writes ONLY academicAnswers', async () => {
  let lastUpdatePayload = null;

  const restore = patchPrisma({
    student: {
      findFirst: async () => ({
        id: 'stu-1',
        centerId: 'sc-1',
        enrollments: [
          {
            id: 'enr-1',
            status: 'enrolled',
            studyCenterId: 'sc-1',
            academicAnswers: [],
            program: {
              id: 'prog-1',
              categoryId: 'cat-ug',
              category: {
                id: 'cat-ug',
                academicQuestions: [
                  { id: 'q-1', level: 'tenth', label: '10th Board', answerType: 'text', isRequired: true, isActive: true },
                ],
              },
            },
          },
        ],
      }),
    },
    enrollment: {
      update: async (args) => {
        lastUpdatePayload = args;
        return { id: args.where.id, academicAnswers: args.data.academicAnswers };
      },
    },
  });

  try {
    // branch_manager -> 403
    const bmRes = await invokeHandler(updateStudentAcademicAnswers, {
      user: { id: 'bm-1', role: 'branch_manager', organizationId: 'org-1' },
      params: { id: 'stu-1' },
      body: { academicAnswers: [{ questionId: 'q-1', value: 'CBSE' }] },
    });
    assert.equal(bmRes.statusCode, 403);

    // finance_admin -> 403
    const finRes = await invokeHandler(updateStudentAcademicAnswers, {
      user: { id: 'fin-1', role: 'finance_admin', organizationId: 'org-1' },
      params: { id: 'stu-1' },
      body: { academicAnswers: [{ questionId: 'q-1', value: 'CBSE' }] },
    });
    assert.equal(finRes.statusCode, 403);

    // org_admin -> 200 and updates ONLY academicAnswers
    const orgRes = await invokeHandler(updateStudentAcademicAnswers, {
      user: { id: 'org-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'stu-1' },
      body: { academicAnswers: [{ questionId: 'q-1', value: 'CBSE' }] },
    });
    assert.equal(orgRes.statusCode, 200);
    assert.deepEqual(Object.keys(lastUpdatePayload.data), ['academicAnswers']);
    assert.equal(lastUpdatePayload.data.academicAnswers[0].value, 'CBSE');

    // ops_admin -> 200
    const opsRes = await invokeHandler(updateStudentAcademicAnswers, {
      user: { id: 'ops-1', role: 'ops_admin', organizationId: 'org-1' },
      params: { id: 'stu-1' },
      body: { academicAnswers: [{ questionId: 'q-1', value: 'ICSE' }] },
    });
    assert.equal(opsRes.statusCode, 200);
    assert.equal(opsRes.body.data.academicAnswers[0].value, 'ICSE');
  } finally {
    restore();
  }
});

test('GET /students/academic-answers-missing returns a student only when a required question is unanswered', async () => {
  const questions = [
    { id: 'q-req', level: 'tenth', label: '10th Board', answerType: 'text', isRequired: true, isActive: true },
    { id: 'q-opt', level: 'degree', label: 'Prior Degree', answerType: 'text', isRequired: false, isActive: true },
  ];

  let storedAnswers = [];
  const restore = patchPrisma({
    enrollment: {
      findMany: async () => [
        {
          id: 'enr-1',
          studentId: 'stu-1',
          studentName: 'SMU TEST',
          studentEmail: 'smu@test.example',
          studentPhone: '9999999999',
          enrollmentNumber: 'ENR-1',
          status: 'pending_doc_review',
          academicAnswers: storedAnswers,
          createdAt: new Date(),
          student: { id: 'stu-1', enrollmentNo: 'ENR-1' },
          studyCenter: { id: 'sc-1', name: 'Online Test', code: 'OT' },
          session: { id: 's-1', name: '2026' },
          program: {
            id: 'p-1',
            name: 'BBA',
            code: 'BBA',
            category: { id: 'cat-ug', name: 'UG', code: 'UG', academicQuestions: questions },
          },
        },
      ],
    },
  });

  try {
    // Unanswered required question -> appears in missing list
    const before = await invokeHandler(getAcademicAnswersMissing, {
      user: { id: 'admin-1', role: 'org_admin', organizationId: 'org-1' },
      query: {},
    });
    assert.equal(before.statusCode, 200);
    assert.equal(before.body.count, 1);
    assert.equal(before.body.data[0].studentName, 'SMU TEST');
    assert.deepEqual(before.body.data[0].missingQuestions.map((q) => q.label), ['10th Board']);

    // Once required question is answered (optional still empty) -> disappears from list
    storedAnswers = [{ questionId: 'q-req', level: 'tenth', label: '10th Board', answerType: 'text', value: 'CBSE' }];
    const after = await invokeHandler(getAcademicAnswersMissing, {
      user: { id: 'admin-1', role: 'org_admin', organizationId: 'org-1' },
      query: {},
    });
    assert.equal(after.statusCode, 200);
    assert.equal(after.body.count, 0);
  } finally {
    restore();
  }
});

test('Defect 5: renaming a requirement preserves matching via requirementId, and falls back to name only when requirementId is null', async () => {
  // 1. Direct unit test: renamed requirement still matches by stable requirementId
  const docsWithId = [
    { name: 'tenth-scan.pdf', reqName: '10th Marksheet (Old Name)', url: '/uploads/10th.pdf', requirementId: 'req-10th' },
  ];
  const matchedAfterRename = matchDocumentByRequirementIdFirst(docsWithId, {
    id: 'req-10th',
    name: 'Class X Certificate (Renamed)',
  });
  assert.ok(matchedAfterRename);
  assert.equal(matchedAfterRename.url, '/uploads/10th.pdf');

  // 2. Legacy null requirementId falls back to name
  const legacyDocs = [
    { name: '12th.pdf', reqName: '12th Marksheet', url: '/uploads/12th.pdf', requirementId: null },
  ];
  const matchedLegacy = matchDocumentByRequirementIdFirst(legacyDocs, {
    id: 'req-12th',
    name: '12th Marksheet',
  });
  assert.ok(matchedLegacy);
  assert.equal(matchedLegacy.url, '/uploads/12th.pdf');

  // 3. Controller integration: getEnrollmentDocuments recognizes renamed requirement via Enrollment.documents.requirementId
  const restore = patchPrisma({
    enrollment: {
      findFirst: async () => ({
        id: 'enr-1',
        studyCenterId: 'sc-1',
        programId: 'prog-1',
        documents: docsWithId,
        program: {
          id: 'prog-1',
          name: 'BBA',
          category: {
            id: 'cat-ug',
            name: 'UG',
            code: 'UG',
            enforceBlock: true,
            requirements: [
              { id: 'req-10th', name: 'Class X Certificate (Renamed)', kind: 'upload', isRequired: true, allowedTypes: ['pdf'], maxSizeMb: 5, formFields: [], sortOrder: 1 },
            ],
          },
        },
        enrollmentDocuments: [],
      }),
    },
  });

  try {
    const res = await invokeHandler(getEnrollmentDocuments, {
      user: { id: 'admin-1', role: 'org_admin', organizationId: 'org-1' },
      params: { id: 'enr-1' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.items[0].status, 'uploaded');
    assert.equal(res.body.data.items[0].fileUrl, '/uploads/10th.pdf');
    assert.equal(res.body.data.summary.missingRequired, 0);
  } finally {
    restore();
  }
});

test('Static JSX import guard for new Academic Questions client panels', () => {
  const clientFiles = [
    '../../client/src/components/panels/AcademicAnswersEditDialog.tsx',
    '../../client/src/components/panels/AcademicDetailsMissingPanel.tsx',
    '../../client/src/components/panels/DocumentRequirementsPanel.tsx',
    '../../client/src/components/panels/EnrollStudentPanel.tsx',
    '../../client/src/components/panels/StudentsPanel.tsx',
  ];

  for (const relPath of clientFiles) {
    const absPath = path.resolve(__dirname, relPath);
    const src = fs.readFileSync(absPath, 'utf8');
    const sf = ts.createSourceFile(absPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

    const declared = new Set();
    const used = new Set();

    function collectDecls(node) {
      if (ts.isImportClause(node)) {
        if (node.name) declared.add(node.name.text);
        if (node.namedBindings) {
          if (ts.isNamespaceImport(node.namedBindings)) {
            declared.add(node.namedBindings.name.text);
          } else if (ts.isNamedImports(node.namedBindings)) {
            for (const el of node.namedBindings.elements) declared.add(el.name.text);
          }
        }
      } else if (ts.isFunctionDeclaration(node) && node.name) {
        declared.add(node.name.text);
      } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        declared.add(node.name.text);
      }
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName;
        if (ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text)) {
          used.add(tag.text);
        } else if (ts.isPropertyAccessExpression(tag)) {
          let root = tag;
          while (ts.isPropertyAccessExpression(root)) root = root.expression;
          if (ts.isIdentifier(root) && /^[A-Z]/.test(root.text)) used.add(root.text);
        }
      }
      ts.forEachChild(node, collectDecls);
    }
    collectDecls(sf);

    for (const tag of used) {
      assert.ok(declared.has(tag), `${relPath}: JSX tag <${tag}> is not imported or declared`);
    }
  }
});
