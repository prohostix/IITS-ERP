import { Fragment, useState, useEffect, useCallback } from 'react';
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
  ChevronDown,
  ChevronRight,
  Plus,
  RotateCcw,
  Trash2,
  AlertTriangle,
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
  matchStatus: 'unmatched' | 'partial' | 'matched' | 'ignored';
  erpType: string | null;
  erpId: string | null;
  erpAmount: number | null;
  matchedReference: string | null;
  matchedAt: string | null;
  remarks: string | null;
  allocated?: number;
  remaining?: number;
  writeOffAmount?: number | null;
  writeOffReason?: string | null;
  writeOffAt?: string | null;
  linkedPaymentsCount?: number;
}

interface AllocationDetail {
  id: string;
  erpType: string;
  erpId: string;
  amount: number;
  typeLabel: string;
  reference: string | null;
  paymentFor: string;
  date: string | null;
  notes: string | null;
  isLegacy?: boolean;
}

interface LineDetailState {
  allocations: AllocationDetail[];
  totals: {
    lineAmount: number;
    allocated: number;
    writeOff: number;
    remaining: number;
    state: string;
  };
  writeOffReason?: string | null;
}

interface PaymentPickerCandidate {
  erpType: 'student_receipt' | 'wallet_topup';
  erpId: string;
  typeLabel: string;
  reference: string | null;
  paymentFor: string;
  date: string;
  amount: number;
  exceedsRemaining: boolean;
  disabledReason: string | null;
}

interface Totals {
  credit: number;
  debit: number;
  matchedCount: number;
  partialCount?: number;
  unmatchedCount: number;
  ignoredCount: number;
  matchedAmount: number;
  partialAmount?: number;
  unmatchedAmount: number;
  writtenOffAmount?: number;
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

interface BankStatementItem {
  id: string;
  bankAccountLabel: string;
  source?: string;
  fileName: string | null;
  originalName: string | null;
  totalRows: number;
  importedRows: number;
  lineCount?: number;
  linkedCount?: number;
  createdAt: string;
}

interface SideSummary {
  rows: number;
  creditRows: number;
  creditTotal: number;
  debitRows: number;
  debitTotal: number;
  oneSided: boolean;
  singleAmountColumn: boolean;
}

interface PreviewRow {
  txnDate: string;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balanceAfter: number | null;
  sideSource?: string;
  overridden?: boolean;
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
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    case 'partial':
      return 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30';
    case 'ignored':
      return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30';
    default:
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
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
  const [statusFilter, setStatusFilter] = useState<'all' | 'unmatched' | 'partial' | 'matched' | 'ignored'>('all');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'credit' | 'debit'>('all');
  const [page, setPage] = useState(1);

  const [statements, setStatements] = useState<BankStatementItem[]>([]);
  const [accountLabels, setAccountLabels] = useState<string[]>([]);
  const [deletingStatement, setDeletingStatement] = useState<BankStatementItem | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);

  // Add Bank Line (manual entry) dialog state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualAccountLabel, setManualAccountLabel] = useState('');
  const [manualDate, setManualDate] = useState(defaults.to);
  const [manualDirection, setManualDirection] = useState<'credit' | 'debit'>('credit');
  const [manualAmount, setManualAmount] = useState('');
  const [manualReference, setManualReference] = useState('');
  const [manualDescription, setManualDescription] = useState('');
  const [manualRemarks, setManualRemarks] = useState('');
  const [manualSubmitting, setManualSubmitting] = useState(false);

  const [rows, setRows] = useState<BankTransactionRow[]>([]);
  const [totals, setTotals] = useState<Totals>({
    credit: 0,
    debit: 0,
    matchedCount: 0,
    partialCount: 0,
    unmatchedCount: 0,
    ignoredCount: 0,
    matchedAmount: 0,
    partialAmount: 0,
    unmatchedAmount: 0,
    writtenOffAmount: 0,
  });
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(false);

  // Expanded row allocations & multi-payment picker state
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [lineDetails, setLineDetails] = useState<Record<string, LineDetailState>>({});
  const [lineDetailLoading, setLineDetailLoading] = useState<string | null>(null);
  const [unlinkingKey, setUnlinkingKey] = useState<string | null>(null);

  // Add Payments picker dialog
  const [addPaymentRow, setAddPaymentRow] = useState<BankTransactionRow | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerItems, setPickerItems] = useState<PaymentPickerCandidate[]>([]);
  const [pickerRemaining, setPickerRemaining] = useState(0);
  const [pickerSelected, setPickerSelected] = useState<Record<string, PaymentPickerCandidate>>({});
  const [pickerSubmitting, setPickerSubmitting] = useState(false);

  // Close with difference dialog
  const [closeDiffRow, setCloseDiffRow] = useState<BankTransactionRow | null>(null);
  const [closeDiffReason, setCloseDiffReason] = useState('');
  const [closeDiffSubmitting, setCloseDiffSubmitting] = useState(false);
  const [reopeningId, setReopeningId] = useState<string | null>(null);

  // Upload statement dialog state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [bankAccountLabel, setBankAccountLabel] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sideOverride, setSideOverride] = useState<'detected' | 'credit' | 'debit'>('detected');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [previewData, setPreviewData] = useState<{
    parsed: number;
    skipped: number;
    duplicates: number;
    sideSummary?: SideSummary;
    sideOverride?: 'detected' | 'credit' | 'debit';
    creditRows?: number;
    creditTotal?: number;
    debitRows?: number;
    debitTotal?: number;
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

  const loadLineDetail = useCallback(async (lineId: string) => {
    setLineDetailLoading(lineId);
    try {
      const res = await api.get(`/finance/bank-reconciliation/lines/${lineId}`);
      const d = res.data?.data;
      if (d) {
        setLineDetails((prev) => ({
          ...prev,
          [lineId]: {
            allocations: d.allocations || [],
            totals: d.totals,
            writeOffReason: d.line?.writeOffReason || null,
          },
        }));
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load bank line allocations');
    } finally {
      setLineDetailLoading(null);
    }
  }, []);

  const toggleExpandRow = (rowId: string) => {
    if (expandedRowId === rowId) {
      setExpandedRowId(null);
      return;
    }
    setExpandedRowId(rowId);
    loadLineDetail(rowId);
  };

  const fetchPickerCandidates = async (lineId: string, q = '') => {
    setPickerLoading(true);
    try {
      const res = await api.get(`/finance/bank-reconciliation/lines/${lineId}/payment-candidates`, {
        params: q ? { q } : {},
      });
      setPickerItems(res.data?.data || []);
      setPickerRemaining(Number(res.data?.totals?.remaining || 0));
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load payment candidates');
    } finally {
      setPickerLoading(false);
    }
  };

  const openAddPaymentsPicker = (row: BankTransactionRow) => {
    setAddPaymentRow(row);
    setPickerSearch('');
    setPickerSelected({});
    fetchPickerCandidates(row.id, '');
  };

  const selectedPickerTotal = Object.values(pickerSelected).reduce((s, item) => s + Number(item.amount || 0), 0);

  const handleConfirmAddPayments = async () => {
    if (!addPaymentRow) return;
    const chosen = Object.values(pickerSelected);
    if (chosen.length === 0) return;
    setPickerSubmitting(true);
    try {
      for (const item of chosen) {
        await api.post(`/finance/bank-reconciliation/lines/${addPaymentRow.id}/allocations`, {
          erpType: item.erpType,
          erpId: item.erpId,
        });
      }
      toast.success(`Linked ${chosen.length} payment(s) to bank line`);
      const targetId = addPaymentRow.id;
      setAddPaymentRow(null);
      setPickerSelected({});
      await Promise.all([fetchTransactions(page), loadLineDetail(targetId)]);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to link selected payments');
    } finally {
      setPickerSubmitting(false);
    }
  };

  const handleUnlinkOne = async (lineId: string, allocationId: string) => {
    const key = `${lineId}:${allocationId}`;
    setUnlinkingKey(key);
    try {
      await api.post(`/finance/bank-reconciliation/lines/${lineId}/allocations/${allocationId}/unlink`);
      toast.success('Payment unlinked from bank line');
      await Promise.all([fetchTransactions(page), loadLineDetail(lineId)]);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to unlink payment');
    } finally {
      setUnlinkingKey(null);
    }
  };

  const handleConfirmCloseDiff = async () => {
    if (!closeDiffRow) return;
    if (closeDiffReason.trim().length < 5) {
      toast.error('Please enter a reason of at least 5 characters');
      return;
    }
    setCloseDiffSubmitting(true);
    try {
      await api.post(`/finance/bank-reconciliation/lines/${closeDiffRow.id}/close-with-difference`, {
        reason: closeDiffReason.trim(),
      });
      toast.success('Bank line closed with write-off difference');
      const id = closeDiffRow.id;
      setCloseDiffRow(null);
      setCloseDiffReason('');
      await Promise.all([fetchTransactions(page), loadLineDetail(id)]);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to close line');
    } finally {
      setCloseDiffSubmitting(false);
    }
  };

  const handleReopenLine = async (row: BankTransactionRow) => {
    setReopeningId(row.id);
    try {
      await api.post(`/finance/bank-reconciliation/lines/${row.id}/reopen`);
      toast.success('Bank line reopened');
      await Promise.all([fetchTransactions(page), loadLineDetail(row.id)]);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to reopen line');
    } finally {
      setReopeningId(null);
    }
  };
  const [ignoreSubmitting, setIgnoreSubmitting] = useState(false);

  const fetchStatementsAndAccounts = useCallback(async () => {
    try {
      const [stmtRes, acctRes] = await Promise.all([
        api.get('/finance/bank-reconciliation/statements'),
        api.get('/finance/bank-reconciliation/accounts'),
      ]);
      setStatements(stmtRes.data?.data || []);
      setAccountLabels(acctRes.data?.data || []);
    } catch {
      // Non-fatal
    }
  }, []);

  const fetchTransactions = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (fromDate) params.set('from', fromDate);
        if (toDate) params.set('to', toDate);
        params.set('status', statusFilter);
        if (directionFilter !== 'all') params.set('direction', directionFilter);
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
    [fromDate, toDate, statusFilter, directionFilter, page]
  );

  useEffect(() => {
    fetchTransactions(1);
    fetchStatementsAndAccounts();
  }, [fromDate, toDate, statusFilter, directionFilter]);

  const handlePreviewStatement = async (overrideChoice: 'detected' | 'credit' | 'debit' = sideOverride) => {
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
      fd.append('sideOverride', overrideChoice);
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
      fd.append('sideOverride', sideOverride);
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
      setSideOverride('detected');
      setPreviewData(null);
      fetchTransactions(1);
      fetchStatementsAndAccounts();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to import bank statement');
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteStatement = async () => {
    if (!deletingStatement) return;
    setDeleteSubmitting(true);
    try {
      const res = await api.delete(`/finance/bank-reconciliation/statements/${deletingStatement.id}`);
      const deletedLines = res.data?.data?.deletedLines ?? 0;
      toast.success(`Deleted statement and ${deletedLines} bank lines`);
      setDeletingStatement(null);
      fetchTransactions(1);
      fetchStatementsAndAccounts();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to delete bank statement');
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const handleAddManualLine = async () => {
    const amt = Number(manualAmount);
    if (!manualAccountLabel.trim()) {
      toast.error('Please enter a bank account label');
      return;
    }
    if (!manualDate) {
      toast.error('Please select a transaction date');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Amount must be greater than 0');
      return;
    }
    if (!manualDescription.trim()) {
      toast.error('Please enter a description / narration');
      return;
    }
    setManualSubmitting(true);
    try {
      await api.post('/finance/bank-reconciliation/manual-line', {
        bankAccountLabel: manualAccountLabel.trim(),
        txnDate: manualDate,
        direction: manualDirection,
        amount: amt,
        reference: manualReference.trim() || undefined,
        description: manualDescription.trim(),
        remarks: manualRemarks.trim() || undefined,
      });
      toast.success('Bank line added');
      setManualOpen(false);
      setManualAmount('');
      setManualReference('');
      setManualDescription('');
      setManualRemarks('');
      fetchTransactions(1);
      fetchStatementsAndAccounts();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to add bank line');
    } finally {
      setManualSubmitting(false);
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
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (!manualAccountLabel && accountLabels.length > 0) {
                        setManualAccountLabel(accountLabels[0]);
                      }
                      setManualOpen(true);
                    }}
                    className="gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    Add Bank Line
                  </Button>
                  <Button size="sm" onClick={() => setUploadOpen(true)} className="gap-1.5">
                    <Upload className="w-4 h-4" />
                    Upload Statement
                  </Button>
                </>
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
                onValueChange={(v: 'all' | 'unmatched' | 'partial' | 'matched' | 'ignored') => setStatusFilter(v)}
              >
                <SelectTrigger className="h-9 w-40 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="unmatched">Unmatched</SelectItem>
                  <SelectItem value="partial">Partial</SelectItem>
                  <SelectItem value="matched">Matched</SelectItem>
                  <SelectItem value="ignored">Ignored</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Direction</Label>
              <Select
                value={directionFilter}
                onValueChange={(v: 'all' | 'credit' | 'debit') => setDirectionFilter(v)}
              >
                <SelectTrigger className="h-9 w-36 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="credit">Credits</SelectItem>
                  <SelectItem value="debit">Debits</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                fetchTransactions(page);
                fetchStatementsAndAccounts();
              }}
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
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Total Credits (In)</p>
            <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-1">{formatMoney(totals.credit)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Total Debits (Out)</p>
            <p className="text-lg font-bold text-rose-700 dark:text-rose-400 mt-1">{formatMoney(totals.debit)}</p>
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
            <p className="text-xs text-muted-foreground font-medium">Partial ({totals.partialCount || 0})</p>
            <p className="text-lg font-bold text-blue-700 dark:text-blue-400 mt-1">{formatMoney(totals.partialAmount || 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Unmatched ({totals.unmatchedCount})</p>
            <p className="text-lg font-bold text-amber-700 dark:text-amber-400 mt-1">{formatMoney(totals.unmatchedAmount)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">Written Off / Ignored</p>
            <p className="text-lg font-bold text-muted-foreground mt-1">{formatMoney(totals.writtenOffAmount || 0)}</p>
            <p className="text-[11px] text-muted-foreground">{totals.ignoredCount} ignored</p>
          </CardContent>
        </Card>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground px-1">
        <span className="font-medium text-foreground">Status legend:</span>
        <span className="inline-flex items-center gap-1">
          <Badge variant="outline" className={cn('text-[10px]', statusBadgeClass('unmatched'))}>Unmatched</Badge>
          No payments linked
        </span>
        <span className="inline-flex items-center gap-1">
          <Badge variant="outline" className={cn('text-[10px]', statusBadgeClass('partial'))}>Partial</Badge>
          Partly allocated (remaining &gt; 0)
        </span>
        <span className="inline-flex items-center gap-1">
          <Badge variant="outline" className={cn('text-[10px]', statusBadgeClass('matched'))}>Matched</Badge>
          Fully allocated or closed with write-off
        </span>
        <span className="inline-flex items-center gap-1">
          <Badge variant="outline" className={cn('text-[10px]', statusBadgeClass('ignored'))}>Ignored</Badge>
          Non-ERP bank entry
        </span>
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
                    <th className="py-2.5 px-2 w-7" />
                    <th className="py-2.5 px-2 font-semibold">Date</th>
                    <th className="py-2.5 px-2 font-semibold">Description</th>
                    <th className="py-2.5 px-2 font-semibold">Reference</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Debit</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Credit</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Allocated</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Remaining</th>
                    <th className="py-2.5 px-2 font-semibold">Status</th>
                    <th className="py-2.5 px-2 font-semibold">Linked payments</th>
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
                  {rows.map((row) => {
                    const isExpanded = expandedRowId === row.id;
                    const detail = lineDetails[row.id];
                    const lineAmt = row.credit > 0 ? row.credit : row.debit;
                    const allocated = row.allocated ?? 0;
                    const remaining = row.remaining ?? Math.max(0, lineAmt - allocated - Number(row.writeOffAmount || 0));
                    const linkedCount = row.linkedPaymentsCount ?? (row.erpType && row.erpId ? 1 : 0);
                    const hasWriteOff = Number(row.writeOffAmount || 0) > 0.01;
                    const colCount = canWrite ? 12 : 11;

                    return (
                    <Fragment key={row.id}>
                    <tr className="group border-b last:border-b-0 hover:bg-muted/30">
                      <td className="py-2.5 px-2">
                        <button
                          type="button"
                          onClick={() => toggleExpandRow(row.id)}
                          className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                          title={isExpanded ? 'Collapse allocations' : 'Expand allocations'}
                        >
                          {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">{formatDateDMY(row.txnDate)}</td>
                      <td className="py-2.5 px-2 max-w-[240px]">
                        <div className="font-medium break-words">{row.description}</div>
                        {row.bankAccountLabel && (
                          <div className="text-[10px] text-muted-foreground">{row.bankAccountLabel}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px]">{row.reference || '—'}</td>
                      <td className="py-2.5 px-2 text-right font-medium text-rose-700 dark:text-rose-400 whitespace-nowrap">
                        {row.debit > 0 ? formatMoney(row.debit) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {row.credit > 0 ? formatMoney(row.credit) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-medium whitespace-nowrap">
                        {allocated > 0 ? formatMoney(allocated) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-medium whitespace-nowrap">
                        {row.matchStatus === 'ignored' ? '—' : formatMoney(remaining)}
                      </td>
                      <td className="py-2.5 px-2">
                        <Badge variant="outline" className={cn('text-[10px] capitalize', statusBadgeClass(row.matchStatus))}>
                          {row.matchStatus}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-2">
                        {linkedCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => toggleExpandRow(row.id)}
                            className="text-left hover:underline"
                          >
                            <div className="font-medium text-primary">
                              {linkedCount === 1 ? erpTypeLabel(row.erpType) : `${linkedCount} payments`}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">
                              {row.matchedReference || (linkedCount === 1 ? row.erpId?.slice(0, 8) : 'Click to inspect')}
                            </div>
                          </button>
                        ) : hasWriteOff ? (
                          <span className="text-[11px] text-muted-foreground">Written off ({formatMoney(row.writeOffAmount)})</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 max-w-[160px] break-words text-muted-foreground">
                        {row.writeOffReason ? `Write-off: ${row.writeOffReason}` : row.remarks || '—'}
                      </td>
                      {canWrite && (
                        <td className="py-2.5 px-2 text-right whitespace-nowrap sticky right-0 z-[1] bg-card shadow-[-8px_0_8px_-8px_rgba(15,23,42,0.18)]">
                          <span aria-hidden className="pointer-events-none absolute inset-0 bg-muted/30 opacity-0 group-hover:opacity-100" />
                          <div className="relative inline-flex items-center gap-1">
                            {row.matchStatus !== 'matched' && row.matchStatus !== 'ignored' && row.credit > 0 && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs gap-1"
                                onClick={() => openAddPaymentsPicker(row)}
                              >
                                <Plus className="w-3 h-3" />
                                Add payment
                              </Button>
                            )}
                            {row.matchStatus === 'unmatched' && (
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
                            {hasWriteOff && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs gap-1"
                                disabled={reopeningId === row.id}
                                onClick={() => handleReopenLine(row)}
                              >
                                <RotateCcw className="w-3 h-3" />
                                Reopen
                              </Button>
                            )}
                            {(row.matchStatus === 'matched' || row.matchStatus === 'partial') && !hasWriteOff && (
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

                    {isExpanded && (
                      <tr className="border-b bg-muted/15">
                        <td colSpan={colCount} className="p-4">
                          {lineDetailLoading === row.id && !detail ? (
                            <div className="text-xs text-muted-foreground py-3">Loading allocations...</div>
                          ) : (
                            <div className="space-y-3">
                              {/* Allocation Meter */}
                              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3">
                                <div className="flex flex-wrap items-center gap-4 text-xs">
                                  <span>Bank line: <strong className="text-foreground">{formatMoney(detail?.totals.lineAmount ?? lineAmt)}</strong></span>
                                  <span>Allocated: <strong className="text-emerald-700 dark:text-emerald-400">{formatMoney(detail?.totals.allocated ?? allocated)}</strong></span>
                                  {(detail?.totals.writeOff ?? Number(row.writeOffAmount || 0)) > 0.01 && (
                                    <span>Written off: <strong className="text-amber-700 dark:text-amber-300">{formatMoney(detail?.totals.writeOff ?? Number(row.writeOffAmount || 0))}</strong></span>
                                  )}
                                  <span>Remaining: <strong className="text-primary">{formatMoney(detail?.totals.remaining ?? remaining)}</strong></span>
                                </div>
                                {canWrite && row.matchStatus !== 'ignored' && (
                                  <div className="flex items-center gap-2">
                                    {!hasWriteOff && (detail?.totals.remaining ?? remaining) > 0.01 && row.credit > 0 && (
                                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => openAddPaymentsPicker(row)}>
                                        <Plus className="w-3 h-3" /> Add payment
                                      </Button>
                                    )}
                                    {!hasWriteOff && (detail?.totals.remaining ?? remaining) > 0.01 && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 text-xs"
                                        onClick={() => {
                                          setCloseDiffRow(row);
                                          setCloseDiffReason('');
                                        }}
                                      >
                                        Close with difference
                                      </Button>
                                    )}
                                    {hasWriteOff && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 text-xs gap-1"
                                        disabled={reopeningId === row.id}
                                        onClick={() => handleReopenLine(row)}
                                      >
                                        <RotateCcw className="w-3 h-3" /> Reopen
                                      </Button>
                                    )}
                                  </div>
                                )}
                              </div>

                              {/* Progress bar */}
                              <div className="h-2 rounded-full bg-muted overflow-hidden flex">
                                <div
                                  className="h-full bg-emerald-500"
                                  style={{
                                    width: `${Math.min(100, Math.round(((detail?.totals.allocated ?? allocated) / Math.max(lineAmt, 1)) * 100))}%`,
                                  }}
                                />
                                {(detail?.totals.writeOff ?? Number(row.writeOffAmount || 0)) > 0.01 && (
                                  <div
                                    className="h-full bg-amber-500"
                                    style={{
                                      width: `${Math.min(100, Math.round(((detail?.totals.writeOff ?? Number(row.writeOffAmount || 0)) / Math.max(lineAmt, 1)) * 100))}%`,
                                    }}
                                  />
                                )}
                              </div>

                              {detail?.writeOffReason && (
                                <p className="text-xs text-amber-700 dark:text-amber-300">
                                  Closed with write-off reason: <strong>{detail.writeOffReason}</strong>
                                </p>
                              )}

                              {/* Allocations Table */}
                              {(detail?.allocations || []).length === 0 ? (
                                <p className="text-xs text-muted-foreground">No payments linked to this bank line yet.</p>
                              ) : (
                                <div className="rounded-lg border bg-card overflow-x-auto">
                                  <table className="w-full text-xs">
                                    <thead>
                                      <tr className="border-b bg-muted/40 text-left text-muted-foreground">
                                        <th className="py-2 px-3">Type</th>
                                        <th className="py-2 px-3">Reference</th>
                                        <th className="py-2 px-3">Payment for</th>
                                        <th className="py-2 px-3">Date</th>
                                        <th className="py-2 px-3 text-right">Amount</th>
                                        {canWrite && <th className="py-2 px-3 text-right">Action</th>}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {(detail?.allocations || []).map((a) => (
                                        <tr key={a.id} className="border-b last:border-b-0">
                                          <td className="py-2 px-3 font-medium">{a.typeLabel}</td>
                                          <td className="py-2 px-3 font-mono text-[11px]">{a.reference || '—'}</td>
                                          <td className="py-2 px-3">{a.paymentFor}</td>
                                          <td className="py-2 px-3 whitespace-nowrap">{a.date ? formatDateDMY(a.date) : '—'}</td>
                                          <td className="py-2 px-3 text-right font-semibold">{formatMoney(a.amount)}</td>
                                          {canWrite && (
                                            <td className="py-2 px-3 text-right">
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                className="h-6 px-2 text-xs text-destructive hover:text-destructive"
                                                disabled={unlinkingKey === `${row.id}:${a.id}`}
                                                onClick={() => handleUnlinkOne(row.id, a.id)}
                                              >
                                                <Unlink className="w-3 h-3 mr-1" />
                                                Unlink
                                              </Button>
                                            </td>
                                          )}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                    );
                  })}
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

      {/* Uploaded Statements & Manual Entries */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold">Uploaded Statements</CardTitle>
            <span className="text-xs text-muted-foreground">
              Totals stay unfiltered when Direction filter is applied
            </span>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {statements.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              No bank statements uploaded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-y bg-muted/40 text-left text-muted-foreground">
                    <th className="py-2 px-3 font-semibold">Account / File</th>
                    <th className="py-2 px-3 font-semibold">Rows</th>
                    <th className="py-2 px-3 font-semibold">Uploaded</th>
                    {canWrite && <th className="py-2 px-3 font-semibold text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {statements.map((stmt) => {
                    const isManual = stmt.source === 'manual';
                    const rowCount = stmt.lineCount ?? stmt.importedRows ?? stmt.totalRows ?? 0;
                    const linkedCount = stmt.linkedCount ?? 0;
                    return (
                      <tr key={stmt.id} className={cn('border-b last:border-b-0', isManual && 'bg-indigo-50/40 dark:bg-indigo-950/20')}>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold flex items-center gap-1.5">
                            <span>{isManual ? `Manual entries — ${stmt.bankAccountLabel}` : stmt.bankAccountLabel}</span>
                            {isManual && (
                              <Badge variant="outline" className="text-[10px] bg-indigo-500/10 text-indigo-700 border-indigo-500/30">
                                Manual
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {isManual ? 'Added individually via Add Bank Line' : (stmt.originalName || stmt.fileName || '—')}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-medium whitespace-nowrap">
                          {rowCount} {rowCount === 1 ? 'row' : 'rows'}
                          {linkedCount > 0 && (
                            <span className="text-muted-foreground"> · {linkedCount} linked</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                          {formatDateDMY(stmt.createdAt)}
                        </td>
                        {canWrite && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {isManual ? (
                              <span className="text-muted-foreground">—</span>
                            ) : linkedCount > 0 ? (
                              <span className="text-[11px] text-muted-foreground">
                                Unmatch {linkedCount} linked {linkedCount === 1 ? 'line' : 'lines'} first
                              </span>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-[11px] border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400 gap-1"
                                onClick={() => setDeletingStatement(stmt)}
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </Button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delete Statement Confirm Dialog */}
      <Dialog open={Boolean(deletingStatement)} onOpenChange={(open) => !open && !deleteSubmitting && setDeletingStatement(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-rose-700 dark:text-rose-400">Delete Bank Statement?</DialogTitle>
            <DialogDescription>
              This will permanently remove{' '}
              <strong>{deletingStatement?.originalName || deletingStatement?.fileName || deletingStatement?.bankAccountLabel}</strong>{' '}
              and all{' '}
              <strong>{deletingStatement?.lineCount ?? deletingStatement?.importedRows ?? 0} bank lines</strong>{' '}
              imported from it.
            </DialogDescription>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            The statement row and uploaded file are removed from the list. Statements with linked lines must be unmatched first.
          </p>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeletingStatement(null)} disabled={deleteSubmitting}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={handleDeleteStatement} disabled={deleteSubmitting}>
              {deleteSubmitting && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Delete {deletingStatement?.lineCount ?? deletingStatement?.importedRows ?? 0} Lines
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Bank Line (Manual) Dialog */}
      <Dialog open={manualOpen} onOpenChange={(open) => !manualSubmitting && setManualOpen(open)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Bank Line</DialogTitle>
            <DialogDescription>
              Record a single bank credit or debit manually. It will appear under Manual entries and can be linked to payments just like an imported line.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Bank Account Label *</Label>
              <Input
                list="bank-account-labels-list"
                placeholder="Choose existing account or type a new label"
                value={manualAccountLabel}
                onChange={(e) => setManualAccountLabel(e.target.value)}
                className="h-9 text-xs"
              />
              <datalist id="bank-account-labels-list">
                {accountLabels.map((lbl) => (
                  <option key={lbl} value={lbl} />
                ))}
              </datalist>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Transaction Date *</Label>
                <Input
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Direction *</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setManualDirection('credit')}
                    className={cn(
                      'h-9 rounded-md text-xs font-semibold border transition-colors',
                      manualDirection === 'credit'
                        ? 'border-2 border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'bg-background text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Credit (In)
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualDirection('debit')}
                    className={cn(
                      'h-9 rounded-md text-xs font-semibold border transition-colors',
                      manualDirection === 'debit'
                        ? 'border-2 border-rose-600 bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
                        : 'bg-background text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Debit (Out)
                  </button>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Amount (₹) *</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="0.00"
                  value={manualAmount}
                  onChange={(e) => setManualAmount(e.target.value)}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Reference (optional)</Label>
                <Input
                  placeholder="UTR / Chq / Ref No."
                  value={manualReference}
                  onChange={(e) => setManualReference(e.target.value)}
                  className="h-9 text-xs font-mono"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description / Narration *</Label>
              <Input
                placeholder="Bank narration or payment description"
                value={manualDescription}
                onChange={(e) => setManualDescription(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Remarks (optional)</Label>
              <Input
                placeholder="Optional internal note"
                value={manualRemarks}
                onChange={(e) => setManualRemarks(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setManualOpen(false)} disabled={manualSubmitting}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleAddManualLine} disabled={manualSubmitting}>
              {manualSubmitting && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Add Bank Line
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upload Statement Dialog */}
      <Dialog
        open={uploadOpen}
        onOpenChange={(open) => {
          setUploadOpen(open);
          if (!open) {
            setPreviewData(null);
            setSideOverride('detected');
          }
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
                  list="bank-account-labels-list"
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
                    setSideOverride('detected');
                  }}
                  className="h-9 text-xs cursor-pointer"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handlePreviewStatement(sideOverride)}
                disabled={previewLoading || !selectedFile || !bankAccountLabel.trim()}
              >
                {previewLoading && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                Preview
              </Button>
              {previewData && (
                <>
                  <span className="text-xs text-muted-foreground">
                    Parsed: <strong>{previewData.parsed}</strong> · Duplicates: <strong>{previewData.duplicates}</strong> · Skipped: <strong>{previewData.skipped}</strong>
                  </span>
                  <span className="text-xs px-2.5 py-1 rounded-md bg-muted/60 border font-medium">
                    {previewData.parsed} rows -{' '}
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      {previewData.creditRows ?? previewData.sideSummary?.creditRows ?? 0} credits {formatMoney(previewData.creditTotal ?? previewData.sideSummary?.creditTotal ?? 0)}
                    </span>{' '}
                    /{' '}
                    <span className="text-rose-700 dark:text-rose-400 font-semibold">
                      {previewData.debitRows ?? previewData.sideSummary?.debitRows ?? 0} debits {formatMoney(previewData.debitTotal ?? previewData.sideSummary?.debitTotal ?? 0)}
                    </span>
                  </span>
                </>
              )}
            </div>

            {previewData && (previewData.sideSummary?.oneSided || previewData.sideSummary?.singleAmountColumn) && (
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-700 p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                      {previewData.sideSummary?.debitRows === previewData.sideSummary?.rows
                        ? `All ${previewData.sideSummary.rows} rows in this file resolved as Debits (0 credits). Check the side before importing.`
                        : previewData.sideSummary?.creditRows === previewData.sideSummary?.rows
                          ? `All ${previewData.sideSummary.rows} rows in this file resolved as Credits (0 debits). Check the side before importing.`
                          : 'This file uses a single amount column without a Dr/Cr indicator. Check the side before importing.'}
                    </p>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Choose an override below if the file is all incoming credits or all outgoing debits, or keep the detected side.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className={cn(
                    'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer bg-background',
                    sideOverride === 'detected' && 'border-2 border-primary font-semibold'
                  )}>
                    <input
                      type="radio"
                      name="sideOverride"
                      checked={sideOverride === 'detected'}
                      onChange={() => {
                        setSideOverride('detected');
                        handlePreviewStatement('detected');
                      }}
                    />
                    <span>
                      Keep detected ({previewData.sideSummary?.creditRows ?? 0} credits / {previewData.sideSummary?.debitRows ?? 0} debits)
                    </span>
                  </label>
                  <label className={cn(
                    'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer bg-background',
                    sideOverride === 'credit' && 'border-2 border-emerald-600 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200 font-semibold'
                  )}>
                    <input
                      type="radio"
                      name="sideOverride"
                      checked={sideOverride === 'credit'}
                      onChange={() => {
                        setSideOverride('credit');
                        handlePreviewStatement('credit');
                      }}
                    />
                    <span>Treat all amounts in this file as credits</span>
                  </label>
                  <label className={cn(
                    'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer bg-background',
                    sideOverride === 'debit' && 'border-2 border-rose-600 bg-rose-50 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200 font-semibold'
                  )}>
                    <input
                      type="radio"
                      name="sideOverride"
                      checked={sideOverride === 'debit'}
                      onChange={() => {
                        setSideOverride('debit');
                        handlePreviewStatement('debit');
                      }}
                    />
                    <span>Treat all amounts in this file as debits</span>
                  </label>
                </div>
                {sideOverride !== 'detected' && (
                  <p className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                    If you already imported this file on the wrong side, delete that statement first - its rows will not be caught as duplicates.
                  </p>
                )}
              </div>
            )}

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
                          <div className="flex items-center gap-1 flex-wrap">
                            {p.overridden && (
                              <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-700">
                                Override: {p.credit > 0 ? 'Credit' : 'Debit'}
                              </Badge>
                            )}
                            {p.isDuplicate ? (
                              <Badge variant="outline" className="text-[10px]">Duplicate</Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-700">New</Badge>
                            )}
                          </div>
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
              {previewData
                ? sideOverride === 'credit'
                  ? `Import ${previewData.parsed} Rows as Credits`
                  : sideOverride === 'debit'
                    ? `Import ${previewData.parsed} Rows as Debits`
                    : `Import ${previewData.parsed} Rows`
                : 'Import'}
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

      {/* Add Payments Multi-Select Picker Dialog */}
      <Dialog open={Boolean(addPaymentRow)} onOpenChange={(open) => !open && setAddPaymentRow(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Payments to Bank Line</DialogTitle>
            <DialogDescription>
              {addPaymentRow
                ? `${formatDateDMY(addPaymentRow.txnDate)} · ${addPaymentRow.description} · Remaining: ${formatMoney(pickerRemaining)}`
                : 'Select one or more unlinked student receipts or wallet top-ups.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Search student, study center, reference..."
                  className="pl-8 h-9 text-xs"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                onClick={() => addPaymentRow && fetchPickerCandidates(addPaymentRow.id, pickerSearch)}
                disabled={pickerLoading}
              >
                Search
              </Button>
            </div>

            {pickerLoading ? (
              <div className="py-8 text-center text-xs text-muted-foreground">Loading unlinked payments...</div>
            ) : pickerItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No unlinked student receipts or wallet top-ups found for this line.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                {pickerItems.map((item) => {
                  const key = `${item.erpType}:${item.erpId}`;
                  const checked = Boolean(pickerSelected[key]);
                  const wouldExceed = !checked && selectedPickerTotal + item.amount > pickerRemaining + 0.01;
                  const disabled = item.exceedsRemaining || wouldExceed;
                  const reason = item.exceedsRemaining
                    ? item.disabledReason
                    : wouldExceed
                      ? `Selecting this exceeds remaining ${formatMoney(pickerRemaining)}`
                      : null;

                  return (
                    <label
                      key={key}
                      className={cn(
                        'flex items-start gap-2.5 rounded-lg border p-2.5 text-xs',
                        disabled
                          ? 'opacity-55 bg-muted/40 border-border/50 cursor-not-allowed'
                          : checked
                            ? 'border-primary bg-primary/5 cursor-pointer'
                            : 'border-border bg-card hover:bg-muted/30 cursor-pointer'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setPickerSelected((prev) => ({ ...prev, [key]: item }));
                          } else {
                            setPickerSelected((prev) => {
                              const next = { ...prev };
                              delete next[key];
                              return next;
                            });
                          }
                        }}
                        className="mt-0.5 accent-primary"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Badge variant="outline" className="text-[10px]">{item.typeLabel}</Badge>
                            <span className="font-semibold text-foreground truncate">{item.paymentFor}</span>
                          </div>
                          <span className="font-bold text-foreground whitespace-nowrap">{formatMoney(item.amount)}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-0.5">
                          <span>{formatDateDMY(item.date)}</span>
                          {item.reference && <span className="font-mono">Ref: {item.reference}</span>}
                        </div>
                        {reason && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">{reason}</p>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          <DialogFooter className="flex-row items-center justify-between sm:justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              Selected: <strong className="text-foreground">{formatMoney(selectedPickerTotal)}</strong> of{' '}
              <strong className="text-foreground">{formatMoney(pickerRemaining)}</strong> remaining
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setAddPaymentRow(null)} disabled={pickerSubmitting}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleConfirmAddPayments}
                disabled={pickerSubmitting || Object.keys(pickerSelected).length === 0}
              >
                {pickerSubmitting && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                Confirm &amp; Link ({Object.keys(pickerSelected).length})
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Close With Difference Dialog */}
      <Dialog open={Boolean(closeDiffRow)} onOpenChange={(open) => !open && setCloseDiffRow(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Close Line With Difference</DialogTitle>
            <DialogDescription>
              {closeDiffRow
                ? `Write off the remaining ${formatMoney(closeDiffRow.remaining ?? 0)} on this bank line. Written-off differences are tracked separately and never added to matched totals.`
                : 'Provide a reason for writing off the remaining difference.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label className="text-xs">Write-off Reason (at least 5 characters) *</Label>
            <Input
              placeholder="e.g. Bank gateway deduction / rounding difference"
              value={closeDiffReason}
              onChange={(e) => setCloseDiffReason(e.target.value)}
              className="h-9 text-xs"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCloseDiffRow(null)} disabled={closeDiffSubmitting}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmCloseDiff}
              disabled={closeDiffSubmitting || closeDiffReason.trim().length < 5}
            >
              {closeDiffSubmitting && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Confirm Write-Off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
