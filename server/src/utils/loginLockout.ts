interface AttemptBucket {
  count: number;
  firstAttemptAt: number;
  lockedUntil: number | null;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

const accountBuckets = new Map<string, AttemptBucket>();
const ipBuckets = new Map<string, AttemptBucket>();

function getConfig() {
  return {
    maxAttempts: Math.max(1, Number(process.env.LOGIN_MAX_ATTEMPTS || DEFAULT_MAX_ATTEMPTS) || DEFAULT_MAX_ATTEMPTS),
    windowMs: Math.max(1000, Number(process.env.LOGIN_WINDOW_MS || DEFAULT_WINDOW_MS) || DEFAULT_WINDOW_MS),
    lockoutMs: Math.max(1000, Number(process.env.LOGIN_LOCKOUT_MS || DEFAULT_LOCKOUT_MS) || DEFAULT_LOCKOUT_MS),
  };
}

function checkBucket(map: Map<string, AttemptBucket>, key: string, now: number): { locked: boolean; retryAfterSeconds: number } {
  const b = map.get(key);
  if (!b) return { locked: false, retryAfterSeconds: 0 };
  if (b.lockedUntil && b.lockedUntil > now) {
    return { locked: true, retryAfterSeconds: Math.ceil((b.lockedUntil - now) / 1000) };
  }
  if (b.lockedUntil && b.lockedUntil <= now) {
    map.delete(key);
  }
  return { locked: false, retryAfterSeconds: 0 };
}

function recordBucketFailure(map: Map<string, AttemptBucket>, key: string, now: number): boolean {
  const { maxAttempts, windowMs, lockoutMs } = getConfig();
  const existing = map.get(key);
  if (!existing || now - existing.firstAttemptAt > windowMs) {
    const locked = maxAttempts <= 1;
    map.set(key, {
      count: 1,
      firstAttemptAt: now,
      lockedUntil: locked ? now + lockoutMs : null,
    });
    return locked;
  }
  existing.count += 1;
  if (existing.count >= maxAttempts) {
    existing.lockedUntil = now + lockoutMs;
    return true;
  }
  return false;
}

export function normalizeAccountKey(identifier: string): string {
  return (identifier || '').trim().toLowerCase();
}

function makeIpAccountKey(ip: string, normAcct: string): string {
  if (!ip) return '';
  return normAcct ? `${ip}::${normAcct}` : ip;
}

export function checkLoginLockout(accountKey: string, ip: string): { locked: boolean; retryAfterSeconds: number; scope?: 'account' | 'ip' } {
  const now = Date.now();
  const normAcct = normalizeAccountKey(accountKey);
  if (normAcct) {
    const acct = checkBucket(accountBuckets, normAcct, now);
    if (acct.locked) return { ...acct, scope: 'account' };
  }
  const ipKey = makeIpAccountKey(ip, normAcct);
  if (ipKey) {
    const ipCheck = checkBucket(ipBuckets, ipKey, now);
    if (ipCheck.locked) return { ...ipCheck, scope: 'ip' };
  }
  return { locked: false, retryAfterSeconds: 0 };
}

export function recordFailedLogin(accountKey: string, ip: string): { lockedNow: boolean } {
  const now = Date.now();
  const normAcct = normalizeAccountKey(accountKey);
  let lockedNow = false;
  if (normAcct) {
    lockedNow = recordBucketFailure(accountBuckets, normAcct, now) || lockedNow;
  }
  const ipKey = makeIpAccountKey(ip, normAcct);
  if (ipKey) {
    lockedNow = recordBucketFailure(ipBuckets, ipKey, now) || lockedNow;
  }
  return { lockedNow };
}

export function clearLoginFailures(accountKey: string, ip: string): void {
  const normAcct = normalizeAccountKey(accountKey);
  if (normAcct) accountBuckets.delete(normAcct);
  const ipKey = makeIpAccountKey(ip, normAcct);
  if (ipKey) ipBuckets.delete(ipKey);
}

export function resetAllLoginLockouts(): void {
  accountBuckets.clear();
  ipBuckets.clear();
}
