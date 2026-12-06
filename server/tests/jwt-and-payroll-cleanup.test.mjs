import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  createUploadSignature,
  verifyUploadSignature,
} from '../dist/controllers/uploadController.js';
import { getJwtSecret } from '../dist/utils/jwt.js';
import {
  isPayrollFinanceApprover,
  getPayrollAllowedEmails,
} from '../dist/middleware/auth.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('Upload signing uses JWT_SECRET (no fallback) and verifies valid signatures while rejecting tampered/expired ones', () => {
  const prevSecret = process.env.JWT_SECRET;
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'synthetic-upload-signing-secret-that-is-at-least-48-chars-long';

    const futureExp = Math.floor(Date.now() / 1000) + 300;
    const sig = createUploadSignature('doc-123.pdf', futureExp);
    assert.ok(typeof sig === 'string' && sig.length === 64, 'HMAC-SHA256 hex signature expected');
    assert.equal(verifyUploadSignature('doc-123.pdf', sig, String(futureExp)), true);
    assert.equal(verifyUploadSignature('other.pdf', sig, String(futureExp)), false);
    assert.equal(verifyUploadSignature('doc-123.pdf', '0'.repeat(64), String(futureExp)), false);

    const pastExp = Math.floor(Date.now() / 1000) - 10;
    const expiredSig = createUploadSignature('doc-123.pdf', pastExp);
    assert.equal(verifyUploadSignature('doc-123.pdf', expiredSig, String(pastExp)), false);

    // Missing or weak JWT_SECRET still refused in production
    delete process.env.JWT_SECRET;
    assert.throws(() => getJwtSecret(), /JWT_SECRET/i);
    assert.throws(() => createUploadSignature('doc-123.pdf', futureExp), /JWT_SECRET/i);
    process.env.JWT_SECRET = 'short';
    assert.throws(() => getJwtSecret(), /JWT_SECRET/i);
    assert.throws(() => createUploadSignature('doc-123.pdf', futureExp), /JWT_SECRET/i);
  } finally {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

test('get-token.mjs is absent and uploadController uses getJwtSecret() with zero fallback', () => {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'get-token.mjs')), false, 'get-token.mjs must be deleted');
  const uploadCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/uploadController.ts'),
    'utf8'
  );
  assert.ok(uploadCtrl.includes('getJwtSecret()'), 'uploadController must use getJwtSecret()');
  assert.ok(!uploadCtrl.includes("|| 'secret'"), 'uploadController must not have a hardcoded secret fallback');
});

test('isPayrollFinanceApprover: PAYROLL_ALLOWED_USERS is the sole source (case-insensitive, fail-closed when unset)', () => {
  const prev = process.env.PAYROLL_ALLOWED_USERS;
  const legacyName1 = ['Sha', 'ju'].join('');
  const legacyName2 = ['Pra', 'mod'].join('');

  try {
    // Unset -> fail closed: nobody is an approver, including synthetic users with legacy names
    delete process.env.PAYROLL_ALLOWED_USERS;
    assert.deepEqual(getPayrollAllowedEmails(), []);
    assert.equal(isPayrollFinanceApprover({ email: 'approver@example.test', name: 'Finance Lead' }), false);
    assert.equal(isPayrollFinanceApprover({ email: 'someone1@example.test', name: legacyName1 }), false);
    assert.equal(isPayrollFinanceApprover({ email: 'someone2@example.test', name: legacyName2 }), false);

    // Empty / whitespace -> fail closed
    process.env.PAYROLL_ALLOWED_USERS = '   ,  ';
    assert.equal(isPayrollFinanceApprover({ email: 'approver@example.test', name: legacyName1 }), false);

    // Configured -> matches email case-insensitively only
    process.env.PAYROLL_ALLOWED_USERS = 'approver1@example.test, Approver2@Example.Test';
    assert.equal(isPayrollFinanceApprover({ email: 'approver1@example.test', name: 'Alice' }), true);
    assert.equal(isPayrollFinanceApprover({ email: 'APPROVER1@EXAMPLE.TEST', name: 'Alice' }), true);
    assert.equal(isPayrollFinanceApprover({ email: 'approver2@example.test', name: 'Bob' }), true);
    assert.equal(isPayrollFinanceApprover({ email: 'other@example.test', name: legacyName1 }), false);
    assert.equal(isPayrollFinanceApprover({ email: 'other@example.test', name: legacyName2 }), false);
    assert.equal(isPayrollFinanceApprover(null), false);
  } finally {
    if (prev === undefined) delete process.env.PAYROLL_ALLOWED_USERS;
    else process.env.PAYROLL_ALLOWED_USERS = prev;
  }
});

test('server.ts logs a startup warning when PAYROLL_ALLOWED_USERS is unset', () => {
  const srv = fs.readFileSync(path.join(ROOT_DIR, 'server/src/server.ts'), 'utf8');
  assert.ok(srv.includes('payroll_approvers_unset'), 'server.ts must log startup warning when PAYROLL_ALLOWED_USERS is unset');
});
