// Normalisation used by the client referral duplicate rule.
// Two referrals are the same client for the same product when either the
// normalised email or the normalised phone matches.

export function normalizeEmail(raw?: string | null): string | null {
  if (raw === undefined || raw === null) return null;
  const value = String(raw).trim().toLowerCase();
  return value.length > 0 ? value : null;
}

// Digits only, leading zeros dropped, a leading 91 country code dropped, then
// the last 10 digits are the number. "+91 98765 43210", "09876543210",
// "0091-9876543210" and "9876543210" all become "9876543210".
export function normalizePhone(raw?: string | null): string | null {
  if (raw === undefined || raw === null) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.length === 0) return null;
  digits = digits.replace(/^0+/, '');
  if (digits.length > 10 && digits.startsWith('91')) digits = digits.slice(-10);
  return digits.length > 0 ? digits : null;
}
