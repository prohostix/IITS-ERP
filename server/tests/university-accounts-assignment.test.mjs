import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-university-accounts-assignment-32chars';

const { default: prisma } = await import('../dist/lib/prisma.js');
const { default: financeRoutes } = await import('../dist/routes/financeRoutes.js');

const ORG_A = 'org-a-test';
const ORG_B = 'org-b-test';

const USERS = {
  finAdminA: { id: 'u-fin-admin-a', name: 'Finance Admin A', email: 'finadmin@orga.test', role: 'finance_admin', designation: 'Finance Admin', status: 'active', organizationId: ORG_A },
  finSubA: { id: 'u-fin-sub-a', name: 'Finance Sub A', email: 'finsub@orga.test', role: 'finance_sub_admin', designation: 'Accounts Executive', status: 'active', organizationId: ORG_A, permissions: ['university-accounts-assignments'] },
  staffOneA: { id: 'u-staff-1-a', name: 'Accounts Officer One', email: 'officer1@orga.test', role: 'finance_sub_admin', designation: 'Senior Accountant', status: 'active', organizationId: ORG_A },
  inactiveFinAdminA: { id: 'u-inactive-fin-admin-a', name: 'Former Finance Admin', email: 'formerfinadmin@orga.test', role: 'finance_admin', designation: 'Finance Admin', status: 'inactive', organizationId: ORG_A },
  inactiveFinSubA: { id: 'u-inactive-fin-sub-a', name: 'Resigned Finance Sub', email: 'resignedfinsub@orga.test', role: 'finance_sub_admin', designation: 'Accountant', status: 'resigned', organizationId: ORG_A },
  employeeA: { id: 'u-employee-a', name: 'General Employee', email: 'emp@orga.test', role: 'employee', designation: 'Executive', status: 'active', organizationId: ORG_A },
  salesAdminA: { id: 'u-sales-a', name: 'Sales Admin A', email: 'sales@orga.test', role: 'sales_admin', designation: 'Sales Admin', status: 'active', organizationId: ORG_A },
  centerAdminA: { id: 'u-center-a', name: 'Center Login', email: 'center@orga.test', role: 'center_admin', designation: 'Center Admin', status: 'active', organizationId: ORG_A },
  ceoA: { id: 'u-ceo-a', name: 'CEO A', email: 'ceo@orga.test', role: 'ceo', designation: 'CEO', status: 'active', organizationId: ORG_A },
  opsA: { id: 'u-ops-a', name: 'Ops Admin A', email: 'ops@orga.test', role: 'ops_admin', designation: 'Ops Admin', status: 'active', organizationId: ORG_A },
  finAdminB: { id: 'u-fin-admin-b', name: 'Other Org Finance Admin', email: 'finadmin@orgb.test', role: 'finance_admin', designation: 'Finance Admin', status: 'active', organizationId: ORG_B },
  finSubB: { id: 'u-fin-sub-b', name: 'Other Org Finance Sub', email: 'finsub@orgb.test', role: 'finance_sub_admin', designation: 'Accountant', status: 'active', organizationId: ORG_B },
};

const makeFreshStore = () => ({
  universities: [
    { id: 'uni-1', organizationId: ORG_A, name: 'Bharathiar University', code: 'BU-ODL', category: 'team_lease', status: 'active', accountHandlerId: null, accountHandlerTeamLabel: null },
    { id: 'uni-2', organizationId: ORG_A, name: 'JAIN ODL', code: 'JAIN-ODL', category: 'direct_iits', status: 'active', accountHandlerId: null, accountHandlerTeamLabel: null },
    { id: 'uni-b1', organizationId: ORG_B, name: 'Other Org University', code: 'OOU-01', category: 'premium', status: 'active', accountHandlerId: null, accountHandlerTeamLabel: null },
  ],
});

const allUsersList = Object.values(USERS);

function attachHandler(uni) {
  const handler = uni.accountHandlerId ? allUsersList.find((u) => u.id === uni.accountHandlerId) || null : null;
  return {
    id: uni.id,
    name: uni.name,
    code: uni.code,
    category: uni.category,
    status: uni.status,
    accountHandlerId: uni.accountHandlerId,
    accountHandlerTeamLabel: uni.accountHandlerTeamLabel,
    accountHandler: handler
      ? {
          id: handler.id,
          name: handler.name,
          email: handler.email,
          role: handler.role,
          designation: handler.designation,
          status: handler.status,
          organizationId: handler.organizationId,
        }
      : null,
  };
}

function tokenFor(user) {
  return jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

test('University Accounts Assignment: assign, reassign, team label, clear, role guards, and cross-org rejection', async () => {
  const store = makeFreshStore();

  const origUserFindUnique = prisma.user.findUnique;
  const origUserFindFirst = prisma.user.findFirst;
  const origUserFindMany = prisma.user.findMany;
  const origUniFindMany = prisma.university.findMany;
  const origUniFindFirst = prisma.university.findFirst;
  const origUniUpdate = prisma.university.update;

  prisma.user.findUnique = async ({ where }) => allUsersList.find((u) => u.id === where.id) || null;
  const matchesUserWhere = (u, where) => {
    if (where.id && u.id !== where.id) return false;
    if (where.organizationId && u.organizationId !== where.organizationId) return false;
    if (where.status && u.status !== where.status) return false;
    if (where.role?.in && !where.role.in.includes(u.role)) return false;
    if (where.role?.notIn && where.role.notIn.includes(u.role)) return false;
    return true;
  };
  prisma.user.findFirst = async ({ where }) => allUsersList.find((u) => matchesUserWhere(u, where)) || null;
  prisma.user.findMany = async ({ where }) => allUsersList.filter((u) => matchesUserWhere(u, where));
  prisma.university.findMany = async ({ where }) =>
    store.universities
      .filter((u) => (!where.organizationId || u.organizationId === where.organizationId))
      .map(attachHandler);
  prisma.university.findFirst = async ({ where }) =>
    store.universities.find(
      (u) => u.id === where.id && (!where.organizationId || u.organizationId === where.organizationId)
    ) || null;
  prisma.university.update = async ({ where, data }) => {
    const target = store.universities.find((u) => u.id === where.id);
    assert.ok(target, 'Expected university to exist');
    if ('accountHandlerId' in data) target.accountHandlerId = data.accountHandlerId;
    if ('accountHandlerTeamLabel' in data) target.accountHandlerTeamLabel = data.accountHandlerTeamLabel;
    return attachHandler(target);
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/finance', financeRoutes);

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/v1/finance`;

  const req = async (method, urlPath, user, body) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${tokenFor(user)}`,
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  };

  try {
    // 1. Initial list for Finance Admin A: org-scoped (2 universities, not Org B's), both unassigned (including JAIN ODL)
    const initList = await req('GET', '/university-accounts-assignments', USERS.finAdminA);
    assert.equal(initList.status, 200);
    assert.equal(initList.json.canEdit, true);
    assert.deepEqual(initList.json.counts, { total: 2, staffAssigned: 0, teamLabelOnly: 0, unassigned: 2 });
    assert.ok(initList.json.data.every((u) => u.id !== 'uni-b1'));

    // 2. Staff lookup returns ONLY active finance_admin and finance_sub_admin in the same org
    const staffList = await req('GET', '/university-accounts-assignments/staff', USERS.finAdminA);
    assert.equal(staffList.status, 200);
    const staffIds = staffList.json.data.map((u) => u.id).sort();
    assert.deepEqual(
      staffIds,
      [USERS.finAdminA.id, USERS.finSubA.id, USERS.staffOneA.id].sort(),
      'Dropdown must include only active finance_admin and finance_sub_admin in the same org'
    );
    // Explicitly verify excluded categories
    for (const excluded of [
      USERS.inactiveFinAdminA,
      USERS.inactiveFinSubA,
      USERS.employeeA,
      USERS.salesAdminA,
      USERS.centerAdminA,
      USERS.ceoA,
      USERS.opsA,
      USERS.finAdminB,
      USERS.finSubB,
    ]) {
      assert.ok(!staffIds.includes(excluded.id), `Expected ${excluded.id} (${excluded.role}/${excluded.status}) to be excluded`);
    }

    // 3. Assign active finance_sub_admin as Finance Admin
    const assignSubRes = await req('PUT', '/university-accounts-assignments/uni-1', USERS.finAdminA, {
      mode: 'staff',
      handlerUserId: USERS.staffOneA.id,
    });
    assert.equal(assignSubRes.status, 200);
    assert.equal(assignSubRes.json.data.accountHandlerId, USERS.staffOneA.id);
    assert.equal(assignSubRes.json.data.accountHandlerTeamLabel, null);
    assert.equal(assignSubRes.json.data.accountHandlerEligible, true);
    assert.equal(assignSubRes.json.data.accountHandler.organizationId, undefined);

    // 4. Reassign to active finance_admin in the same org
    const assignAdminRes = await req('PUT', '/university-accounts-assignments/uni-1', USERS.finAdminA, {
      mode: 'staff',
      handlerUserId: USERS.finAdminA.id,
    });
    assert.equal(assignAdminRes.status, 200);
    assert.equal(assignAdminRes.json.data.accountHandlerId, USERS.finAdminA.id);
    assert.equal(assignAdminRes.json.data.accountHandlerTeamLabel, null);
    assert.equal(assignAdminRes.json.data.accountHandlerEligible, true);

    // 5. Existing assignment whose handler is no longer eligible stays visible and is flagged
    store.universities[1].accountHandlerId = USERS.inactiveFinSubA.id;
    const withLegacyIneligible = await req('GET', '/university-accounts-assignments', USERS.finAdminA);
    assert.equal(withLegacyIneligible.status, 200);
    const legacyRow = withLegacyIneligible.json.data.find((u) => u.id === 'uni-2');
    assert.equal(legacyRow.accountHandlerId, USERS.inactiveFinSubA.id);
    assert.equal(legacyRow.accountHandler.name, USERS.inactiveFinSubA.name);
    assert.equal(legacyRow.accountHandlerEligible, false);
    assert.equal(legacyRow.accountHandler.organizationId, undefined);

    // Also verify non-Finance legacy assignment stays visible and flagged without clearing
    store.universities[1].accountHandlerId = USERS.employeeA.id;
    const withNonFinanceLegacy = await req('GET', '/university-accounts-assignments', USERS.finAdminA);
    const nonFinLegacyRow = withNonFinanceLegacy.json.data.find((u) => u.id === 'uni-2');
    assert.equal(nonFinLegacyRow.accountHandlerId, USERS.employeeA.id);
    assert.equal(nonFinLegacyRow.accountHandlerEligible, false);
    // Reset uni-2 back to unassigned for subsequent count checks
    store.universities[1].accountHandlerId = null;

    // 6. Switch to a team label -> replaces staff handler with null
    const labelRes = await req('PUT', '/university-accounts-assignments/uni-1', USERS.finAdminA, {
      mode: 'team_label',
      teamLabel: 'South Accounts Desk',
    });
    assert.equal(labelRes.status, 200);
    assert.equal(labelRes.json.data.accountHandlerId, null);
    assert.equal(labelRes.json.data.accountHandlerTeamLabel, 'South Accounts Desk');
    assert.equal(labelRes.json.data.accountHandlerEligible, null);

    const midList = await req('GET', '/university-accounts-assignments', USERS.finAdminA);
    assert.deepEqual(midList.json.counts, { total: 2, staffAssigned: 0, teamLabelOnly: 1, unassigned: 1 });

    // 7. Clear handler -> removes both, JAIN ODL remains unassigned
    const clearRes = await req('PUT', '/university-accounts-assignments/uni-1', USERS.finAdminA, {
      mode: 'clear',
    });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.json.data.accountHandlerId, null);
    assert.equal(clearRes.json.data.accountHandlerTeamLabel, null);
    assert.equal(clearRes.json.data.accountHandlerEligible, null);

    const afterClear = await req('GET', '/university-accounts-assignments', USERS.finAdminA);
    assert.deepEqual(afterClear.json.counts, { total: 2, staffAssigned: 0, teamLabelOnly: 0, unassigned: 2 });

    // 8. Unauthorized roles cannot edit directly (even finance_sub_admin with dynamic permission or CEO)
    for (const actor of [USERS.finSubA, USERS.ceoA, USERS.opsA, USERS.employeeA]) {
      const denied = await req('PUT', '/university-accounts-assignments/uni-1', actor, {
        mode: 'team_label',
        teamLabel: 'Should Fail',
      });
      assert.equal(denied.status, 403, `Expected 403 for role ${actor.role}`);
    }

    // Finance sub-admin can view read-only (canEdit: false), while ops_admin cannot read
    const subRead = await req('GET', '/university-accounts-assignments', USERS.finSubA);
    assert.equal(subRead.status, 200);
    assert.equal(subRead.json.canEdit, false);

    const opsRead = await req('GET', '/university-accounts-assignments', USERS.opsA);
    assert.equal(opsRead.status, 403);
    const opsStaffRead = await req('GET', '/university-accounts-assignments/staff', USERS.opsA);
    assert.equal(opsStaffRead.status, 403);

    // 9. Cross-organization university and ineligible handler save rejections (even when sent directly)
    const crossOrgUni = await req('PUT', '/university-accounts-assignments/uni-b1', USERS.finAdminA, {
      mode: 'team_label',
      teamLabel: 'Cross Org Attempt',
    });
    assert.equal(crossOrgUni.status, 404);

    for (const ineligibleTarget of [
      USERS.inactiveFinAdminA,
      USERS.inactiveFinSubA,
      USERS.employeeA,
      USERS.salesAdminA,
      USERS.opsA,
      USERS.ceoA,
      USERS.centerAdminA,
      USERS.finAdminB,
      USERS.finSubB,
    ]) {
      const rejected = await req('PUT', '/university-accounts-assignments/uni-1', USERS.finAdminA, {
        mode: 'staff',
        handlerUserId: ineligibleTarget.id,
      });
      assert.equal(
        rejected.status,
        400,
        `Expected 400 when saving ineligible handler ${ineligibleTarget.id} (${ineligibleTarget.role}/${ineligibleTarget.status}/${ineligibleTarget.organizationId})`
      );
    }
  } finally {
    server.close();
    prisma.user.findUnique = origUserFindUnique;
    prisma.user.findFirst = origUserFindFirst;
    prisma.user.findMany = origUserFindMany;
    prisma.university.findMany = origUniFindMany;
    prisma.university.findFirst = origUniFindFirst;
    prisma.university.update = origUniUpdate;
  }
});

test('Migration 20261213180000_add_university_account_handler is strictly additive', () => {
  const sql = fs.readFileSync(
    path.resolve('prisma/migrations/20261213180000_add_university_account_handler/migration.sql'),
    'utf8'
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "accountHandlerId"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "accountHandlerTeamLabel"/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "University_accountHandlerId_idx"/);
  assert.match(sql, /FOREIGN KEY \("accountHandlerId"\) REFERENCES "User"\("id"\)/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|INSERT|UPDATE\s+"|DELETE\s+FROM)\b/i);
});
