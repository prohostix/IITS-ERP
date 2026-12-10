import crypto from 'crypto';
import XLSX from 'xlsx';

export type ParsedRow = {
  txnDate: Date;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balanceAfter: number | null;
  rawRow: Record<string, unknown>;
};

export type ParseBankStatementResult = {
  rows: ParsedRow[];
  skipped: number;
  headerRowIndex: number;
  headers: string[];
};

type ColKey = 'date' | 'description' | 'reference' | 'debit' | 'credit' | 'balance' | 'amount' | 'drcr';

const HEADER_ALIASES: Record<ColKey, string[]> = {
  date: ['date', 'txndate', 'valuedate', 'transactiondate', 'postingdate', 'transdate'],
  description: ['description', 'narration', 'particulars', 'details', 'remarks', 'transactionremarks', 'transactiondetails'],
  reference: ['reference', 'refno', 'refnumber', 'chequeno', 'chqno', 'chqrefno', 'utr', 'utrno', 'transactionid', 'txnid', 'referenceno'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'withdrawalamt', 'dr', 'paidout', 'amountdebited', 'debitamount'],
  credit: ['credit', 'deposit', 'deposits', 'depositamt', 'cr', 'paidin', 'amountcredited', 'creditamount'],
  balance: ['balance', 'closingbalance', 'runningbalance', 'availablebalance'],
  amount: ['amount', 'txnamount', 'transactionamount'],
  drcr: ['drcr', 'type', 'crdr', 'debitcredit', 'indicator'],
};

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function matchHeaderKey(norm: string): ColKey | null {
  if (!norm) return null;
  for (const [key, aliases] of Object.entries(HEADER_ALIASES) as Array<[ColKey, string[]]>) {
    if (aliases.includes(norm)) return key;
  }
  return null;
}

function makeUtcDate(year: number, monthIndex: number, day: number): Date | null {
  if (year < 1990 || year > 2100 || monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(Date.UTC(year, monthIndex, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== monthIndex || d.getUTCDate() !== day) {
    return null;
  }
  return d;
}

export function parseBankDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return makeUtcDate(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    // Excel serial date (days since 1899-12-30)
    const epochMs = Date.UTC(1899, 11, 30);
    const d = new Date(epochMs + Math.floor(value) * 86400000);
    return makeUtcDate(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }

  const raw = String(value).trim();
  if (!raw) return null;

  // Numeric Excel serial passed as string
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const num = Number(raw);
    if (num > 20000 && num < 80000) {
      const epochMs = Date.UTC(1899, 11, 30);
      const d = new Date(epochMs + Math.floor(num) * 86400000);
      return makeUtcDate(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
  }

  // YYYY-MM-DD (or ISO prefix)
  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(raw);
  if (isoMatch) {
    return makeUtcDate(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  }

  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (with optional time suffix)
  const dmyMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s+.*)?$/.exec(raw);
  if (dmyMatch) {
    let year = Number(dmyMatch[3]);
    if (year < 100) year += 2000;
    return makeUtcDate(year, Number(dmyMatch[2]) - 1, Number(dmyMatch[1]));
  }

  // DD MMM YYYY or DD-MMM-YYYY or DD MMM YY
  const dMonYMatch = /^(\d{1,2})[\s\-/.]+([A-Za-z]{3,9})[\s\-/.,]+(\d{2,4})(?:\s+.*)?$/.exec(raw);
  if (dMonYMatch) {
    const mon = MONTH_MAP[dMonYMatch[2].toLowerCase()];
    if (mon !== undefined) {
      let year = Number(dMonYMatch[3]);
      if (year < 100) year += 2000;
      return makeUtcDate(year, mon, Number(dMonYMatch[1]));
    }
  }

  return null;
}

export function parseBankAmount(value: unknown): { amount: number | null; marker: 'dr' | 'cr' | null } {
  if (value === null || value === undefined || value === '') {
    return { amount: null, marker: null };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { amount: null, marker: null };
    return { amount: Math.abs(Math.round(value * 100) / 100), marker: value < 0 ? 'dr' : null };
  }

  let s = String(value).trim();
  if (!s || s === '-' || s === '--' || s.toLowerCase() === 'nil') {
    return { amount: null, marker: null };
  }

  let marker: 'dr' | 'cr' | null = null;
  if (/\b(dr|debit)\.?$/i.test(s)) {
    marker = 'dr';
    s = s.replace(/\b(dr|debit)\.?$/i, '').trim();
  } else if (/\b(cr|credit)\.?$/i.test(s)) {
    marker = 'cr';
    s = s.replace(/\b(cr|credit)\.?$/i, '').trim();
  } else if (/^\(.*\)$/.test(s)) {
    marker = 'dr';
    s = s.slice(1, -1).trim();
  }

  // Strip currency symbols (₹, Rs., INR, $, etc.), commas, and spaces
  s = s.replace(/(?:rs\.?|inr|₹|\$|€|£)/gi, '').replace(/[,\s]/g, '');
  if (!s) return { amount: null, marker };

  const num = Number(s);
  if (!Number.isFinite(num)) return { amount: null, marker };
  if (num < 0 && !marker) marker = 'dr';
  return { amount: Math.abs(Math.round(num * 100) / 100), marker };
}

function formatIsoDate(d: Date): string {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function computeRowHash(row: {
  txnDate: Date;
  debit: number;
  credit: number;
  description: string;
  reference: string | null;
  balanceAfter: number | null;
}): string {
  const normDesc = String(row.description || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  const normRef = String(row.reference || '')
    .trim()
    .toLowerCase();
  const bal = row.balanceAfter !== null && row.balanceAfter !== undefined ? Number(row.balanceAfter).toFixed(2) : '';
  const payload = [
    formatIsoDate(row.txnDate),
    Number(row.debit || 0).toFixed(2),
    Number(row.credit || 0).toFixed(2),
    normDesc,
    normRef,
    bal,
  ].join('|');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function parseBankStatementFile(filePath: string): ParseBankStatementResult {
  const workbook = XLSX.readFile(filePath, { raw: true, cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('Bank statement file contains no sheets');
  }
  const sheet = workbook.Sheets[sheetName];
  const matrix: unknown[][] = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    blankrows: true,
    raw: true,
  }) as unknown[][];

  const scanLimit = Math.min(15, matrix.length);
  let headerRowIndex = -1;
  let colMap: Partial<Record<ColKey, number>> = {};
  let headers: string[] = [];
  const sampleFirstNonEmptyHeaders: string[] = [];

  for (let i = 0; i < scanLimit; i++) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const candidateMap: Partial<Record<ColKey, number>> = {};
    const rowLabels = row.map((c) => String(c ?? '').trim());
    if (sampleFirstNonEmptyHeaders.length === 0 && rowLabels.some(Boolean)) {
      sampleFirstNonEmptyHeaders.push(...rowLabels.filter(Boolean));
    }

    for (let colIdx = 0; colIdx < row.length; colIdx++) {
      const key = matchHeaderKey(normalizeHeader(row[colIdx]));
      if (key && candidateMap[key] === undefined) {
        candidateMap[key] = colIdx;
      }
    }

    const recognisedCount = Object.keys(candidateMap).length;
    if (recognisedCount >= 3) {
      headerRowIndex = i;
      colMap = candidateMap;
      headers = rowLabels;
      break;
    }
  }

  if (headerRowIndex === -1 || colMap.date === undefined || colMap.description === undefined) {
    const seen = headers.length > 0 ? headers.filter(Boolean) : sampleFirstNonEmptyHeaders;
    throw new Error(
      `Could not map bank statement headers (requires Date and Description). Headers seen: ${seen.length > 0 ? seen.join(', ') : '(none)'}`
    );
  }

  const rows: ParsedRow[] = [];
  let skipped = 0;
  let stoppedAtFooter = false;

  for (let i = headerRowIndex + 1; i < matrix.length; i++) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const isCompletelyBlank = row.every((cell) => String(cell ?? '').trim() === '');

    if (stoppedAtFooter) {
      if (!isCompletelyBlank) skipped++;
      continue;
    }

    if (isCompletelyBlank) {
      continue;
    }

    const rawDate = row[colMap.date];
    const rawDesc = row[colMap.description];
    const dateStr = String(rawDate ?? '').trim();
    const descStr = String(rawDesc ?? '').trim();

    // Stop at first row where BOTH date and description are empty (bank footer / summary block)
    if (!dateStr && !descStr) {
      stoppedAtFooter = true;
      skipped++;
      continue;
    }

    const txnDate = parseBankDate(rawDate);
    if (!txnDate) {
      skipped++;
      continue;
    }

    let debit = 0;
    let credit = 0;

    const parsedDebit = colMap.debit !== undefined ? parseBankAmount(row[colMap.debit]) : { amount: null, marker: null };
    const parsedCredit = colMap.credit !== undefined ? parseBankAmount(row[colMap.credit]) : { amount: null, marker: null };

    if (parsedDebit.amount !== null && parsedDebit.amount > 0 && parsedCredit.amount !== null && parsedCredit.amount > 0) {
      // Ambiguous row with both debit and credit non-zero
      skipped++;
      continue;
    }

    if (parsedDebit.amount !== null && parsedDebit.amount > 0) {
      if (parsedDebit.marker === 'cr') {
        credit = parsedDebit.amount;
      } else {
        debit = parsedDebit.amount;
      }
    } else if (parsedCredit.amount !== null && parsedCredit.amount > 0) {
      if (parsedCredit.marker === 'dr') {
        debit = parsedCredit.amount;
      } else {
        credit = parsedCredit.amount;
      }
    } else if (colMap.amount !== undefined) {
      const parsedAmt = parseBankAmount(row[colMap.amount]);
      const drcrVal = colMap.drcr !== undefined ? String(row[colMap.drcr] ?? '').trim().toLowerCase() : '';
      const marker =
        parsedAmt.marker ||
        (drcrVal.startsWith('cr') || drcrVal === 'credit' ? 'cr' : drcrVal.startsWith('dr') || drcrVal === 'debit' ? 'dr' : null);
      if (parsedAmt.amount !== null && parsedAmt.amount > 0 && marker) {
        if (marker === 'cr') credit = parsedAmt.amount;
        else debit = parsedAmt.amount;
      }
    }

    // Exactly one of debit or credit must be non-zero
    if ((debit > 0 && credit > 0) || (debit <= 0 && credit <= 0)) {
      skipped++;
      continue;
    }

    const rawRef = colMap.reference !== undefined ? String(row[colMap.reference] ?? '').trim() : '';
    const parsedBal = colMap.balance !== undefined ? parseBankAmount(row[colMap.balance]) : { amount: null, marker: null };
    const balanceAfter =
      parsedBal.amount !== null
        ? parsedBal.marker === 'dr'
          ? -parsedBal.amount
          : parsedBal.amount
        : null;

    const rawRow: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c] || `col_${c}`;
      rawRow[h] = row[c] ?? '';
    }

    rows.push({
      txnDate,
      description: descStr || '(No description)',
      reference: rawRef || null,
      debit,
      credit,
      balanceAfter,
      rawRow,
    });
  }

  return {
    rows,
    skipped,
    headerRowIndex,
    headers: headers.filter(Boolean),
  };
}
