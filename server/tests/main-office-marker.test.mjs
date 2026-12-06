import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  isBranchScopedUser,
  isMainOfficeFailClosedEnabled,
  hasResolvedBranch,
} from '../dist/utils/branchScope.js';
import { narrowBranchIds } from '../dist/utils/teamPermissions.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('MainOffice marker: fail-closed flag OFF preserves legacy behavior; flag ON fails closed without marker', () => {
  const prev = process.env.MAIN_OFFICE_FAIL_CLOSED;
  try {
    // Flag unset / false -> legacy behavior (no branch => unscoped)
    delete process.env.MAIN_OFFICE_FAIL_CLOSED;
    assert.equal(isMainOfficeFailClosedEnabled(), false);
    assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: null, isMainOffice: false }), false);
    assert.equal(isBranchScopedUser({ role: 'hr_admin', branchId: null, isMainOffice: false }), false);

    process.env.MAIN_OFFICE_FAIL_CLOSED = 'false';
    assert.equal(isMainOfficeFailClosedEnabled(), false);
    assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: null, isMainOffice: false }), false);

    // Flag ON -> unassigned staff without isMainOffice fail closed (isBranchScopedUser === true -> empty scope)
    process.env.MAIN_OFFICE_FAIL_CLOSED = 'true';
    assert.equal(isMainOfficeFailClosedEnabled(), true);
    assert.equal(hasResolvedBranch({ role: 'finance_admin', branchId: null }), false);
    assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: null, isMainOffice: false }), true);
    assert.equal(isBranchScopedUser({ role: 'hr_sub_admin', branchId: null, isMainOffice: false }), true);
    assert.equal(isBranchScopedUser({ role: 'employee', branchId: null }), true);

    // Marker ON -> explicit Main Office sees all current and future branches even with flag ON
    assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: null, isMainOffice: true }), false);
    assert.equal(isBranchScopedUser({ role: 'hr_admin', branchId: null, isMainOffice: true }), false);

    // Global roles unchanged with or without marker when flag ON
    for (const role of ['superadmin', 'org_admin', 'ceo', 'general_manager', 'project_manager']) {
      assert.equal(isBranchScopedUser({ role, branchId: null, isMainOffice: false }), false);
      assert.equal(isBranchScopedUser({ role, branchId: null, isMainOffice: true }), false);
      assert.equal(isBranchScopedUser({ role, branchId: 'branch-a', isMainOffice: false }), false);
    }

    // Branch-assigned users stay branch-scoped unchanged
    assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: 'branch-a', isMainOffice: false }), true);
    assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: 'branch-a', isMainOffice: true }), true);
    assert.equal(isBranchScopedUser({ role: 'ops_admin', designationRef: { branchId: 'branch-a' }, isMainOffice: false }), true);
    assert.equal(isBranchScopedUser({ role: 'branch_manager', branchId: 'branch-a', isMainOffice: false }), true);

    // Team-permissioned sub-admin still only narrows
    assert.deepEqual(narrowBranchIds('branch-a', ['branch-a', 'branch-b']), ['branch-a']);
    assert.deepEqual(narrowBranchIds(null, ['branch-a']), ['branch-a']);
  } finally {
    if (prev === undefined) delete process.env.MAIN_OFFICE_FAIL_CLOSED;
    else process.env.MAIN_OFFICE_FAIL_CLOSED = prev;
  }
});

test('MainOffice migration is strictly additive (ADD COLUMN only; no DROP, TRUNCATE, DELETE FROM, ALTER COLUMN, or RENAME)', () => {
  const sql = fs.readFileSync(
    path.join(ROOT_DIR, 'server/prisma/migrations/20261206150000_add_user_is_main_office/migration.sql'),
    'utf8'
  );
  assert.ok(
    sql.includes('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isMainOffice" BOOLEAN NOT NULL DEFAULT false;'),
    'migration must add isMainOffice boolean default false'
  );
  assert.ok(!/\b(DROP|TRUNCATE|DELETE\s+FROM|ALTER\s+COLUMN|RENAME)\b/i.test(sql), 'migration must be strictly additive');
});

test('MainOffice admin controls and audit logging are enforced in backend and UI', () => {
  const userCtrl = fs.readFileSync(path.join(ROOT_DIR, 'server/src/controllers/userController.ts'), 'utf8');
  assert.ok(userCtrl.includes("req.user.role !== 'superadmin' && req.user.role !== 'org_admin'"), 'only superadmin/org_admin can change isMainOffice');
  assert.ok(userCtrl.includes('cannot set or clear the Main Office marker on your own account'), 'self-modification of isMainOffice must be blocked');
  assert.ok(userCtrl.includes('USER_MAIN_OFFICE_GRANTED'), 'granting isMainOffice must write to AuditLog');
  assert.ok(userCtrl.includes('USER_MAIN_OFFICE_REVOKED'), 'revoking isMainOffice must write to AuditLog');

  const usersPanel = fs.readFileSync(path.join(ROOT_DIR, 'client/src/components/panels/UsersPanel.tsx'), 'utf8');
  assert.ok(usersPanel.includes('editingUser.id !== currentUser?.id'), 'UI must hide isMainOffice toggle on self');
  assert.ok(usersPanel.includes("currentUser?.role === 'superadmin' || currentUser?.role === 'org_admin'"), 'UI must restrict isMainOffice toggle to superadmin/org_admin');
});
