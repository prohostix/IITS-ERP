import test from 'node:test';
import assert from 'node:assert/strict';

import prisma from '../dist/lib/prisma.js';
import { getProgramFees } from '../dist/controllers/programFeeController.js';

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

test('getProgramFees builds consistent server-side where clause, ignores sentinels, and returns true stats alongside pagination', async () => {
  const captured = { findManyWhere: null, countWheres: [], groupByCalls: [] };
  const origFindMany = prisma.programFeeStructure.findMany;
  const origCount = prisma.programFeeStructure.count;
  const origGroupBy = prisma.programFeeStructure.groupBy;

  prisma.programFeeStructure.findMany = async (args) => {
    captured.findManyWhere = args.where;
    return [
      {
        id: 'fee-1',
        level: 'program',
        universityId: 'uni-gla',
        programId: 'prog-bba',
        billingCycle: 'per_semester',
        baseFee: 15000,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        university: { id: 'uni-gla', name: 'GLA University', code: 'GLA' },
        program: { id: 'prog-bba', name: 'BBA', code: 'BBA' },
        admissionSession: null,
      },
    ];
  };
  prisma.programFeeStructure.count = async (args) => {
    captured.countWheres.push(args.where);
    const hasUni = Boolean(args.where.universityId || args.where.AND?.[0]?.universityId);
    // First count is total (103 unfiltered, or 5 filtered); second is semCount; third is yearCount
    if (captured.countWheres.length % 3 === 1) return hasUni ? 5 : 103;
    if (captured.countWheres.length % 3 === 2) return hasUni ? 4 : 80;
    return hasUni ? 1 : 23;
  };
  prisma.programFeeStructure.groupBy = async (args) => {
    captured.groupByCalls.push(args);
    if (args.by[0] === 'universityId') return args.where.AND[0].universityId ? [{ universityId: 'uni-gla' }] : Array.from({ length: 18 }, (_, i) => ({ universityId: `u-${i}` }));
    return args.where.AND[0].universityId ? [{ programId: 'p-1' }, { programId: 'p-2' }, { programId: 'p-3' }] : Array.from({ length: 91 }, (_, i) => ({ programId: `p-${i}` }));
  };

  try {
    // 1. Unfiltered with sentinel values -> sentinels ignored, true stats returned (103, 18, 91, 80, 23)
    const resAll = await invokeHandler(getProgramFees, {
      user: { id: 'u-1', role: 'finance_admin', organizationId: 'org-1' },
      query: { page: '1', limit: '50', universityId: '__none__', programId: 'null', billingCycle: 'all', q: 'undefined' },
    });
    assert.equal(resAll.statusCode, 200);
    assert.deepEqual(captured.findManyWhere, { organizationId: 'org-1' });
    assert.equal(resAll.body.total, 103);
    assert.equal(resAll.body.pagination.total, 103);
    assert.deepEqual(resAll.body.stats, {
      totalStructures: 103,
      universitiesCovered: 18,
      programsConfigured: 91,
      semesterCount: 80,
      yearlyCount: 23,
    });

    // 2. Filtered by universityId + one_time + search "all programs"
    const resFiltered = await invokeHandler(getProgramFees, {
      user: { id: 'u-1', role: 'finance_admin', organizationId: 'org-1' },
      query: { page: '1', limit: '50', universityId: 'uni-gla', billingCycle: 'one_time', q: 'all programs' },
    });
    assert.equal(resFiltered.statusCode, 200);
    assert.equal(captured.findManyWhere.universityId, 'uni-gla');
    assert.equal(captured.findManyWhere.AND.length, 2);
    assert.deepEqual(captured.findManyWhere.AND[0], {
      OR: [{ billingCycle: 'one_time' }, { fullProgramFee: { gt: 0 } }],
    });
    assert.ok(
      captured.findManyWhere.AND[1].OR.some((clause) => clause.level === 'university'),
      'q="all programs" should include level: university'
    );
    assert.equal(resFiltered.body.total, 5);
    assert.deepEqual(resFiltered.body.stats, {
      totalStructures: 5,
      universitiesCovered: 1,
      programsConfigured: 3,
      semesterCount: 4,
      yearlyCount: 1,
    });
  } finally {
    prisma.programFeeStructure.findMany = origFindMany;
    prisma.programFeeStructure.count = origCount;
    prisma.programFeeStructure.groupBy = origGroupBy;
  }
});
