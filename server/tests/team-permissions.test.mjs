import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  TEAM_SECTIONS,
  isSubAdminRole,
  normalizeJsonStringList,
  isSectionPermitted,
  narrowBranchIds,
} from '../dist/utils/teamPermissions.js';
import { isBranchScopedUser, intersectAllowedIds } from '../dist/utils/branchScope.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('TeamPermissions: pure helpers enforce narrow-only branch intersection and section checks', () => {
  assert.equal(isSubAdminRole('hr_sub_admin'), true);
  assert.equal(isSubAdminRole('finance_sub_admin'), true);
  assert.equal(isSubAdminRole('hr_admin'), false);
  assert.equal(isSubAdminRole('finance_admin'), false);
  assert.equal(isSubAdminRole('org_admin'), false);

  // normalizeJsonStringList
  assert.equal(normalizeJsonStringList(null), null);
  assert.equal(normalizeJsonStringList(undefined), null);
  assert.equal(normalizeJsonStringList(['*']), null);
  assert.deepEqual(normalizeJsonStringList(['branch-a', 'branch-a', ' branch-b ']), ['branch-a', 'branch-b']);
  assert.deepEqual(normalizeJsonStringList([]), []);

  // narrowBranchIds: narrow-only, never widens
  assert.deepEqual(narrowBranchIds(null, ['branch-a']), ['branch-a']);
  assert.deepEqual(narrowBranchIds('branch-a', ['branch-a', 'branch-b']), ['branch-a']);
  assert.deepEqual(narrowBranchIds('branch-a', ['branch-b']), []);
  assert.deepEqual(narrowBranchIds('branch-a', null), ['branch-a']);
  assert.equal(narrowBranchIds(null, null), null);

  // Brand-new branch created later is not in saved allowedBranchIds
  const savedAllowed = ['branch-a'];
  assert.deepEqual(intersectAllowedIds('branch-new-c', savedAllowed), []);

  // Section checks
  assert.equal(isSectionPermitted(null, 'leaves'), true);
  assert.equal(isSectionPermitted(['leaves', 'attendance'], 'leaves'), true);
  assert.equal(isSectionPermitted(['leaves', 'attendance'], 'payroll'), false);
  assert.equal(isSectionPermitted([], 'leaves'), false);

  // Main Office & global roles remain unscoped
  assert.equal(isBranchScopedUser({ role: 'hr_admin', branchId: null }), false);
  assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: null }), false);
  assert.equal(isBranchScopedUser({ role: 'org_admin', branchId: 'branch-a' }), false);
  assert.equal(isBranchScopedUser({ role: 'ceo', branchId: 'branch-a' }), false);
});

test('TeamPermissions migration is strictly additive and defines required columns', () => {
  const sql = fs.readFileSync(
    path.join(ROOT_DIR, 'server/prisma/migrations/20261206120000_add_team_permissions/migration.sql'),
    'utf8'
  );
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS "team_permissions"'), 'must create team_permissions table');
  for (const col of ['"org_id"', '"admin_user_id"', '"sub_admin_user_id"', '"allowed_branch_ids"', '"allowed_sections"']) {
    assert.ok(sql.includes(col), `migration must define column ${col}`);
  }
  assert.ok(!/\b(DROP|TRUNCATE|DELETE\s+FROM)\b/i.test(sql), 'migration must be strictly additive (no DROP/TRUNCATE/DELETE FROM)');
});

test('TeamPermissions routes and UI are restricted to hr_admin and finance_admin with no hardcoded branches', () => {
  const routesSrc = fs.readFileSync(path.join(ROOT_DIR, 'server/src/routes/teamPermissionRoutes.ts'), 'utf8');
  assert.ok(routesSrc.includes("req.user?.role !== 'hr_admin' && req.user?.role !== 'finance_admin'"), 'routes must restrict management strictly to hr_admin and finance_admin');

  const ctrlSrc = fs.readFileSync(path.join(ROOT_DIR, 'server/src/controllers/teamPermissionController.ts'), 'utf8');
  assert.ok(ctrlSrc.includes('prisma.branch.findMany'), 'branches must always be resolved dynamically from database');
  assert.ok(ctrlSrc.includes('target.role !== ctx.subAdminRole'), 'admins can only manage sub-admins on their own team');

  const hrDash = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernHRDashboard.tsx'), 'utf8');
  assert.ok(hrDash.includes("user?.role === 'hr_admin'"), 'HR Team Permissions screen must only be reachable by hr_admin');

  const finDash = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernFinanceDashboard.tsx'), 'utf8');
  assert.ok(finDash.includes("user?.role === 'finance_admin'"), 'Finance Team Permissions screen must only be reachable by finance_admin');

  assert.ok(TEAM_SECTIONS.hr.length > 0 && TEAM_SECTIONS.finance.length > 0);
});
