/**
 * Unified Indian Rupee (INR) currency formatting (Lakh / Crore notation).
 * Used across Finance, CEO, and reporting dashboards for consistent units.
 */
export function formatINRLakh(value: number | null | undefined): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num === 0) return '₹0';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);

  if (abs >= 1_00_00_000) {
    return `${sign}₹${(abs / 1_00_00_000).toFixed(2)} Cr`;
  }
  if (abs >= 1_00_000) {
    return `${sign}₹${(abs / 1_00_000).toFixed(2)} L`;
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

export function formatINRFull(value: number | null | undefined): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}
