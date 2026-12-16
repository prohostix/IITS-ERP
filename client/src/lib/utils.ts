import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDateDMY(value?: string | Date | null): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const dd = String(value.getDate()).padStart(2, '0');
    const mm = String(value.getMonth() + 1).padStart(2, '0');
    const yyyy = value.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  const raw = String(value).trim();
  if (!raw) return '';
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(raw);
  if (isoDateMatch) {
    const [, yyyy, mm, dd] = isoDateMatch;
    const m = Number(mm);
    const d = Number(dd);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${dd}/${mm}/${yyyy}`;
    }
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = parsed.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Formats a visitor's check-out timestamp in Asia/Kolkata (12-hour with am/pm).
 * Prefers the UTC DateTime `checkOutAt` so legacy UTC `checkOutTime` strings display
 * accurately in IST without mutating stored data. Includes the IST date (e.g. "3 Dec, 3:04 pm")
 * when check-out occurs on a different calendar day from check-in.
 */
export function formatVisitorCheckOut(visitor?: {
  checkOutAt?: string | Date | null;
  checkOutTime?: string | null;
  checkInAt?: string | Date | null;
  visitDate?: string | Date | null;
} | null): string {
  if (!visitor) return '';
  if (visitor.checkOutAt) {
    const outDate = visitor.checkOutAt instanceof Date ? visitor.checkOutAt : new Date(visitor.checkOutAt);
    if (!Number.isNaN(outDate.getTime())) {
      const timeStr = outDate
        .toLocaleTimeString('en-IN', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: 'Asia/Kolkata',
        })
        .toLowerCase();

      const outDayIST = outDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      let inDayIST = '';
      if (visitor.checkInAt) {
        const inDate = visitor.checkInAt instanceof Date ? visitor.checkInAt : new Date(visitor.checkInAt);
        if (!Number.isNaN(inDate.getTime())) {
          inDayIST = inDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        }
      } else if (visitor.visitDate) {
        const vd = visitor.visitDate instanceof Date ? visitor.visitDate.toISOString() : String(visitor.visitDate);
        inDayIST = vd.slice(0, 10);
      }

      if (inDayIST && outDayIST !== inDayIST) {
        const dateLabel = outDate.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          timeZone: 'Asia/Kolkata',
        });
        return `${dateLabel}, ${timeStr}`;
      }
      return timeStr;
    }
  }
  return visitor.checkOutTime || '';
}
