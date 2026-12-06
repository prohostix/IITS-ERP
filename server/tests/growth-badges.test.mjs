import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { computeGrowthPct } from '../dist/utils/metricsCounter.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('computeGrowthPct: calculates positive, negative, and zero growth rounded to 1 decimal', () => {
  assert.equal(computeGrowthPct(150, 100), 50);
  assert.equal(computeGrowthPct(114.2, 100), 14.2);
  assert.equal(computeGrowthPct(10, 3), 233.3);
  assert.equal(computeGrowthPct(75, 100), -25);
  assert.equal(computeGrowthPct(0, 100), -100);
  assert.equal(computeGrowthPct(42, 42), 0);
});

test('computeGrowthPct: returns null when previous period has no comparable baseline', () => {
  assert.equal(computeGrowthPct(10, 0), null);
  assert.equal(computeGrowthPct(0, 0), null);
  assert.equal(computeGrowthPct(50, -10), null);
  assert.equal(computeGrowthPct(Number.NaN, 100), null);
  assert.equal(computeGrowthPct(100, Number.NaN), null);
  assert.equal(computeGrowthPct(Number.POSITIVE_INFINITY, 100), null);
});

test('CEO and OrgAdmin dashboards contain no hardcoded or random growth badges', () => {
  const ceo = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernCEODashboard.tsx'), 'utf8');
  const orgAdmin = fs.readFileSync(path.join(ROOT_DIR, 'client/src/pages/ModernOrgAdminDashboard.tsx'), 'utf8');

  const hardcodedPctRegex = /['"`][+-]\d+(?:\.\d+)?%['"`]/;

  assert.ok(!hardcodedPctRegex.test(ceo), 'CEO dashboard must not contain hardcoded percentage strings');
  assert.ok(!ceo.includes('Math.random'), 'CEO dashboard must not use Math.random');
  assert.ok(!ceo.includes("'Live stream'"), 'CEO Total Revenue card must not show static Live stream trend');
  assert.ok(!ceo.includes("'Verified'"), 'CEO Active Students card must not show static Verified trend');
  assert.ok(ceo.includes('metrics.revenueGrowthPct'), 'CEO dashboard must bind revenueGrowthPct');
  assert.ok(ceo.includes('metrics.studentGrowthPct'), 'CEO dashboard must bind studentGrowthPct');

  assert.ok(!hardcodedPctRegex.test(orgAdmin), 'OrgAdmin dashboard must not contain hardcoded percentage strings');
  assert.ok(!orgAdmin.includes('Math.random'), 'OrgAdmin dashboard must not use Math.random');
  assert.ok(orgAdmin.includes('metrics.employeeGrowthPct'), 'OrgAdmin dashboard must bind employeeGrowthPct');
  assert.ok(orgAdmin.includes('metrics.studentGrowthPct'), 'OrgAdmin dashboard must bind studentGrowthPct');
});
