import { useState, useEffect, useCallback } from 'react';
import {
  Upload,
  Download,
  RefreshCw,
  Link2,
  Unlink,
  Ban,
  CheckCircle2,
  Search,
  FileSpreadsheet,
  Loader2,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { cn, formatDateDMY } from '@/lib/utils';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';

// Static file in client/public/templates. Versioned so browsers do not serve a stale copy.
const TEMPLATE_URL = `${import.meta.env.BASE_URL}templates/bank-statement-template-v1.xlsx`;

interface BankTransactionRow {
  id: string;
  statementId: string;
  bankAccountLabel: string;
  txnDate: string;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balanceAfter: number | null;
  matchStatus: 'unmatched' | 'matched' | 'ignored';
  erpType: string | null;
  erpId: string | null;
  erpAmount: number | null;
  matchedReference: string | null;
  matchedAt: string | null;
  remarks: string | null;
}

interface Totals {
  credit: number;
  debit: number;
  matchedCount: number;
  unmatchedCount: number;
  ignoredCount: number;
  matchedAmount: number;
  unmatchedAmount: number;
}

interface CandidateItem {
  erpType: string;
  erpId: string;
  amount: number;
  date: string;
  reference: string | null;
  label: string;
  direction: 'in' | 'out';
  score: number;
}

interface PreviewRow {
  txnDate: string;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balanceAfter: number | null;
  isDuplicate: boolean;
}

function toIsoDateInput(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getDefaultDateRange(): { from: string; to: string } {
  const today = new Date();
  const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { from: toIsoDateInput(weekAgo), to: toIsoDateInput(today) };
}

function formatMoney(n: number | null | undefined): string {
  const val = Number(n || 0);
  return `₹${val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'matched':
      return 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30';
    case 'ignored':
      return 'bg-slate-500/15 text-slate-700 border-slate-500/30';
    default:
      return 'bg-amber-500/15 text-amber-700 border-amber-500/30';
  }
}

function erpTypeLabel(t: string | null): string {
  switch (t) {
    case 'wallet_topup':
      return 'Wallet Top-Up';
    case 'student_receipt':
      return 'Student Receipt';
    case 'invoice_payment':
      return 'Invoice Payment';
    case 'university_fee':
      return 'University Fee';
    case 'expense_reimbursement':
      return 'Expense Reimbursement';
    default:
      return t || '—';
  }
}

export function BankReconciliationPanel() {
  const { hasRole } = useAuth();
  const canWrite = hasRole(['finance_admin', 'finance', 'superadmin', 'org_admin']);
  const defaults = getDefaultDateRange();
  const [fromDate, setFromDate] = useState(defaults.from);
  const [toDate, setToDate] = useState(defaults.to);
  const [statusFilter, setStatusFilter] = useState<'all' | 'unmatched' | 'matched' | 'ignored'>('all');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<BankTransactionRow[]>([]);
  const [totals, setTotals] = useState<Totals>({
    credit: 0,
    debit: 0,
    matchedCount: 0,
    unmatchedCount: 0,
    ignoredCount: 0,
    matchedAmount: 0,
    unmatchedAmount: 0,
  });
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(false);

  // Upload statement dialog state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [bankAccountLabel, setBankAccountLabel] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [previewData, setPreviewData] = useState<{
    parsed: number;
    skipped: number;
    duplicates: number;
    preview: PreviewRow[];
  } | null>(null);

  // Match dialog state
  const [matchingRow, setMatchingRow] = useState<BankTransactionRow | null>(null);
  const [candidatesList, setCandidatesList] = useState<CandidateItem[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState<CandidateItem | null>(null);
  const [matchRemarks, setMatchRemarks] = useState('');
  const [confirmMismatch, setConfirmMismatch] = useState(false);
  const [matchSubmitting, setMatchSubmitting] = useState(false);

  // Ignore dialog state
  const [ignoringRow, setIgnoringRow] = useState<BankTransactionRow | null>(null);
  const [ignoreRemarks, setIgnoreRemarks] = useState('');
  const [ignoreSubmitting, setIgnoreSubmitting] = useState(false);

  const fetchTransactions = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (fromDate) params.set('from', fromDate);
        if (toDate) params.set('to', toDate);
        params.set('status', statusFilter);
        params.set('page', String(targetPage));
        params.set('limit', '50');
        const res = await api.get(`/finance/bank-reconciliation/transactions?${params.toString()}`);
        setRows(res.data?.data || []);
        if (res.data?.totals) setTotals(res.data.totals);
        if (res.data?.pagination) setPagination(res.data.pagination);
        setPage(targetPage);
      } catch (err: any) {
        toast.error(err?.response?.data?.message || 'Failed to load bank transactions');
      } finally {
        setLoading(false);
      }
    },
    [fromDate, toDate, statusFilter, page]
  );

  useEffect(() => {
    fetchTransactions(1);
  }, [fromDate, toDate, statusFilter]);

  const handlePreviewStatement = async () => {
    if (!selectedFile) {
      toast.error('Please select a statement file (.xlsx, .xls, or .csv)');
      return;
    }
    if (!bankAccountLabel.trim()) {
      toast.error('Please enter a bank account label');
      return;
    }
    setPreviewLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('bankAccountLabel', bankAccountLabel.trim());
      fd.append('dryRun', 'true');
      const res = await api.post('/finance/bank-reconciliation/import', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setPreviewData(res.data?.data || null);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to parse statement preview');
      setPreviewData(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!selectedFile || !bankAccountLabel.trim()) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('bankAccountLabel', bankAccountLabel.trim());
      fd.append('dryRun', 'false');
      const res = await api.post('/finance/bank-reconciliation/import', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const d = res.data?.data;
      toast.success(
        `Imported ${d?.importedRows ?? 0} rows (${d?.duplicateRows ?? 0} duplicates, ${d?.skippedRows ?? 0} skipped)`
      );
      setUploadOpen(false);
      setSelectedFile(null);
      setBankAccountLabel('');
      setPreviewData(null);
      fetchTransactions(1);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to import bank statement');
    } finally {
      setImporting(false);
    }
  };

  const loadCandidates = useCallback(async (rowId: string, q = '') => {
    setCandidatesLoading(true);
    try {
      const params = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      const res = await api.get(`/finance/bank-reconciliation/transactions/${rowId}/candidates${params}`);
      setCandidatesList(res.data?.data || []);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load match candidates');
    } finally {
      setCandidatesLoading(false);
    }
  }, []);

  const openMatchDialog = (row: BankTransactionRow) => {
    setMatchingRow(row);
    setSelectedCandidate(null);
    setCandidateSearch('');
    setMatchRemarks(row.remarks || '');
    setConfirmMismatch(false);
    loadCandidates(row.id, '');
  };

  const handleConfirmMatch = async () => {
    if (!matchingRow || !selectedCandidate) {
      toast.error('Please select an ERP record to link');
      return;
    }
    const bankAmt = matchingRow.credit > 0 ? matchingRow.credit : matchingRow.debit;
    const hasMismatch = Math.abs(bankAmt - selectedCandidate.amount) > 1;
    if (hasMismatch && (!confirmMismatch || !matchRemarks.trim())) {
      toast.error('Amount differs by more than ₹1. Confirm mismatch and enter remarks.');
      return;
    }

    setMatchSubmitting(true);
    try {
      await api.post(`/finance/bank-reconciliation/transactions/${matchingRow.id}/match`, {
        erpType: selectedCandidate.erpType,
        erpId: selectedCandidate.erpId,
        remarks: matchRemarks.trim() || undefined,
        confirmAmountMismatch: hasMismatch ? confirmMismatch : false,
      });
      toast.success('Bank line linked to ERP record');
      setMatchingRow(null);
      fetchTransactions(page);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to link bank transaction');
    } finally {
      setMatchSubmitting(false);
    }
  };

  const handleUnmatch = async (row: BankTransactionRow) => {
    try {
      await api.post(`/finance/bank-reconciliation/transactions/${row.id}/unmatch`, {});
      toast.success('Bank line unmatched');
      fetchTransactions(page);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to unmatch');
    }
  };

  const handleConfirmIgnore = async () => {
    if (!ignoringRow) return;
    setIgnoreSubmitting(true);
    try {
      await api.post(`/finance/bank-reconciliation/transactions/${ignoringRow.id}/ignore`, {
        remarks: ignoreRemarks.trim() || undefined,
      });
      toast.success('Bank line marked as ignored');
      setIgnoringRow(null);
      setIgnoreRemarks('');
      fetchTransactions(page);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to ignore bank line');
    } finally {
      setIgnoreSubmitting(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const params = new URLSearchParams();
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      params.set('status', statusFilter);
      const res = await api.get(`/finance/bank-reconciliation/report/export?${params.toString()}`, {
        responseType: 'blob',
      });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `bank-reconciliation-${fromDate || 'all'}-to-${toDate || 'all'}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to export CSV');
    }
  };

  const matchingBankAmount = matchingRow ? (matchingRow.credit > 0 ? matchingRow.credit : matchingRow.debit) : 0;
  const selectedHasMismatch =
    selectedCandidate !== null && Math.abs(matchingBankAmount - selectedCandidate.amount) > 1;

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-xl flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-primary" />
                Bank Reconciliation
              </CardTitle>
              <CardDescription>
                Upload daily bank statements and link lines to existing ERP transactions. Linking records audit status only and never moves money.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleExportCsv} className="gap-1.5">
                <Download className="w-4 h-4" />
                Export CSV
              </Button>
              <Button variant="outline" size="sm" className="gap-1.5" asChild>
                <a href={TEMPLATE_URL} download>
                  <FileSpreadsheet className="w-4 h-4" />
                  Download Template
                </a>
              </Button>
              {canWrite && (
                <Button size="sm" onClick={() => setUploadOpen(true)} className="gap-1.5">
                  <Upload className="w-4 h-4" />
                  Upload Statement
                </Button>
              )}
            </div>
          </div>
          {!canWrite && (
            <p className="text-xs text-muted-foreground pt-1">
              You can view and export this report. Uploading statements and matching are limited to the finance team.
            </p>
          )}
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs">From Date</Label>
              <Input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-9 w-40 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">To Date</Label>
              <Input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-9 w-40 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Status</Label>
              <Select
                value={statusFilter}
                onValueChange={(v: 'all' | 'unmatched' | 'matched' | 'ignored') => setStatusFilter(v)}
              >
                <SelectTrigger className="h-9 w-40 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="unmatched">Unmatched</SelectItem>
                  <SelectItem value="matched">Matched</SelectItem>
                  <SelectItem value="ignored">Ignored</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchTransactions(page)}
              disabled={loading}
              className="h-9 gap-1.5"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              Refresh
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Total Credits (In)</p>
            <p className="text-lg font-bold text-emerald-700 mt-1">{formatMoney(totals.credit)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Total Debits (Out)</p>
            <p className="text-lg font-bold text-rose-700 mt-1">{formatMoney(totals.debit)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Matched ({totals.matchedCount})</p>
            <p className="text-lg font-bold text-foreground mt-1">{formatMoney(totals.matchedAmount)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Unmatched ({totals.unmatchedCount})</p>
            <p className="text-lg font-bold text-amber-700 mt-1">{formatMoney(totals.unmatchedAmount)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Ignored Lines</p>
            <p className="text-lg font-bold text-muted-foreground mt-1">{totals.ignoredCount}</p>
          </CardContent>
        </Card>
      </div>

      {/* Transactions Table */}
      <Card>
        <CardContent className="p-0">
          {loading && rows.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">Loading transactions...</div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              No bank transactions found for the selected filter. Upload a bank statement to begin.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-muted-foreground">
                    <th className="py-2.5 px-2 font-semibold">Date</th>
                    <th className="py-2.5 px-2 font-semibold">Description</th>
                    <th className="py-2.5 px-2 font-semibold">Reference</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Debit</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Credit</th>
                    <th className="py-2.5 px-2 font-semibold">Status</th>
                    <th className="py-2.5 px-2 font-semibold">Matched ERP</th>
                    <th className="py-2.5 px-2 font-semibold">Remarks</th>
                    {canWrite && (
                      <th className="py-2.5 px-2 font-semibold text-right sticky right-0 z-10 bg-card shadow-[-8px_0_8px_-8px_rgba(15,23,42,0.18)]">
                        <span aria-hidden className="pointer-events-none absolute inset-0 bg-muted/40" />
                        <span className="relative">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="group border-b last:border-b-0 hover:bg-muted/30">
                      <td className="py-2.5 px-2 whitespace-nowrap">{formatDateDMY(row.txnDate)}</td>
                      <td className="py-2.5 px-2 max-w-[260px]">
                        <div className="font-medium break-words">{row.description}</div>
                        {row.bankAccountLabel && (
                          <div className="text-[10px] text-muted-foreground">{row.bankAccountLabel}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px]">{row.reference || '—'}</td>
                      <td className="py-2.5 px-2 text-right font-medium text-rose-700 whitespace-nowrap">
                        {row.debit > 0 ? formatMoney(row.debit) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-medium text-emerald-700 whitespace-nowrap">
                        {row.credit > 0 ? formatMoney(row.credit) : '—'}
                      </td>
                      <td className="py-2.5 px-2">
                        <Badge variant="outline" className={cn('text-[10px] capitalize', statusBadgeClass(row.matchStatus))}>
                          {row.matchStatus}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-2">
                        {row.matchStatus === 'matched' ? (
                          <div>
                            <div className="font-medium">{erpTypeLabel(row.erpType)}</div>
                            <div className="text-[10px] text-muted-foreground font-mono">
                              {row.matchedReference || row.erpId?.slice(0, 8) || '—'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 max-w-[180px] break-words text-muted-foreground">
                        {row.remarks || '—'}
                      </td>
                      {canWrite && (
                        <td className="py-2.5 px-2 text-right whitespace-nowrap sticky right-0 z-[1] bg-card shadow-[-8px_0_8px_-8px_rgba(15,23,42,0.18)]">
                          <span aria-hidden className="pointer-events-none absolute inset-0 bg-muted/30 opacity-0 group-hover:opacity-100" />
                          <div className="relative inline-flex items-center gap-1">
                            {row.matchStatus !== 'matched' && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs gap-1"
                                onClick={() => openMatchDialog(row)}
                              >
                                <Link2 className="w-3 h-3" />
                                Match
                              </Button>
                            )}
                            {row.matchStatus === 'matched' && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs gap-1"
                                onClick={() => handleUnmatch(row)}
                              >
                                <Unlink className="w-3 h-3" />
                                Unmatch
                              </Button>
                            )}
                            {row.matchStatus === 'unmatched' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs gap-1 text-muted-foreground"
                                onClick={() => {
                                  setIgnoringRow(row);
                                  setIgnoreRemarks(row.remarks || '');
                                }}
                              >
                                <Ban className="w-3 h-3" />
                                Ignore
                              </Button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t text-xs text-muted-foreground">
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} lines)
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={pagination.page <= 1}
                  onClick={() => fetchTransactions(pagination.page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => fetchTransactions(pagination.page + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Upload Statement Dialog */}
      <Dialog
        open={uploadOpen}
        onOpenChange={(open) => {
          setUploadOpen(open);
          if (!open) setPreviewData(null);
        }}
      >
        <DialogContent className="w-[95vw] max-w-4xl sm:max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Upload Bank Statement</DialogTitle>
            <DialogDescription>
              Upload an Excel (.xlsx, .xls) or CSV statement. Preview parsed rows before importing; duplicate rows are skipped automatically.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Bank Account Label</Label>
                <Input
                  placeholder="e.g. HDFC Main Current A/C 4412"
                  value={bankAccountLabel}
                  onChange={(e) => setBankAccountLabel(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs">Statement File (.xlsx, .xls, .csv)</Label>
                  <a
                    href={TEMPLATE_URL}
                    download
                    className="text-[11px] text-primary hover:underline"
                  >
                    Need the format? Download template
                  </a>
                </div>
                <Input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => {
                    setSelectedFile(e.target.files?.[0] || null);
                    setPreviewData(null);
                  }}
                  className="h-9 text-xs cursor-pointer"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePreviewStatement}
                disabled={previewLoading || !selectedFile || !bankAccountLabel.trim()}
              >
                {previewLoading && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                Preview
              </Button>
              {previewData && (
                <span className="text-xs text-muted-foreground">
                  Parsed: <strong>{previewData.parsed}</strong> · Duplicates: <strong>{previewData.duplicates}</strong> · Skipped: <strong>{previewData.skipped}</strong>
                </span>
              )}
            </div>

            {previewData && (
              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-muted-foreground">
                      <th className="py-2 px-2.5">Date</th>
                      <th className="py-2 px-2.5">Description</th>
                      <th className="py-2 px-2.5">Reference</th>
                      <th className="py-2 px-2.5 text-right">Debit</th>
                      <th className="py-2 px-2.5 text-right">Credit</th>
                      <th className="py-2 px-2.5">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.preview.map((p, idx) => (
                      <tr key={idx} className="border-b last:border-b-0">
                        <td className="py-1.5 px-2.5 whitespace-nowrap">{formatDateDMY(p.txnDate)}</td>
                        <td className="py-1.5 px-2.5 max-w-[240px] truncate">{p.description}</td>
                        <td className="py-1.5 px-2.5 font-mono">{p.reference || '—'}</td>
                        <td className="py-1.5 px-2.5 text-right text-rose-700">
                          {p.debit > 0 ? formatMoney(p.debit) : '—'}
                        </td>
                        <td className="py-1.5 px-2.5 text-right text-emerald-700">
                          {p.credit > 0 ? formatMoney(p.credit) : '—'}
                        </td>
                        <td className="py-1.5 px-2.5">
                          {p.isDuplicate ? (
                            <Badge variant="outline" className="text-[10px]">Duplicate</Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-700">New</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmImport}
              disabled={importing || !previewData}
            >
              {importing && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Import
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Match Candidate Dialog */}
      <Dialog open={Boolean(matchingRow)} onOpenChange={(open) => !open && setMatchingRow(null)}>
        <DialogContent className="w-[95vw] max-w-2xl sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Match Bank Transaction</DialogTitle>
            <DialogDescription>
              Select the corresponding ERP transaction to link. This records a reconciliation link only and never alters balances or ledgers.
            </DialogDescription>
          </DialogHeader>

          {matchingRow && (
            <div className="space-y-4">
              <div className="p-3 rounded-lg border bg-muted/30 text-xs grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <span className="text-muted-foreground block">Date</span>
                  <span className="font-semibold">{formatDateDMY(matchingRow.txnDate)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Direction</span>
                  <span className="font-semibold">{matchingRow.credit > 0 ? 'Credit (In)' : 'Debit (Out)'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Amount</span>
                  <span className="font-semibold">{formatMoney(matchingBankAmount)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Reference</span>
                  <span className="font-mono font-semibold">{matchingRow.reference || '—'}</span>
                </div>
                <div className="col-span-2 sm:col-span-4">
                  <span className="text-muted-foreground block">Description</span>
                  <span className="font-medium break-words">{matchingRow.description}</span>
                </div>
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    placeholder="Search candidate by reference number..."
                    value={candidateSearch}
                    onChange={(e) => setCandidateSearch(e.target.value)}
                    className="pl-8 h-8 text-xs"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => loadCandidates(matchingRow.id, candidateSearch)}
                >
                  Search
                </Button>
              </div>

              <div className="space-y-1.5 max-h-60 overflow-y-auto border rounded-lg p-2">
                {candidatesLoading ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">Searching ERP candidates...</div>
                ) : candidatesList.length === 0 ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">
                    No unlinked ERP candidates found within ±7 days.
                  </div>
                ) : (
                  candidatesList.map((cand) => {
                    const isSelected =
                      selectedCandidate?.erpType === cand.erpType && selectedCandidate?.erpId === cand.erpId;
                    return (
                      <button
                        type="button"
                        key={`${cand.erpType}:${cand.erpId}`}
                        onClick={() => {
                          setSelectedCandidate(cand);
                          setConfirmMismatch(false);
                        }}
                        className={cn(
                          'w-full text-left p-2.5 rounded-md border text-xs flex items-center justify-between gap-3 transition-colors',
                          isSelected ? 'border-primary bg-primary/5' : 'hover:bg-muted/40'
                        )}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold flex items-center gap-1.5">
                            {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" />}
                            <span>{cand.label}</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            Date: {formatDateDMY(cand.date)} · Ref: {cand.reference || 'None'}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-bold">{formatMoney(cand.amount)}</div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {selectedHasMismatch && (
                <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs space-y-2">
                  <p className="font-semibold text-amber-800">
                    Amount mismatch: Bank {formatMoney(matchingBankAmount)} vs ERP {formatMoney(selectedCandidate?.amount)}
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmMismatch}
                      onChange={(e) => setConfirmMismatch(e.target.checked)}
                    />
                    <span>I confirm this amount difference and have documented the reason below.</span>
                  </label>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs">
                  Remarks {selectedHasMismatch ? '(Required for amount mismatch)' : '(Optional)'}
                </Label>
                <Input
                  placeholder="Add reconciliation note..."
                  value={matchRemarks}
                  onChange={(e) => setMatchRemarks(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setMatchingRow(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmMatch}
              disabled={matchSubmitting || !selectedCandidate}
            >
              {matchSubmitting && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Confirm Match
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Ignore Dialog */}
      <Dialog open={Boolean(ignoringRow)} onOpenChange={(open) => !open && setIgnoringRow(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Ignore Bank Line</DialogTitle>
            <DialogDescription>
              Mark bank charges, interest, or internal transfers as ignored so they stay out of the unmatched count.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label className="text-xs">Remarks</Label>
            <Input
              placeholder="e.g. Monthly bank service charge"
              value={ignoreRemarks}
              onChange={(e) => setIgnoreRemarks(e.target.value)}
              className="h-9 text-xs"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setIgnoringRow(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleConfirmIgnore} disabled={ignoreSubmitting}>
              {ignoreSubmitting && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Mark Ignored
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
