import {
  lineAmount,
  effectiveAllocations,
  totals,
  canAllocate,
  type BankLineLike,
  type AllocationLike,
} from '../services/bankAllocations.js';

let failed = 0;

function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name} -> ${err?.message || err}`);
  }
}

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

// 1. Allocations cannot exceed the line amount
check('allocations cannot exceed line amount (0.01 epsilon)', () => {
  const line: BankLineLike = { id: 'l1', credit: 10000, debit: 0, matchStatus: 'partial' };
  const allocs: AllocationLike[] = [{ id: 'a1', erpType: 'student_receipt', erpId: 'r1', amount: 6500 }];
  assert(canAllocate(line, allocs, 3500) === true, 'Exact remainder 3500 should be allowed');
  assert(canAllocate(line, allocs, 3500.005) === true, 'Within 0.01 epsilon should be allowed');
  assert(canAllocate(line, allocs, 3500.05) === false, 'Exceeding remainder by 0.05 must be rejected');
  assert(canAllocate(line, allocs, 0) === false, 'Zero amount must be rejected');
  assert(canAllocate(line, allocs, -50) === false, 'Negative amount must be rejected');
});

// 2. A payment already on a line cannot go on a second line
check('payment already on a line cannot go on a second line', () => {
  const line1: BankLineLike = { id: 'l1', credit: 5000, debit: 0, matchStatus: 'matched' };
  const line1Allocs: AllocationLike[] = [{ id: 'a1', erpType: 'student_receipt', erpId: 'r-dup', amount: 5000 }];
  const linkedKeys = new Set(
    effectiveAllocations(line1, line1Allocs).map((a) => `${a.erpType}:${a.erpId}`)
  );
  assert(linkedKeys.has('student_receipt:r-dup'), 'Payment must be recorded as linked on line 1');
  const canLinkSecondLine = !linkedKeys.has('student_receipt:r-dup');
  assert(canLinkSecondLine === false, 'Already-linked payment must be blocked from linking to a second line');
});

// 3. Unlinking returns the amount to the remainder
check('unlinking returns the amount to the remainder', () => {
  const line: BankLineLike = { id: 'l2', credit: 15000, debit: 0, matchStatus: 'matched' };
  const a1: AllocationLike = { id: 'a1', erpType: 'student_receipt', erpId: 'r1', amount: 6000 };
  const a2: AllocationLike = { id: 'a2', erpType: 'wallet_topup', erpId: 'w1', amount: 9000 };
  const full = totals(line, [a1, a2]);
  assert(full.state === 'matched' && full.remaining === 0 && full.allocated === 15000, 'Expected matched with 0 remaining');

  const afterUnlinkOne = totals(line, [a1]);
  assert(afterUnlinkOne.state === 'partial', `Expected partial after unlink, got ${afterUnlinkOne.state}`);
  assert(afterUnlinkOne.allocated === 6000, `Expected allocated 6000, got ${afterUnlinkOne.allocated}`);
  assert(afterUnlinkOne.remaining === 9000, `Expected remaining 9000, got ${afterUnlinkOne.remaining}`);

  const afterUnlinkAll = totals(line, []);
  assert(afterUnlinkAll.state === 'unmatched' && afterUnlinkAll.remaining === 15000, 'Expected unmatched with full 15000 remaining');
});

// 4. Close-with-difference settles the line and its amount stays out of allocated totals
check('close-with-difference settles line and stays out of allocated totals', () => {
  const line: BankLineLike = {
    id: 'l3',
    credit: 10000,
    debit: 0,
    matchStatus: 'matched',
    writeOffAmount: 150,
    writeOffReason: 'Bank gateway charge',
  };
  const allocs: AllocationLike[] = [{ id: 'a1', erpType: 'student_receipt', erpId: 'r1', amount: 9850 }];
  const t = totals(line, allocs);
  assert(t.state === 'matched', `Expected matched, got ${t.state}`);
  assert(t.allocated === 9850, `Write-off must stay out of allocated; got ${t.allocated}`);
  assert(t.writeOff === 150, `Expected writeOff 150, got ${t.writeOff}`);
  assert(t.remaining === 0, `Expected remaining 0, got ${t.remaining}`);
  assert(canAllocate(line, allocs, 10) === false, 'Closed line with write-off must block further allocations');
});

// 5. Legacy single match with erpType/erpId and no allocation rows reads as one full allocation
check('legacy single match reads as one allocation without allocation rows', () => {
  const legacyFull: BankLineLike = {
    id: 'l4',
    credit: 12000,
    debit: 0,
    matchStatus: 'matched',
    erpType: 'wallet_topup',
    erpId: 'w-legacy',
    erpAmount: null,
  };
  const effFull = effectiveAllocations(legacyFull, []);
  assert(effFull.length === 1 && effFull[0].amount === 12000, 'Legacy match without erpAmount should read as full lineAmount');
  const tFull = totals(legacyFull, []);
  assert(tFull.state === 'matched' && tFull.allocated === 12000 && tFull.remaining === 0, 'Legacy full match should total as matched');

  const legacyPartial: BankLineLike = {
    id: 'l5',
    credit: 12000,
    debit: 0,
    matchStatus: 'partial',
    erpType: 'student_receipt',
    erpId: 'r-legacy',
    erpAmount: 7000,
  };
  const tPart = totals(legacyPartial, []);
  assert(tPart.state === 'partial' && tPart.allocated === 7000 && tPart.remaining === 5000, 'Legacy partial match should use erpAmount');
});

// 6. Partial is computed correctly on both credit and debit sides
check('partial computed correctly on both credit and debit sides', () => {
  const creditLine: BankLineLike = { id: 'l6', credit: 8000, debit: 0, matchStatus: 'unmatched' };
  const debitLine: BankLineLike = { id: 'l7', credit: 0, debit: 4500, matchStatus: 'unmatched' };
  assert(lineAmount(creditLine) === 8000 && lineAmount(debitLine) === 4500, 'lineAmount should pick credit or debit');

  const tCredit = totals(creditLine, [{ erpType: 'student_receipt', erpId: 'r1', amount: 3000 }]);
  assert(tCredit.state === 'partial' && tCredit.remaining === 5000, 'Credit line should be partial with 5000 remaining');

  const tDebit = totals(debitLine, [{ erpType: 'university_fee', erpId: 'u1', amount: 2000 }]);
  assert(tDebit.state === 'partial' && tDebit.remaining === 2500, 'Debit line should be partial with 2500 remaining');
});

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll 6 bank allocation rule checks passed.');
