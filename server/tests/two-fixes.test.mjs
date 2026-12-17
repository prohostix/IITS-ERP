import test from 'node:test';
import assert from 'node:assert/strict';

import prisma from '../dist/lib/prisma.js';
import { resolveFileOwnership } from '../dist/controllers/uploadController.js';
import {
  checkLoginLockout,
  recordFailedLogin,
  clearLoginFailures,
  resetAllLoginLockouts,
} from '../dist/utils/loginLockout.js';

function patchPrisma(overrides) {
  const originals = [];
  for (const [model, methods] of Object.entries(overrides)) {
    if (!prisma[model]) prisma[model] = {};
    for (const [method, impl] of Object.entries(methods)) {
      originals.push([model, method, prisma[model][method]]);
      prisma[model][method] = impl;
    }
  }
  return () => {
    for (const [model, method, orig] of originals) {
      prisma[model][method] = orig;
    }
  };
}

test('Fix 1: resolveFileOwnership resolves files uploaded through enrollment_documents checklist and still resolves legacy Enrollment.documents', async () => {
  const restore = patchPrisma({
    user: {
      findFirst: async () => null,
      findUnique: async ({ where }) =>
        where?.email === 'yousaf@example.test' ? { id: 'stu-user-1' } : null,
    },
    student: { findFirst: async () => null },
    enrollment: {
      findFirst: async () => null,
      findMany: async () => [
        {
          organizationId: 'org-1',
          studyCenterId: 'sc-legacy',
          studentEmail: null,
          documents: [{ name: '10th.pdf', url: '/uploads/legacy-10th.pdf' }],
        },
      ],
    },
    enrollmentDocument: {
      findMany: async () => [
        {
          fileUrl: '/uploads/file-1797422406245-820060466.pdf',
          enrollment: {
            organizationId: 'org-1',
            studyCenterId: 'sc-new',
            studentEmail: 'yousaf@example.test',
          },
        },
      ],
    },
    leaveRequest: { findFirst: async () => null },
    programMaterial: { findFirst: async () => null },
    walletTopUp: { findFirst: async () => null },
    studyCenter: { findMany: async () => [] },
    employeeProfile: { findMany: async () => [] },
  });

  try {
    const checklistOwner = await resolveFileOwnership('file-1797422406245-820060466.pdf');
    assert.deepEqual(checklistOwner, {
      organizationId: 'org-1',
      ownerUserId: 'stu-user-1',
      studyCenterId: 'sc-new',
    });

    const legacyOwner = await resolveFileOwnership('legacy-10th.pdf');
    assert.deepEqual(legacyOwner, {
      organizationId: 'org-1',
      ownerUserId: null,
      studyCenterId: 'sc-legacy',
    });
  } finally {
    restore();
  }
});

test('Fix 2: login lockout isolates IP+account so 5 failures for one user behind an office router do not lock other users on the same IP', () => {
  resetAllLoginLockouts();
  const officeIp = '203.0.113.10';
  const otherIp = '198.51.100.20';

  for (let i = 0; i < 5; i++) {
    recordFailedLogin('alice@office.test', officeIp);
  }

  // Locked account is refused from the same IP and from another IP
  const aliceSameIp = checkLoginLockout('alice@office.test', officeIp);
  assert.equal(aliceSameIp.locked, true);
  assert.ok(aliceSameIp.retryAfterSeconds > 0);

  const aliceOtherIp = checkLoginLockout('alice@office.test', otherIp);
  assert.equal(aliceOtherIp.locked, true);
  assert.equal(aliceOtherIp.scope, 'account');

  // A different account behind the exact same office IP is NOT locked
  const bobSameIp = checkLoginLockout('bob@office.test', officeIp);
  assert.equal(bobSameIp.locked, false);
  assert.equal(bobSameIp.retryAfterSeconds, 0);

  // Clear-on-success clears both account and IP+account buckets for that user
  clearLoginFailures('alice@office.test', officeIp);
  assert.equal(checkLoginLockout('alice@office.test', officeIp).locked, false);

  resetAllLoginLockouts();
});
