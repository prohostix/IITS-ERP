import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  getCanonicalStudentCounts,
  getCanonicalHeadcount,
  getCanonicalAttendanceToday,
} from '../dist/utils/metricsCounter.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('MetricsCounter: excludes test accounts from student & dropout counts', async () => {
  const mockPrisma = {
    student: {
      findMany: async () => [
        { id: 's1', status: 'active', name: 'Aarav Nair', email: 'aarav@edu.in' },
        { id: 's2', status: 'dropout', name: 'Meera K', email: 'meera@edu.in' },
        { id: 's3', status: 'rejected_by_university', name: 'Rohan P', email: 'rohan@edu.in' },
        { id: 's4', status: 'active', name: 'TEST 1', email: 'TEST1@GMAIL.COM' },
        { id: 's5', status: 'dropout', name: 'hasna test', email: 'zxc@gmail.com' },
      ],
    },
  };

  const counts = await getCanonicalStudentCounts(mockPrisma, { organizationId: 'org-1' });
  assert.deepEqual(counts, {
    total: 3,
    active: 1,
    pending: 0,
    hold: 0,
    dropout: 1,
    rejected: 1,
  });
});

test('MetricsCounter: canonical headcount + attendanceToday satisfy present + onLeave + absent === totalEmployees', async () => {
  const mockPrisma = {
    user: {
      findMany: async () => [
        { id: 'u1', name: 'Dhanya K V', email: 'dhanya@iits.in' },
        { id: 'u2', name: 'Sreekanth S', email: 'sreekanth@iits.in' },
        { id: 'u3', name: 'Neha R', email: 'neha@iits.in' },
        { id: 'u4', name: 'TRAINING CHECK', email: '123@GMAIL.COM' },
      ],
    },
    attendance: {
      findMany: async () => [
        { userId: 'u1', status: 'present' },
        { userId: 'u2', status: 'leave' },
      ],
    },
  };

  const hc = await getCanonicalHeadcount(mockPrisma, 'org-1');
  assert.equal(hc.totalEmployees, 3);
  assert.deepEqual(hc.employeeIds, ['u1', 'u2', 'u3']);

  const att = await getCanonicalAttendanceToday(mockPrisma, 'org-1', hc.employeeIds, new Date(), new Date());
  assert.deepEqual(att, { presentToday: 1, onLeave: 1, absentToday: 1 });
  assert.equal(att.presentToday + att.onLeave + att.absentToday, hc.totalEmployees);
});

test('Stage 6 UI checks: no hardcoded +14.2%/+6.8%, no static Live Treasury Reconciled, no raw Unknown tab', () => {
  const ceo = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernCEODashboard.tsx'), 'utf8');
  assert.ok(!ceo.includes('+14.2%'), 'CEO dashboard must not hardcode +14.2%');
  assert.ok(!ceo.includes('+6.8%'), 'CEO dashboard must not hardcode +6.8%');

  const fin = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernFinanceDashboard.tsx'), 'utf8');
  assert.ok(!fin.includes('Live Treasury Reconciled'), 'Finance dashboard must not show static Live Treasury Reconciled');

  const hr = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernHRDashboard.tsx'), 'utf8');
  const ops = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernOpsDashboard.tsx'), 'utf8');
  assert.ok(!hr.includes('Unknown tab:'), 'HR dashboard must not show raw Unknown tab error');
  assert.ok(!ops.includes('Unknown tab:'), 'Ops dashboard must not show raw Unknown tab error');

  const layout = fs.readFileSync(path.join(ROOT_DIR, 'client/src/components/layout/PrismaLayout.tsx'), 'utf8');
  assert.ok(!layout.includes('<img src={currentAvatar}'), 'PrismaLayout must use PrivateUploadImg for avatars');
  assert.ok(!layout.includes('<Link key={table.id} href={`/${table.id}`}>\n                <a'), 'PrismaLayout must not nest <a> inside wouter <Link>');

  const refundPanel = fs.readFileSync(path.join(ROOT_DIR, 'client/src/components/panels/FinanceRefundReportPanel.tsx'), 'utf8');
  assert.ok(!refundPanel.includes("api.get('/universities')"), 'FinanceRefundReportPanel must use /operations/universities');
  assert.ok(!refundPanel.includes("api.get('/study-centers')"), 'FinanceRefundReportPanel must use /operations/centers');
});
