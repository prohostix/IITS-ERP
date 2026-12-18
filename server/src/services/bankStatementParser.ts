import crypto from 'crypto';
import XLSX from 'xlsx';

export type SideSource = 'marker' | 'column' | 'drcr' | 'sign' | 'assumed';
export type SideOverride = 'detected' | 'credit' | 'debit';

export type SideSummary = {
  rows: number;
  creditRows: number;
  creditTotal: number;
  debitRows: number;
  debitTotal: number;
  oneSided: boolean;
  singleAmountColumn: boolean;
};

export type ParsedRow = {
  txnDate: Date;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balanceAfter: number | null;
  sideSource: SideSource;
  rawRow: Record<string, unknown>;
};

export type ParseBankStatementResult = {
  rows: ParsedRow[];
  skipped: number;
  headerRowIndex: number;
  headers: string[];
  sideSummary: SideSummary;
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

export function parseBankAmount(value: unknown): {
  amount: number | null;
  marker: 'dr' | 'cr' | null;
  markerKind: 'marker' | 'sign' | null;
} {
  if (value === null || value === undefined || value === '') {
    return { amount: null, marker: null, markerKind: null };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { amount: null, marker: null, markerKind: null };
    return {
      amount: Math.abs(Math.round(value * 100) / 100),
      marker: value < 0 ? 'dr' : null,
      markerKind: value < 0 ? 'sign' : null,
    };
  }

  let s = String(value).trim();
  if (!s || s === '-' || s === '--' || s.toLowerCase() === 'nil') {
    return { amount: null, marker: null, markerKind: null };
  }

  let marker: 'dr' | 'cr' | null = null;
  let markerKind: 'marker' | 'sign' | null = null;
  if (/\b(dr|debit)\.?$/i.test(s)) {
    marker = 'dr';
    markerKind = 'marker';
    s = s.replace(/\b(dr|debit)\.?$/i, '').trim();
  } else if (/\b(cr|credit)\.?$/i.test(s)) {
    marker = 'cr';
    markerKind = 'marker';
    s = s.replace(/\b(cr|credit)\.?$/i, '').trim();
  } else if (/^\(.*\)$/.test(s)) {
    marker = 'dr';
    markerKind = 'sign';
    s = s.slice(1, -1).trim();
  }

  // Strip currency symbols (₹, Rs., INR, $, etc.), commas, and spaces
  s = s.replace(/(?:rs\.?|inr|₹|\$|€|£)/gi, '').replace(/[,\s]/g, '');
  if (!s) return { amount: null, marker, markerKind };

  const num = Number(s);
  if (!Number.isFinite(num)) return { amount: null, marker, markerKind };
  if (num < 0 && !marker) {
    marker = 'dr';
    markerKind = 'sign';
  }
  return { amount: Math.abs(Math.round(num * 100) / 100), marker, markerKind };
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function applySideOverride<T extends ParsedRow>(
  rows: T[],
  override: SideOverride = 'detected'
): Array<T & { rowHash: string; overridden: boolean }> {
  return rows.map((r) => {
    let debit = r.debit;
    let credit = r.credit;
    let overridden = false;
    const amount = r.credit > 0 ? r.credit : r.debit;

    if (override === 'credit') {
      if (r.debit > 0) overridden = true;
      credit = amount;
      debit = 0;
    } else if (override === 'debit') {
      if (r.credit > 0) overridden = true;
      debit = amount;
      credit = 0;
    }

    const updated = {
      ...r,
      debit,
      credit,
      overridden,
    };
    return {
      ...updated,
      rowHash: computeRowHash(updated),
    };
  });
}

function readCellDisplayedText(sheet: XLSX.WorkSheet, rowIdx: number, colIdx: number, fallback: unknown): string {
  const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });
  const cell = sheet[addr];
  if (cell) {
    if (typeof cell.w === 'string' && cell.w.trim() !== '') {
      return cell.w.trim();
    }
    if (cell.v !== null && cell.v !== undefined && cell.v !== '') {
      // Avoid scientific notation for large integer references if cell.w wasn't populated
      if (typeof cell.v === 'number' && Number.isInteger(cell.v)) {
        return cell.v.toFixed(0);
      }
      return String(cell.v).trim();
    }
  }
  if (typeof fallback === 'number' && Number.isInteger(fallback)) {
    return fallback.toFixed(0);
  }
  return String(fallback ?? '').trim();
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
  let anyValueHadMarker = false;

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
    let sideSource: SideSource = 'column';

    const parsedDebit =
      colMap.debit !== undefined
        ? parseBankAmount(row[colMap.debit])
        : { amount: null, marker: null, markerKind: null };
    const parsedCredit =
      colMap.credit !== undefined
        ? parseBankAmount(row[colMap.credit])
        : { amount: null, marker: null, markerKind: null };

    if (parsedDebit.markerKind === 'marker' || parsedCredit.markerKind === 'marker') {
      anyValueHadMarker = true;
    }

    if (parsedDebit.amount !== null && parsedDebit.amount > 0 && parsedCredit.amount !== null && parsedCredit.amount > 0) {
      // Ambiguous row with both debit and credit non-zero
      skipped++;
      continue;
    }

    if (parsedDebit.amount !== null && parsedDebit.amount > 0) {
      if (parsedDebit.marker === 'cr') {
        credit = parsedDebit.amount;
        sideSource = 'marker';
      } else {
        debit = parsedDebit.amount;
        sideSource = parsedDebit.markerKind === 'marker' ? 'marker' : 'column';
      }
    } else if (parsedCredit.amount !== null && parsedCredit.amount > 0) {
      if (parsedCredit.marker === 'dr') {
        debit = parsedCredit.amount;
        sideSource = parsedCredit.markerKind || 'marker';
      } else {
        credit = parsedCredit.amount;
        sideSource = parsedCredit.markerKind === 'marker' ? 'marker' : 'column';
      }
    } else if (colMap.amount !== undefined) {
      const parsedAmt = parseBankAmount(row[colMap.amount]);
      if (parsedAmt.markerKind === 'marker') anyValueHadMarker = true;
      const drcrVal = colMap.drcr !== undefined ? String(row[colMap.drcr] ?? '').trim().toLowerCase() : '';
      const drcrMarker: 'cr' | 'dr' | null =
        drcrVal.startsWith('cr') || drcrVal === 'credit'
          ? 'cr'
          : drcrVal.startsWith('dr') || drcrVal === 'debit'
            ? 'dr'
            : null;
      const marker = parsedAmt.marker || drcrMarker;
      if (parsedAmt.amount !== null && parsedAmt.amount > 0) {
        if (marker === 'cr') {
          credit = parsedAmt.amount;
          sideSource = parsedAmt.marker ? (parsedAmt.markerKind || 'marker') : 'drcr';
        } else if (marker === 'dr') {
          debit = parsedAmt.amount;
          sideSource = parsedAmt.marker ? (parsedAmt.markerKind || 'marker') : 'drcr';
        } else if (colMap.drcr === undefined) {
          // Single Amount column with no Dr/Cr indicator column and no Cr/Dr marker
          debit = parsedAmt.amount;
          sideSource = 'assumed';
        }
      }
    }

    // Exactly one of debit or credit must be non-zero
    if ((debit > 0 && credit > 0) || (debit <= 0 && credit <= 0)) {
      skipped++;
      continue;
    }

    const rawRef =
      colMap.reference !== undefined
        ? readCellDisplayedText(sheet, i, colMap.reference, row[colMap.reference])
        : '';
    const parsedBal =
      colMap.balance !== undefined
        ? parseBankAmount(row[colMap.balance])
        : { amount: null, marker: null, markerKind: null };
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
      sideSource,
      rawRow,
    });
  }

  let creditRows = 0;
  let creditTotal = 0;
  let debitRows = 0;
  let debitTotal = 0;
  for (const r of rows) {
    if (r.credit > 0) {
      creditRows++;
      creditTotal += r.credit;
    } else if (r.debit > 0) {
      debitRows++;
      debitTotal += r.debit;
    }
  }

  const hasSingleSideColumnOnly =
    colMap.amount !== undefined ||
    ((colMap.debit !== undefined) !== (colMap.credit !== undefined));
  const singleAmountColumn = hasSingleSideColumnOnly && colMap.drcr === undefined && !anyValueHadMarker;
  const oneSided = rows.length > 0 && (creditRows === 0 || debitRows === 0);

  return {
    rows,
    skipped,
    headerRowIndex,
    headers: headers.filter(Boolean),
    sideSummary: {
      rows: rows.length,
      creditRows,
      creditTotal: round2(creditTotal),
      debitRows,
      debitTotal: round2(debitTotal),
      oneSided,
      singleAmountColumn,
    },
  };
}
