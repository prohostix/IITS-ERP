import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import prisma from '../dist/lib/prisma.js';
import {
  NEVER_TARGETABLE_ROLES,
  resolveActiveTeam,
  resolveTargetableUsers,
  getTeamPerformance,
  getSalesUsers,
  createTarget,
  updateTarget,
  listMyInvites,
  getMyCenters,
  getMyCenterDetail,
} from '../dist/controllers/salesController.js';
import { updateStudyCenter, bulkImportStudyCenters } from '../dist/controllers/operationsController.js';
import { studyCenterUpdateSchema } from '../dist/validation/coreSchemas.js';
import {
  filterPickerOptions,
  togglePickerSelection,
  EMPTY_BRANCH_VALUE,
  resolveBranchSelectState,
  normalizeCenterBranchForSubmit,
} from '../../client/src/lib/centerPickerFilter.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const salesControllerSrc = fs.readFileSync(
  path.resolve(__dirname, '../src/controllers/salesController.ts'),
  'utf8'
);
const targetsPanelSrc = fs.readFileSync(
  path.resolve(__dirname, '../../client/src/components/panels/TargetsPanel.tsx'),
  'utf8'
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

test('Source shapes: getSalesUsers, createTarget, and updateTarget all use resolveTargetableUsers; resolveSalesDownline removed; TargetsPanel hides None for sales_admin', () => {
  assert.doesNotMatch(salesControllerSrc, /resolveSalesDownline/);

  const getSalesUsersBlock = salesControllerSrc.slice(
    salesControllerSrc.indexOf('export const getSalesUsers'),
    salesControllerSrc.indexOf('export const getTeamMembers')
  );
  const nonGlobalTail = getSalesUsersBlock.slice(
    getSalesUsersBlock.indexOf('// Other sales roles:')
  );
  assert.match(nonGlobalTail, /resolveTargetableUsers\(req\.user,\s*req\.user\.organizationId\)/);
  assert.doesNotMatch(nonGlobalTail, /notIn:\s*\['resigned',\s*'terminated'\]/);

  const createTargetBlock = salesControllerSrc.slice(
    salesControllerSrc.indexOf('export const createTarget'),
    salesControllerSrc.indexOf('export const updateTarget')
  );
  assert.match(createTargetBlock, /resolveTargetableUsers\(req\.user,\s*req\.user\.organizationId\)/);

  const updateTargetBlock = salesControllerSrc.slice(
    salesControllerSrc.indexOf('export const updateTarget'),
    salesControllerSrc.indexOf('export const deleteTarget')
  );
  assert.match(updateTargetBlock, /resolveTargetableUsers\(req\.user,\s*req\.user\.organizationId\)/);

  const getTeamPerfBlock = salesControllerSrc.slice(
    salesControllerSrc.indexOf('export const getTeamPerformance'),
    salesControllerSrc.indexOf('export const getTeamPerformance') + 300
  );
  assert.match(getTeamPerfBlock, /resolveActiveTeam\(req\.user,\s*orgId\)/);

  const getMyCentersBlock = salesControllerSrc.slice(
    salesControllerSrc.indexOf('export const getMyCenters'),
    salesControllerSrc.indexOf('export const getMyCenterAdmissions')
  );
  assert.match(getMyCentersBlock, /resolveSalesTeamUsers\(req\.user,\s*req\.user\.organizationId\)/);
  assert.doesNotMatch(getMyCentersBlock, /resolveActiveTeam/);

  const getMyCenterDetailBlock = salesControllerSrc.slice(
    salesControllerSrc.indexOf('export const getMyCenterDetail'),
    salesControllerSrc.indexOf('export const getMyCenterDetail') + 1400
  );
  assert.match(getMyCenterDetailBlock, /resolveSalesTeamUsers\(req\.user,\s*req\.user\.organizationId\)/);
  assert.doesNotMatch(getMyCenterDetailBlock, /resolveActiveTeam/);

  const globalRolesLine = salesControllerSrc.match(/const GLOBAL_TARGET_ROLES = \[([^\]]+)\];/);
  assert.ok(globalRolesLine, 'GLOBAL_TARGET_ROLES definition should exist');
  assert.doesNotMatch(globalRolesLine[1], /sales_admin/);
  assert.doesNotMatch(globalRolesLine[1], /sales_sub_admin/);

  const salesRolesLine = targetsPanelSrc.match(/const salesRoles = \[([^\]]+)\];/);
  assert.ok(salesRolesLine, 'TargetsPanel salesRoles should exist');
  assert.doesNotMatch(salesRolesLine[1], /branch_manager/);
  assert.match(salesRolesLine[1], /team_leader/);
  assert.match(targetsPanelSrc, /cameFromSalesUsers\s*\?\s*salesUsers/);
  assert.match(targetsPanelSrc, /!isSalesTeamRole\s*&&\s*user\?\.role === 'branch_manager'/);
  assert.match(targetsPanelSrc, /!isSalesTeamRole\s*&&\s*isGlobalTargetRole/);
  assert.match(targetsPanelSrc, /disabled=\{isSalesTeamRole && \(!formData\.employeeId \|\| formData\.employeeId === 'none'\)\}/);
});

test('resolveActiveTeam, resolveTargetableUsers, getSalesUsers, and getTeamPerformance exclude resigned/terminated, keep suspended, and subtract NEVER_TARGETABLE_ROLES', async () => {
  const salesAdmin = {
    id: 'sa-1',
    name: 'Vidya P',
    role: 'sales_admin',
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    designationId: 'desig-mgr',
  };
  const orgUsers = [
    { id: 'sa-1', name: 'Vidya P', status: 'active', reportingTo: null, designationId: 'desig-mgr', departmentId: 'dept-sales', branchId: null, role: 'sales_admin' },
    { id: 'tl-1', name: 'Arthana', status: 'active', reportingTo: 'sa-1', designationId: 'desig-tl', departmentId: 'dept-sales', branchId: null, role: 'team_leader' },
    { id: 'sus-1', name: 'Suspended Rep', status: 'suspended', reportingTo: 'sa-1', designationId: 'desig-bde', departmentId: 'dept-sales', branchId: null, role: 'bde' },
    { id: 'ssa-1', name: 'Nivya NK', status: 'resigned', reportingTo: 'sa-1', designationId: 'desig-ssa', departmentId: 'dept-sales', branchId: null, role: 'sales_sub_admin' },
    { id: 'term-1', name: 'Terminated Rep', status: 'terminated', reportingTo: 'sa-1', designationId: 'desig-bde', departmentId: 'dept-sales', branchId: null, role: 'bde' },
    { id: 'bde-1', name: 'Anjana C', status: 'active', reportingTo: 'tl-1', designationId: 'desig-bde', departmentId: 'dept-sales', branchId: null, role: 'bde' },
    { id: 'bde-2', name: 'Meenakshi J Nair', status: 'resigned', reportingTo: 'ssa-1', designationId: 'desig-bde', departmentId: 'dept-sales', branchId: null, role: 'sales_sub_admin' },
    { id: 'bm-1', name: 'Branch Mgr Under Chain', status: 'active', reportingTo: 'sa-1', designationId: null, departmentId: 'dept-sales', branchId: null, role: 'branch_manager' },
    { id: 'ops-1', name: 'Ops User Under Chain', status: 'active', reportingTo: 'sa-1', designationId: null, departmentId: 'dept-sales', branchId: null, role: 'ops_sub_admin' },
    { id: 'peer-1', name: 'Other Dept Peer', status: 'active', reportingTo: 'other-mgr', designationId: 'desig-mgr', departmentId: 'dept-sales', branchId: null, role: 'sales_admin' },
  ];

  const restore = patchPrisma({
    user: {
      findMany: async ({ where }) => {
        if (where?.id?.in) {
          return orgUsers.filter(u => where.id.in.includes(u.id));
        }
        return orgUsers.filter(u => u.status !== 'deleted');
      },
    },
    designation: {
      findMany: async () => [],
    },
    lead: {
      findMany: async () => [],
    },
    target: {
      findMany: async () => [],
    },
    studyCenter: {
      findMany: async () => [],
    },
    enrollment: {
      findMany: async () => [],
    },
  });

  try {
    for (const r of ['branch_manager', 'hr_admin', 'hr_sub_admin', 'ops_admin', 'ops_sub_admin', 'finance_admin', 'finance_sub_admin', 'student', 'center_admin']) {
      assert.ok(NEVER_TARGETABLE_ROLES.includes(r), `${r} must be in NEVER_TARGETABLE_ROLES`);
    }

    const activeTeam = await resolveActiveTeam(salesAdmin, 'org-1');
    assert.deepEqual(
      activeTeam.map(u => u.id).sort(),
      ['bde-1', 'bm-1', 'ops-1', 'sus-1', 'tl-1']
    );

    const targetable = await resolveTargetableUsers(salesAdmin, 'org-1');
    assert.deepEqual(
      targetable.map(u => u.id).sort(),
      ['bde-1', 'sa-1', 'sus-1', 'tl-1']
    );

    const salesUsersRes = await invokeHandler(getSalesUsers, { user: salesAdmin });
    assert.equal(salesUsersRes.statusCode, 200);
    assert.deepEqual(
      salesUsersRes.body.data.map(u => u.id).sort(),
      ['bde-1', 'sa-1', 'sus-1', 'tl-1']
    );

    const myTeamRes = await invokeHandler(getTeamPerformance, { user: salesAdmin });
    assert.equal(myTeamRes.statusCode, 200);
    assert.deepEqual(
      myTeamRes.body.data.map(u => u.id).sort(),
      ['bde-1', 'bm-1', 'ops-1', 'sus-1', 'tl-1']
    );
  } finally {
    restore();
  }
});

test('createTarget and updateTarget reject out-of-team employee, never-targetable role, and no-employee target for sales_admin', async () => {
  const salesAdmin = {
    id: 'sa-1',
    role: 'sales_admin',
    organizationId: 'org-1',
    departmentId: 'dept-sales',
    branchId: null,
    designationId: null,
  };
  const orgUsers = [
    { id: 'sa-1', name: 'Sales Admin', status: 'active', reportingTo: null, designationId: null, departmentId: 'dept-sales', branchId: null, role: 'sales_admin' },
    { id: 'bde-1', name: 'My BDE', status: 'active', reportingTo: 'sa-1', designationId: null, departmentId: 'dept-sales', branchId: null, role: 'bde' },
    { id: 'bm-1', name: 'Branch Mgr', status: 'active', reportingTo: 'sa-1', designationId: null, departmentId: 'dept-sales', branchId: null, role: 'branch_manager' },
    { id: 'outsider-1', name: 'Outsider', status: 'active', reportingTo: 'other-mgr', designationId: null, departmentId: 'dept-sales', branchId: null, role: 'bde' },
  ];

  let createCalled = false;
  let updateCalled = false;
  const restore = patchPrisma({
    user: {
      findMany: async ({ where }) => {
        if (where?.id?.in) return orgUsers.filter(u => where.id.in.includes(u.id));
        return orgUsers;
      },
    },
    designation: {
      findMany: async () => [],
    },
    target: {
      create: async () => { createCalled = true; return {}; },
      findFirst: async () => ({ id: 't-1', organizationId: 'org-1', employeeId: 'bde-1', departmentId: 'dept-sales', target: 10, achieved: 0 }),
      update: async () => { updateCalled = true; return {}; },
    },
  });

  try {
    // 1. Out-of-team employee on createTarget -> 403
    const res1 = await invokeHandler(createTarget, {
      user: salesAdmin,
      body: { employeeId: 'outsider-1', type: 'admissions', target: 10 },
    });
    assert.equal(res1.statusCode, 403);
    assert.match(res1.body.message, /not in your team/i);
    assert.equal(createCalled, false);

    // 2. Never-targetable role (branch_manager) on createTarget -> 403
    const resBm = await invokeHandler(createTarget, {
      user: salesAdmin,
      body: { employeeId: 'bm-1', type: 'admissions', target: 10 },
    });
    assert.equal(resBm.statusCode, 403);
    assert.match(resBm.body.message, /not in your team/i);
    assert.equal(createCalled, false);

    // 3. No employee (even with own departmentId) on createTarget -> 403
    const res2 = await invokeHandler(createTarget, {
      user: salesAdmin,
      body: { employeeId: 'none', departmentId: 'dept-sales', type: 'admissions', target: 10 },
    });
    assert.equal(res2.statusCode, 403);
    assert.match(res2.body.message, /team/i);
    assert.equal(createCalled, false);

    // 4. Out-of-team employee on updateTarget -> 403
    const res3 = await invokeHandler(updateTarget, {
      user: salesAdmin,
      params: { id: 't-1' },
      body: { employeeId: 'outsider-1' },
    });
    assert.equal(res3.statusCode, 403);
    assert.match(res3.body.message, /not in your team/i);
    assert.equal(updateCalled, false);

    // 5. Clearing employee on updateTarget -> 403
    const res4 = await invokeHandler(updateTarget, {
      user: salesAdmin,
      params: { id: 't-1' },
      body: { employeeId: 'none' },
    });
    assert.equal(res4.statusCode, 403);
    assert.match(res4.body.message, /team/i);
    assert.equal(updateCalled, false);
  } finally {
    restore();
  }
});

test('listMyInvites hydrates universityIds/programIds in order, attaches used centerName, and derives expired status without DB writes', async () => {
  let inviteUpdateCalled = false;
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const restore = patchPrisma({
    studyCenterInvite: {
      findMany: async () => [
        {
          id: 'inv-1',
          token: 'TOK111',
          universityIds: ['u-2', 'u-1', 'u-missing'],
          programIds: ['p-2', 'p-1'],
          status: 'pending',
          expiresAt: past,
          referrer: { id: 'sa-1', name: 'Sales Admin' },
        },
        {
          id: 'inv-2',
          token: 'TOK222',
          universityIds: ['u-1'],
          programIds: ['p-1'],
          status: 'used',
          expiresAt: future,
          referrer: { id: 'sa-1', name: 'Sales Admin' },
        },
      ],
      update: async () => { inviteUpdateCalled = true; return {}; },
    },
    university: {
      findMany: async () => [
        { id: 'u-1', name: 'Alpha Univ', code: 'AU' },
        { id: 'u-2', name: 'Beta Univ', code: 'BU' },
      ],
    },
    program: {
      findMany: async () => [
        { id: 'p-1', name: 'MBA', code: 'MBA', universityId: 'u-1', courseType: 'PG' },
        { id: 'p-2', name: 'BBA', code: 'BBA', universityId: 'u-2', courseType: 'UG' },
      ],
    },
    studyCenter: {
      findMany: async () => [{ inviteToken: 'TOK222', name: 'Calicut Center', code: 'CC01' }],
    },
  });

  try {
    const res = await invokeHandler(listMyInvites, { user: { id: 'sa-1', organizationId: 'org-1' } });

    assert.equal(res.statusCode, 200);
    assert.equal(inviteUpdateCalled, false);
    assert.equal(res.body.data.length, 2);

    const [expiredInv, usedInv] = res.body.data;
    assert.equal(expiredInv.token, 'TOK111');
    assert.equal(expiredInv.status, 'expired');
    assert.equal(expiredInv.storedStatus, 'pending');
    assert.equal(expiredInv.centerName, null);
    assert.deepEqual(expiredInv.universityIds.map(u => u.id), ['u-2', 'u-1']);
    assert.deepEqual(expiredInv.programIds.map(p => p.id), ['p-2', 'p-1']);
    assert.equal(expiredInv.referrer.name, 'Sales Admin');

    assert.equal(usedInv.token, 'TOK222');
    assert.equal(usedInv.status, 'used');
    assert.equal(usedInv.storedStatus, 'used');
    assert.equal(usedInv.centerName, 'Calicut Center');
    assert.equal(usedInv.centerCode, 'CC01');
  } finally {
    restore();
  }
});

test('getMyCenterDetail and getMyCenters merge stored arrays with join-table relations deduplicated by id, and return [] (never null) when empty', async () => {
  const centerWithBoth = {
    id: 'sc-1',
    name: 'Test Center',
    organizationId: 'org-1',
    referredBy: 'sa-1',
    universityIds: ['u-2', 'u-deleted', 'u-1'],
    programIds: ['p-2', 'p-other-org', 'p-1'],
    associatedUniversities: [
      { id: 'u-1', name: 'Uni One', code: 'U1' }, // duplicate of stored
      { id: 'u-join', name: 'Uni Join Only', code: 'UJ' },
    ],
    allowedPrograms: [
      { id: 'p-2', name: 'Prog Two', code: 'P2', duration: '3y' }, // duplicate of stored
      { id: 'p-join', name: 'Prog Join Only', code: 'PJ', duration: '1y' },
    ],
    referrer: { id: 'sa-1', name: 'Sales Admin', email: 'sa@test.local', role: 'sales_admin' },
  };
  const emptyCenter = {
    id: 'sc-empty',
    name: 'Empty Center',
    organizationId: 'org-1',
    referredBy: 'sa-1',
    universityIds: null,
    programIds: null,
    associatedUniversities: null,
    allowedPrograms: null,
    referrer: { id: 'sa-1', name: 'Sales Admin', email: 'sa@test.local', role: 'sales_admin' },
  };

  const restore = patchPrisma({
    studyCenter: {
      findUnique: async ({ where }) => (where.id === 'sc-empty' ? emptyCenter : centerWithBoth),
      findMany: async () => [centerWithBoth, emptyCenter],
    },
    enrollment: {
      findMany: async () => [],
    },
    university: {
      findMany: async () => [
        { id: 'u-1', name: 'Uni One', code: 'U1' },
        { id: 'u-2', name: 'Uni Two', code: 'U2' },
      ],
    },
    program: {
      findMany: async () => [
        { id: 'p-1', name: 'Prog One', code: 'P1', duration: '2y' },
        { id: 'p-2', name: 'Prog Two', code: 'P2', duration: '3y' },
      ],
    },
    universityAllocation: {
      findMany: async () => [],
    },
    programAllocation: {
      findMany: async () => [],
    },
  });

  try {
    const ceoUser = { id: 'ceo-1', role: 'ceo', organizationId: 'org-1' };

    const detailRes = await invokeHandler(getMyCenterDetail, { user: ceoUser, params: { studyCenterId: 'sc-1' } });
    assert.equal(detailRes.statusCode, 200);
    assert.deepEqual(detailRes.body.data.center.universities.map(u => u.id), ['u-2', 'u-1', 'u-join']);
    assert.deepEqual(detailRes.body.data.center.associatedUniversityIds.map(u => u.id), ['u-2', 'u-1', 'u-join']);
    assert.deepEqual(detailRes.body.data.center.programs.map(p => p.id), ['p-2', 'p-1', 'p-join']);
    assert.deepEqual(detailRes.body.data.center.allowedProgramIds.map(p => p.id), ['p-2', 'p-1', 'p-join']);

    const emptyDetailRes = await invokeHandler(getMyCenterDetail, { user: ceoUser, params: { studyCenterId: 'sc-empty' } });
    assert.equal(emptyDetailRes.statusCode, 200);
    assert.deepEqual(emptyDetailRes.body.data.center.universities, []);
    assert.deepEqual(emptyDetailRes.body.data.center.programs, []);
    assert.deepEqual(emptyDetailRes.body.data.center.associatedUniversityIds, []);
    assert.deepEqual(emptyDetailRes.body.data.center.allowedProgramIds, []);

    const listRes = await invokeHandler(getMyCenters, { user: ceoUser });
    assert.equal(listRes.statusCode, 200);
    assert.deepEqual(listRes.body.data[0].universities.map(u => u.id), ['u-2', 'u-1', 'u-join']);
    assert.deepEqual(listRes.body.data[0].programs.map(p => p.id), ['p-2', 'p-1', 'p-join']);
    assert.deepEqual(listRes.body.data[1].universities, []);
    assert.deepEqual(listRes.body.data[1].programs, []);
  } finally {
    restore();
  }
});

test('Manage Centers update path (studyCenterUpdateSchema + updateStudyCenter) accepts universityIds and programIds', async () => {
  const payload = {
    name: 'EDUFOLIO',
    universityIds: ['u-1', 'u-2'],
    programIds: ['p-1', 'p-2'],
    referredById: null,
  };
  const parsed = studyCenterUpdateSchema.safeParse(payload);
  assert.equal(parsed.success, true, `studyCenterUpdateSchema rejected valid payload: ${JSON.stringify(parsed.error?.issues)}`);

  let capturedData = null;
  const restore = patchPrisma({
    studyCenter: {
      update: async ({ data }) => {
        capturedData = data;
        return { id: 'sc-1', ...data };
      },
    },
  });

  try {
    const res = await invokeHandler(updateStudyCenter, {
      user: { id: 'ops-1', role: 'ops_admin', organizationId: 'org-1' },
      params: { id: 'sc-1' },
      body: parsed.data,
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedData.universityIds, ['u-1', 'u-2']);
    assert.deepEqual(capturedData.programIds, ['p-1', 'p-2']);
  } finally {
    restore();
  }
});

test('Manage Centers picker filter returns expected subset in order and preserves selected ids filtered out of view', () => {
  const options = [
    { id: 'u-1', name: 'Jain University Online', code: 'JAIN' },
    { id: 'u-2', name: 'Manipal University Jaipur', code: 'MUJ' },
    { id: 'u-3', name: 'Amity University Online', code: 'AMITY' },
  ];

  // Blank query returns all in original order
  assert.deepEqual(filterPickerOptions(options, '   ').map(o => o.id), ['u-1', 'u-2', 'u-3']);

  // Filtering by name or code returns expected subset in order
  assert.deepEqual(filterPickerOptions(options, 'online').map(o => o.id), ['u-1', 'u-3']);
  assert.deepEqual(filterPickerOptions(options, 'muj').map(o => o.id), ['u-2']);

  // Toggling a visible item while another selected item ('u-2') is filtered out keeps 'u-2' selected
  const initialSelected = ['u-2'];
  const afterSelectVisible = togglePickerSelection(initialSelected, 'u-3', true);
  assert.deepEqual(afterSelectVisible, ['u-2', 'u-3']);

  // Unchecking a visible item still keeps the filtered-out selection intact
  const afterUnselectVisible = togglePickerSelection(afterSelectVisible, 'u-3', false);
  assert.deepEqual(afterUnselectVisible, ['u-2']);
});

test('getMyCenterDetail and getMyCenters include active UniversityAllocation and ProgramAllocation rows, cover stored-only, allocation-only, and deduped merge cases', async () => {
  const allocOnlyCenter = {
    id: 'sc-alloc-only',
    name: 'EDUFOLIO',
    organizationId: 'org-1',
    referredBy: 'sa-1',
    universityIds: [],
    programIds: [],
    associatedUniversities: [],
    allowedPrograms: [],
    referrer: { id: 'sa-1', name: 'Sales Admin', email: 'sa@test.local', role: 'sales_admin' },
  };
  const storedOnlyCenter = {
    id: 'sc-stored-only',
    name: 'Stored Only Center',
    organizationId: 'org-1',
    referredBy: 'sa-1',
    universityIds: ['u-1'],
    programIds: ['p-1'],
    associatedUniversities: [],
    allowedPrograms: [],
    referrer: { id: 'sa-1', name: 'Sales Admin', email: 'sa@test.local', role: 'sales_admin' },
  };
  const dedupeCenter = {
    id: 'sc-dedupe',
    name: 'Dedupe Center',
    organizationId: 'org-1',
    referredBy: 'sa-1',
    universityIds: ['u-1'],
    programIds: ['p-1'],
    associatedUniversities: [{ id: 'u-1', name: 'Uni One', code: 'U1' }],
    allowedPrograms: [],
    referrer: { id: 'sa-1', name: 'Sales Admin', email: 'sa@test.local', role: 'sales_admin' },
  };

  const centerMap = new Map([
    [allocOnlyCenter.id, allocOnlyCenter],
    [storedOnlyCenter.id, storedOnlyCenter],
    [dedupeCenter.id, dedupeCenter],
  ]);

  const allUniAllocs = [
    { centerId: 'sc-alloc-only', isActive: true, university: { id: 'u-2', name: 'Uni Two', code: 'U2' } },
    { centerId: 'sc-alloc-only', isActive: true, university: { id: 'u-3', name: 'Uni Three', code: 'U3' } },
    { centerId: 'sc-alloc-only', isActive: false, university: { id: 'u-revoked', name: 'Revoked Uni', code: 'UR' } },
    { centerId: 'sc-dedupe', isActive: true, university: { id: 'u-1', name: 'Uni One', code: 'U1' } },
    { centerId: 'sc-dedupe', isActive: true, university: { id: 'u-2', name: 'Uni Two', code: 'U2' } },
  ];
  const allProgAllocs = [
    { centerId: 'sc-dedupe', isActive: true, program: { id: 'p-1', name: 'Prog One', code: 'P1', duration: '2y' } },
    { centerId: 'sc-dedupe', isActive: true, program: { id: 'p-2', name: 'Prog Two', code: 'P2', duration: '3y' } },
  ];

  const restore = patchPrisma({
    studyCenter: {
      findUnique: async ({ where }) => centerMap.get(where.id) || null,
      findMany: async () => [allocOnlyCenter, storedOnlyCenter, dedupeCenter],
    },
    enrollment: {
      findMany: async () => [],
    },
    university: {
      findMany: async ({ where }) =>
        [{ id: 'u-1', name: 'Uni One', code: 'U1' }].filter(u => where.id.in.includes(u.id)),
    },
    program: {
      findMany: async ({ where }) =>
        [{ id: 'p-1', name: 'Prog One', code: 'P1', duration: '2y' }].filter(p => where.id.in.includes(p.id)),
    },
    universityAllocation: {
      findMany: async ({ where }) => {
        const ids = where.centerId?.in ? where.centerId.in : [where.centerId];
        return allUniAllocs.filter(a => ids.includes(a.centerId) && (!where.isActive || a.isActive === true));
      },
    },
    programAllocation: {
      findMany: async ({ where }) => {
        const ids = where.centerId?.in ? where.centerId.in : [where.centerId];
        return allProgAllocs.filter(a => ids.includes(a.centerId) && (!where.isActive || a.isActive === true));
      },
    },
  });

  try {
    const ceoUser = { id: 'ceo-1', role: 'ceo', organizationId: 'org-1' };

    // 1. Allocation-only center (like EDUFOLIO): gets active UniversityAllocation rows, excludes revoked, programs stay []
    const resAlloc = await invokeHandler(getMyCenterDetail, { user: ceoUser, params: { studyCenterId: 'sc-alloc-only' } });
    assert.equal(resAlloc.statusCode, 200);
    assert.deepEqual(resAlloc.body.data.center.universities.map(u => u.id), ['u-2', 'u-3']);
    assert.deepEqual(resAlloc.body.data.center.associatedUniversityIds.map(u => u.id), ['u-2', 'u-3']);
    assert.deepEqual(resAlloc.body.data.center.programs, []);

    // 2. Stored-only center: gets center.universityIds and center.programIds
    const resStored = await invokeHandler(getMyCenterDetail, { user: ceoUser, params: { studyCenterId: 'sc-stored-only' } });
    assert.equal(resStored.statusCode, 200);
    assert.deepEqual(resStored.body.data.center.universities.map(u => u.id), ['u-1']);
    assert.deepEqual(resStored.body.data.center.programs.map(p => p.id), ['p-1']);

    // 3. Dedupe case: stored first, then allocations, no duplicates
    const resDedupe = await invokeHandler(getMyCenterDetail, { user: ceoUser, params: { studyCenterId: 'sc-dedupe' } });
    assert.equal(resDedupe.statusCode, 200);
    assert.deepEqual(resDedupe.body.data.center.universities.map(u => u.id), ['u-1', 'u-2']);
    assert.deepEqual(resDedupe.body.data.center.programs.map(p => p.id), ['p-1', 'p-2']);

    // 4. List endpoint matches detail for all three centers
    const listRes = await invokeHandler(getMyCenters, { user: ceoUser });
    assert.equal(listRes.statusCode, 200);
    assert.deepEqual(listRes.body.data[0].universities.map(u => u.id), ['u-2', 'u-3']);
    assert.deepEqual(listRes.body.data[1].universities.map(u => u.id), ['u-1']);
    assert.deepEqual(listRes.body.data[2].universities.map(u => u.id), ['u-1', 'u-2']);
    assert.deepEqual(listRes.body.data[2].programs.map(p => p.id), ['p-1', 'p-2']);
  } finally {
    restore();
  }
});

test('Center branch dropdown normalizes to empty or existing branch, flags stale stored values, and bulkImportStudyCenters rejects unknown branches', async () => {
  const branches = [
    { id: 'b-1', name: 'Kochi Branch' },
    { id: 'b-2', name: 'Calicut Branch' },
  ];

  // 1. Dialog only ever submits null (empty) or a canonical existing branch name
  assert.deepEqual(normalizeCenterBranchForSubmit('', branches), { valid: true, branchName: null });
  assert.deepEqual(normalizeCenterBranchForSubmit(EMPTY_BRANCH_VALUE, branches), { valid: true, branchName: null });
  assert.deepEqual(normalizeCenterBranchForSubmit('kochi branch', branches), { valid: true, branchName: 'Kochi Branch' });
  assert.deepEqual(normalizeCenterBranchForSubmit('Online Campus', branches), { valid: false, branchName: null });

  // 2. Stored value with no matching branch renders warning option and can be replaced
  const stale = resolveBranchSelectState('Online Campus', branches);
  assert.equal(stale.hasStaleValue, true);
  assert.equal(stale.value, 'Online Campus');
  assert.equal(stale.staleLabel, 'Online Campus (no longer exists)');

  const replaced = resolveBranchSelectState('Calicut Branch', branches);
  assert.equal(replaced.hasStaleValue, false);
  assert.equal(replaced.value, 'Calicut Branch');

  // 3. Bulk import row with unknown branch is reported, never saved silently
  let txCalled = false;
  const restore = patchPrisma({
    branch: {
      findMany: async () => branches,
    },
    $transaction: async () => {
      txCalled = true;
      return null;
    },
  });

  try {
    const res = await invokeHandler(bulkImportStudyCenters, {
      user: { id: 'ops-1', role: 'ops_admin', organizationId: 'org-1' },
      body: {
        centers: [
          {
            name: 'Test Center',
            code: 'TC01',
            email: 'tc01@example.test',
            branchName: 'Typo Branch',
          },
        ],
      },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.successCount, 0);
    assert.equal(res.body.data.failedCount, 1);
    assert.match(res.body.data.errors[0].message, /Unknown branch "Typo Branch"/);
    assert.equal(txCalled, false);
  } finally {
    restore();
  }
});
