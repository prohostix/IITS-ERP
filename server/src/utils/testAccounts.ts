export interface TestAccountCandidate {
  isTest?: boolean | null;
  name?: string | null;
  email?: string | null;
  userId?: string | null;
  remarks?: string | null;
}

export const TEST_ACCOUNT_NAME_PATTERNS: RegExp[] = [
  /\btest\b/i,
  /^test[\d_\-\s]/i,
  /[\s._-]test\d*$/i,
  /\bdummy\b/i,
  /\bqa[\s._-]?user\b/i,
  /\bdemo[\s._-]?user\b/i,
  /\bsample[\s._-]?user\b/i,
  /\btraining\s*check\b/i,
  /^24\/11\s*test/i,
];

export const TEST_ACCOUNT_EMAIL_PATTERNS: RegExp[] = [
  /^test[\d._-]*@/i,
  /[.+_-]test\d*@/i,
  /@example\.(com|org|net)$/i,
  /@test\.(com|local|internal)$/i,
  /^(qazswx|qazxse|qwert|zxc|123)@gmail\.com$/i,
];

/**
 * Determines whether a user/employee record is a test account based on an explicit
 * `isTest` flag or known test name/email patterns. Used to exclude test accounts
 * from payroll runs and headcount without deleting any records.
 */
export function isTestAccount(candidate: TestAccountCandidate | null | undefined): boolean {
  if (!candidate) return false;
  if (candidate.isTest === true) return true;

  const name = (candidate.name || '').trim();
  const email = (candidate.email || '').trim();
  const userId = (candidate.userId || '').trim();

  if (name && TEST_ACCOUNT_NAME_PATTERNS.some((re) => re.test(name))) {
    return true;
  }
  if (email && TEST_ACCOUNT_EMAIL_PATTERNS.some((re) => re.test(email))) {
    return true;
  }
  if (userId && /^test[-_\d]/i.test(userId)) {
    return true;
  }
  return false;
}

export function excludeTestAccounts<T extends TestAccountCandidate>(users: T[]): T[] {
  return users.filter((u) => !isTestAccount(u));
}
