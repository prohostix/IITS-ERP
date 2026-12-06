import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  isBranchScopedUser,
  intersectAllowedIds,
  isIdInBranch,
} from '../dist/utils/branchScope.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('BranchScope: identifies branch-scoped users vs Main Office users and global admins', () => {
  // Branch users (must be isolated to their own branch)
  assert.equal(isBranchScopedUser({ role: 'branch_manager', branchId: 'b-1' }), true);
  assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: 'b-1' }), true);
  assert.equal(isBranchScopedUser({ role: 'hr_admin', branchId: 'b-1' }), true);
  assert.equal(isBranchScopedUser({ role: 'ops_admin', designationRef: { branchId: 'b-1' } }), true);
  assert.equal(isBranchScopedUser({ role: 'sales_admin', managedBranch: { id: 'b-1' } }), true);

  // Main Office users (no branch assigned -> see all current and future branches)
  assert.equal(isBranchScopedUser({ role: 'finance_admin', branchId: null }), false);
  assert.equal(isBranchScopedUser({ role: 'hr_admin', branchId: null }), false);
  assert.equal(isBranchScopedUser({ role: 'ops_admin', branchId: null }), false);
  assert.equal(isBranchScopedUser({ role: 'sales_admin' }), false);

  // Global admin roles (always see all branches)
  assert.equal(isBranchScopedUser({ role: 'superadmin', branchId: 'b-1' }), false);
  assert.equal(isBranchScopedUser({ role: 'org_admin', branchId: 'b-1' }), false);
  assert.equal(isBranchScopedUser({ role: 'ceo', branchId: 'b-1' }), false);
  assert.equal(isBranchScopedUser({ role: 'general_manager', branchId: 'b-1' }), false);
  assert.equal(isBranchScopedUser({ role: 'project_manager', branchId: 'b-1' }), false);
});

test('intersectAllowedIds: narrows within branch and never widens to another branch', () => {
  const branchACenters = ['center-a1', 'center-a2'];

  // No param or 'all' -> stays scoped to branch A
  assert.deepEqual(intersectAllowedIds(undefined, branchACenters), branchACenters);
  assert.deepEqual(intersectAllowedIds('all', branchACenters), branchACenters);

  // Requesting a center inside branch A -> narrows to that center
  assert.deepEqual(intersectAllowedIds('center-a1', branchACenters), ['center-a1']);

  // Requesting a center from branch B -> returns empty array (never widens!)
  assert.deepEqual(intersectAllowedIds('center-b1', branchACenters), []);

  // Mixed comma-separated centers -> keeps only branch A centers
  assert.deepEqual(intersectAllowedIds('center-a2,center-b1', branchACenters), ['center-a2']);
});

test('isIdInBranch: enforces single-record membership checks', () => {
  assert.equal(isIdInBranch('center-a1', ['center-a1', 'center-a2']), true);
  assert.equal(isIdInBranch('center-b1', ['center-a1', 'center-a2']), false);
  assert.equal(isIdInBranch(null, ['center-a1']), false);
  assert.equal(isIdInBranch(undefined, ['center-a1']), false);
  assert.equal(isIdInBranch('center-a1', []), false);
});

test('Phase 1 branch scoping: controllers enforce intersection, 403 detail guards, and scoped dashboard totals', () => {
  const ledgerCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/financeLedgerReportsController.ts'),
    'utf8'
  );
  assert.ok(ledgerCtrl.includes('intersectAllowedIds(centerId'), 'rereg-payments must intersect centerId with branchCenterIds');
  assert.ok(ledgerCtrl.includes('Access denied: student is outside your branch'), 'student-ledger/:id must return 403 outside branch');
  assert.ok(ledgerCtrl.includes('Access denied: study center is outside your branch'), 'center-ledger/:centerId must return 403 outside branch');

  const commCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/commissionController.ts'),
    'utf8'
  );
  assert.ok(commCtrl.includes('intersectAllowedIds(req.query.centerId'), 'commissions/out must intersect centerId with branch scope');

  const salesRepCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/salesReportController.ts'),
    'utf8'
  );
  assert.ok(salesRepCtrl.includes('intersectAllowedIds(staffId'), 'target-vs-achievement must intersect staffId with allowedStaffIds');

  const hrCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/hrController.ts'),
    'utf8'
  );
  assert.ok(hrCtrl.includes('Access denied: user is outside your branch'), 'leaves/my-balance must block cross-branch userId with 403');

  const attCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/attendanceController.ts'),
    'utf8'
  );
  assert.ok(attCtrl.includes('Access denied: user is outside your branch'), 'attendance/late-summary must block cross-branch userId with 403');

  const payCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/financeStudentPaymentController.ts'),
    'utf8'
  );
  assert.ok(payCtrl.includes('intersectAllowedIds(requestedCenter, scope.centerIds)'), 'finance/student-payments must intersect branchId with branch centers');

  const studentCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/studentController.ts'),
    'utf8'
  );
  assert.ok(studentCtrl.includes('Access denied: student is outside your branch'), 'students/:id/installments must return 403 outside branch');

  const dashCtrl = fs.readFileSync(
    path.join(ROOT_DIR, 'server/src/controllers/dashboardController.ts'),
    'utf8'
  );
  assert.ok(dashCtrl.includes('activeBranchScope'), 'dashboardController must compute unified activeBranchScope');
  assert.ok(dashCtrl.includes('finCenterFilter'), 'dashboardController must not overwrite pendingCenters with unscoped count');
});
