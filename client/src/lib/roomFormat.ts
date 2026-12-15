/**
 * Consistent display formatting for Meeting Rooms & Bookings across all roles.
 * Pure display helpers — never mutates database records.
 */

export function formatRoomName(name?: string | null): string {
  if (!name) return 'Meeting Room';
  const cleaned = String(name).trim().replace(/,+\s*$/, '').trim();
  return cleaned || 'Meeting Room';
}

export function formatRoomLocation(floor?: string | null): string {
  if (!floor) return '';
  return String(floor)
    .trim()
    .replace(/\bCalicut\s+Offce\b/gi, 'Calicut Office');
}

/**
 * Normalize any 24h ("17:00", "9:30") or 12h ("02:00 PM", "2:00pm") time string
 * into one consistent 12-hour format: "hh:mm AM" / "hh:mm PM".
 */
export function formatTime12h(timeStr?: string | null): string {
  if (!timeStr) return '—';
  const raw = String(timeStr).trim();
  if (!raw) return '—';
  const upper = raw.toUpperCase();
  const isPM = upper.includes('PM');
  const isAM = upper.includes('AM');
  const nums = upper.replace(/[APM\s]/g, '').split(':');
  let hours = parseInt(nums[0], 10);
  const minutes = parseInt(nums[1] || '0', 10);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return raw;

  if (isPM && hours < 12) hours += 12;
  if (isAM && hours === 12) hours = 0;

  const period = hours >= 12 ? 'PM' : 'AM';
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(displayHour).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${period}`;
}

/**
 * Format an ISO date string ("YYYY-MM-DD" or ISO timestamp) as "DD/MM/YYYY".
 */
export function formatDateDDMMYYYY(dateInput?: string | Date | null): string {
  if (!dateInput) return '—';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    const [y, m, d] = dateInput.trim().split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return String(dateInput);
  const d = String(dt.getDate()).padStart(2, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const y = dt.getFullYear();
  return `${d}/${m}/${y}`;
}

/**
 * Parse a "DD/MM/YYYY" string back into "YYYY-MM-DD", or return null if invalid.
 */
export function parseDDMMYYYYToISO(input: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function toLocalISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayLocalISO(): string {
  return toLocalISO(new Date());
}
