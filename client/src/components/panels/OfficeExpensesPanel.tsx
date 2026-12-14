import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { toast } from 'sonner';

export const OFFICE_CATEGORIES = [
  { value: 'refreshments', label: 'Refreshments' },
  { value: 'stationery', label: 'Stationery' },
  { value: 'housekeeping', label: 'Housekeeping' },
  { value: 'courier', label: 'Courier' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'other', label: 'Other' },
] as const;

const PAYMENT_MODES = ['UPI', 'Bank Transfer (NEFT/IMPS)', 'Cash', 'Card', 'Cheque'];

interface OfficeExpenseRow {
  id: string;
  vendor: string;
  billDate?: string | null;
  billNumber?: string | null;
  amount: number;
  category: string;
  categoryLabel: string;
  description: string;
  receipts: string[];
  status: 'pending' | 'approved' | 'rejected' | 'reimbursed' | string;
  submittedAt: string;
  buyerId: string;
  buyerName: string;
  buyerEmail?: string;
  buyerRole?: string;
  decidedById?: string | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  remarks?: string | null;
  paymentMethod?: string | null;
  paymentReference?: string | null;
  reimbursedAt?: string | null;
}

interface OfficeExpenseSummary {
  month: string;
  waitingApproval: { count: number; amount: number };
  approvedNotPaid: { count: number; amount: number };
  approvedThisMonth: { count: number; amount: number };
  paidThisMonth: { count: number; amount: number };
  byCategory: Array<{ category: string; label: string; count: number; amount: number }>;
}

function fmtINR(n?: number | null): string {
  return `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function fmtDate(d?: string | null): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function toMonthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function toISODate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function StatusChip({ status }: { status: string }) {
  if (status === 'pending') {
    return (
      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px]">
        Waiting for Finance
      </Badge>
    );
  }
  if (status === 'approved') {
    return (
      <Badge className="bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 text-[11px]">
        Approved · Unpaid
      </Badge>
    );
  }
  if (status === 'reimbursed') {
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px]">
        Paid
      </Badge>
    );
  }
  if (status === 'rejected') {
    return (
      <Badge variant="outline" className="text-destructive border-destructive/40 text-[11px]">
        Sent Back
      </Badge>
    );
  }
  return <Badge variant="secondary" className="text-[11px]">{status}</Badge>;
}

export function OfficeExpensesPanel({ mode = 'finance' }: { mode?: 'front_desk' | 'finance' }) {
  const { user } = useAuth();
  const role = user?.role || '';
  const canDecideOrPay = ['finance_admin', 'finance_sub_admin', 'finance', 'org_admin', 'superadmin'].includes(role);
  const canSubmit = ['front_office_admin', 'finance_admin', 'org_admin', 'superadmin'].includes(role);

  const todayISO = useMemo(() => toISODate(), []);
  const [month, setMonth] = useState<string>(() => toMonthKey());
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [rows, setRows] = useState<OfficeExpenseRow[]>([]);
  const [summary, setSummary] = useState<OfficeExpenseSummary | null>(null);
  const [loading, setLoading] = useState(true);

  // Finance tabs (Pending approvals opens by default when anything waits)
  const [financeTab, setFinanceTab] = useState<'pending' | 'all'>('all');
  const [initialTabChosen, setInitialTabChosen] = useState(false);

  // Form state (used in Front Desk right rail and Finance "Add a purchase myself" modal)
  const [editingClaimId, setEditingClaimId] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [formData, setFormData] = useState({
    description: '',
    category: 'refreshments',
    vendor: '',
    billDate: todayISO,
    billNumber: '',
    amount: '',
    receipts: [] as string[],
  });

  // Finance decision & pay dialogs
  const [actingId, setActingId] = useState<string | null>(null);
  const [declineTarget, setDeclineTarget] = useState<OfficeExpenseRow | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [payTarget, setPayTarget] = useState<OfficeExpenseRow | null>(null);
  const [payMethod, setPayMethod] = useState('UPI');
  const [payReference, setPayReference] = useState('');

  const resetForm = () => {
    setEditingClaimId(null);
    setFormData({
      description: '',
      category: 'refreshments',
      vendor: '',
      billDate: todayISO,
      billNumber: '',
      amount: '',
      receipts: [],
    });
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, sumRes] = await Promise.all([
        api.get('/finance/office-expenses'),
        api.get('/finance/office-expenses/summary', { params: { month } }),
      ]);
      const list: OfficeExpenseRow[] = listRes.data?.data || [];
      setRows(list);
      setSummary(sumRes.data?.data || null);

      if (mode === 'finance' && !initialTabChosen) {
        setInitialTabChosen(true);
        const hasPending = list.some((r) => r.status === 'pending');
        if (hasPending) setFinanceTab('pending');
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load office expenses');
    } finally {
      setLoading(false);
    }
  }, [month, mode, initialTabChosen]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleReceiptUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (formData.receipts.length + files.length > 5) {
      toast.error('You can attach up to 5 receipts per purchase.');
      return;
    }
    setUploading(true);
    try {
      const uploaded: string[] = [];
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        const res = await api.post('/enrollment/upload', fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        const url = res.data?.url || res.data?.data?.url;
        if (url) uploaded.push(url);
      }
      setFormData((prev) => ({ ...prev, receipts: [...prev.receipts, ...uploaded] }));
      toast.success(`${uploaded.length} bill file(s) attached`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to upload receipt');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitForm = async () => {
    if (!formData.description.trim()) {
      toast.error('Please enter what was bought.');
      return;
    }
    if (!formData.vendor.trim()) {
      toast.error('Please enter the vendor name.');
      return;
    }
    const amt = Number(formData.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Amount must be greater than 0.');
      return;
    }
    if (formData.receipts.length === 0) {
      toast.error('Please attach at least one bill / receipt (PDF or image).');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        description: formData.description.trim(),
        category: formData.category,
        vendor: formData.vendor.trim(),
        billDate: formData.billDate,
        billNumber: formData.billNumber.trim() || undefined,
        amount: amt,
        receipts: formData.receipts,
      };
      if (editingClaimId) {
        await api.put(`/finance/office-expenses/${editingClaimId}`, payload);
        toast.success('Purchase updated and resent to Finance.');
      } else {
        await api.post('/finance/office-expenses', payload);
        toast.success('Office purchase sent to Finance for approval.');
      }
      resetForm();
      setAddModalOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not submit office expense.');
    } finally {
      setSubmitting(false);
    }
  };

  const startFixAndResend = (row: OfficeExpenseRow) => {
    setEditingClaimId(row.id);
    setFormData({
      description: row.description || '',
      category: row.category || 'other',
      vendor: row.vendor || '',
      billDate: row.billDate ? String(row.billDate).slice(0, 10) : todayISO,
      billNumber: row.billNumber || '',
      amount: String(row.amount || ''),
      receipts: Array.isArray(row.receipts) ? row.receipts : [],
    });
    if (mode === 'finance') setAddModalOpen(true);
  };

  const handleApprove = async (row: OfficeExpenseRow) => {
    setActingId(row.id);
    try {
      await api.put(`/finance/office-expenses/${row.id}/decide`, { action: 'approve' });
      toast.success(`Approved ${fmtINR(row.amount)} (${row.vendor})`);
      await loadData();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to approve purchase');
    } finally {
      setActingId(null);
    }
  };

  const handleDeclineSubmit = async () => {
    if (!declineTarget) return;
    if (declineReason.trim().length < 5) {
      toast.error('Please enter a reason of at least 5 characters.');
      return;
    }
    setActingId(declineTarget.id);
    try {
      await api.put(`/finance/office-expenses/${declineTarget.id}/decide`, {
        action: 'reject',
        reason: declineReason.trim(),
      });
      toast.success('Purchase sent back to buyer with reason.');
      setDeclineTarget(null);
      setDeclineReason('');
      await loadData();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to decline purchase');
    } finally {
      setActingId(null);
    }
  };

  const handleMarkPaidSubmit = async () => {
    if (!payTarget) return;
    setActingId(payTarget.id);
    try {
      await api.put(`/finance/office-expenses/${payTarget.id}/pay`, {
        paymentMethod: payMethod,
        paymentReference: payReference.trim() || undefined,
      });
      toast.success(`Marked ${fmtINR(payTarget.amount)} as paid.`);
      setPayTarget(null);
      setPayReference('');
      await loadData();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to record payment');
    } finally {
      setActingId(null);
    }
  };

  const pendingRows = useMemo(() => rows.filter((r) => r.status === 'pending'), [rows]);
  const approvedUnpaidRows = useMemo(() => rows.filter((r) => r.status === 'approved'), [rows]);
  const sentBackRows = useMemo(() => rows.filter((r) => r.status === 'rejected'), [rows]);
  const decidedTodayRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.decidedAt &&
          String(r.decidedAt).startsWith(todayISO) &&
          ['approved', 'rejected', 'reimbursed'].includes(r.status)
      ),
    [rows, todayISO]
  );

  const filteredRows = useMemo(
    () =>
      rows.filter((r) => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
        const effectiveDate = String(r.billDate || r.submittedAt || '');
        if (month && !effectiveDate.startsWith(month) && r.status !== 'pending' && r.status !== 'rejected') {
          return false;
        }
        return true;
      }),
    [rows, statusFilter, categoryFilter, month]
  );

  const maxCategoryAmount = useMemo(() => {
    const vals = (summary?.byCategory || []).map((c) => c.amount);
    return Math.max(...vals, 1);
  }, [summary]);

  const renderPurchaseForm = (inDialog = false) => (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label>What was bought *</Label>
        <Input
          value={formData.description}
          onChange={(e) => setFormData((p) => ({ ...p, description: e.target.value }))}
          placeholder="e.g. A4 printing paper & whiteboard markers"
          maxLength={200}
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1.5">
          <Label>Category *</Label>
          <Select
            value={formData.category}
            onValueChange={(v) => setFormData((p) => ({ ...p, category: v }))}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OFFICE_CATEGORIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Amount (₹) *</Label>
          <Input
            type="number"
            min="1"
            step="0.01"
            value={formData.amount}
            onChange={(e) => setFormData((p) => ({ ...p, amount: e.target.value }))}
            placeholder="0.00"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>Vendor *</Label>
        <Input
          value={formData.vendor}
          onChange={(e) => setFormData((p) => ({ ...p, vendor: e.target.value }))}
          placeholder="e.g. Metro Stationers"
          maxLength={120}
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1.5">
          <Label>Bill Date *</Label>
          <Input
            type="date"
            max={todayISO}
            value={formData.billDate}
            onChange={(e) => setFormData((p) => ({ ...p, billDate: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Bill / Invoice No.</Label>
          <Input
            value={formData.billNumber}
            onChange={(e) => setFormData((p) => ({ ...p, billNumber: e.target.value }))}
            placeholder="Optional"
            maxLength={60}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>Bill / Receipt (PDF or image, required, max 5) *</Label>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border bg-muted/40 hover:bg-muted text-xs font-medium cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            {uploading ? 'Uploading...' : 'Attach Bill'}
            <input
              type="file"
              accept=".pdf,image/*"
              multiple
              disabled={uploading}
              className="hidden"
              onChange={(e) => {
                handleReceiptUpload(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          <span className="text-[11px] text-muted-foreground">
            {formData.receipts.length}/5 attached
          </span>
        </div>
        {formData.receipts.length > 0 && (
          <div className="space-y-1 pt-1">
            {formData.receipts.map((url, idx) => (
              <div
                key={`${url}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 px-2.5 py-1 text-xs"
              >
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary hover:underline truncate flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  Bill #{idx + 1}
                </a>
                <button
                  type="button"
                  onClick={() =>
                    setFormData((p) => ({
                      ...p,
                      receipts: p.receipts.filter((_, i) => i !== idx),
                    }))
                  }
                  className="text-muted-foreground hover:text-destructive"
                  title="Remove bill"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {!inDialog && (
        <div className="flex items-center gap-2 pt-2">
          <Button className="flex-1" onClick={handleSubmitForm} disabled={submitting || uploading}>
            {submitting
              ? 'Sending...'
              : editingClaimId
                ? 'Fix and resend to Finance'
                : 'Send to finance'}
          </Button>
          {editingClaimId && (
            <Button variant="outline" onClick={resetForm} disabled={submitting}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </div>
  );

  // =========================================================================
  // FRONT DESK VIEW
  // =========================================================================
  if (mode === 'front_desk') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2 text-foreground">
              <Receipt className="w-6 h-6 text-primary" />
              Office Expenses
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              Record office purchases with receipts and send them directly to Finance for approval.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="h-8 w-40 text-xs"
            />
            <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
              <RefreshCw className={cn('w-4 h-4 mr-1.5', loading && 'animate-spin')} />
              Refresh
            </Button>
          </div>
        </div>

        {/* 3 Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="bg-card border-border/80 shadow-sm">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Spent This Month
              </p>
              <p className="text-2xl font-extrabold text-foreground mt-1">
                {fmtINR(summary?.approvedThisMonth.amount)}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {summary?.approvedThisMonth.count || 0} approved purchase(s)
              </p>
            </CardContent>
          </Card>

          <Card className="bg-card border-amber-500/30 shadow-sm">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                Waiting for Finance
              </p>
              <p className="text-2xl font-extrabold text-amber-700 dark:text-amber-300 mt-1">
                {fmtINR(summary?.waitingApproval.amount)}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {summary?.waitingApproval.count || 0} pending review
              </p>
            </CardContent>
          </Card>

          <Card className="bg-card border-blue-500/30 shadow-sm">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                Approved & Payment Due
              </p>
              <p className="text-2xl font-extrabold text-blue-700 dark:text-blue-300 mt-1">
                {fmtINR(summary?.approvedNotPaid.amount)}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {summary?.approvedNotPaid.count || 0} awaiting payout
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Sent-back block */}
        {sentBackRows.length > 0 && (
          <Card className="border-destructive/40 bg-destructive/5 shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-base text-destructive flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Sent Back by Finance ({sentBackRows.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Review Finance&apos;s note, update the details or bill, and resend.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {sentBackRows.map((row) => (
                <div
                  key={row.id}
                  className="rounded-lg border border-destructive/25 bg-card p-3 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-foreground">{row.description}</span>
                      <span className="text-xs font-bold text-foreground">{fmtINR(row.amount)}</span>
                      <Badge variant="outline" className="text-[11px]">{row.categoryLabel}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {row.vendor} · Bill {fmtDate(row.billDate)}
                    </p>
                    {row.remarks && (
                      <p className="text-xs text-destructive font-medium">
                        Finance reason: {row.remarks}
                      </p>
                    )}
                  </div>
                  {canSubmit && (
                    <Button size="sm" variant="outline" onClick={() => startFixAndResend(row)}>
                      <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                      Fix and resend
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Main 2-column layout: Month table + Record form in right rail */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2 bg-card border-border/80 shadow-sm">
            <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-base">Monthly Purchases ({filteredRows.length})</CardTitle>
              <div className="flex items-center gap-2">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="h-8 w-36 text-xs">
                    <SelectValue placeholder="All Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="pending">Waiting</SelectItem>
                    <SelectItem value="approved">Approved</SelectItem>
                    <SelectItem value="reimbursed">Paid</SelectItem>
                    <SelectItem value="rejected">Sent Back</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger className="h-8 w-36 text-xs">
                    <SelectValue placeholder="All Categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    {OFFICE_CATEGORIES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground py-8 text-center">Loading...</p>
              ) : filteredRows.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No office purchases recorded for this selection.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase text-muted-foreground border-b">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Item & Vendor</th>
                        <th className="py-2 pr-3">Category</th>
                        <th className="py-2 pr-3 text-right">Amount</th>
                        <th className="py-2 pr-3">Bill</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => (
                        <tr key={row.id} className="border-b last:border-0 hover:bg-muted/20">
                          <td className="py-2.5 pr-3 whitespace-nowrap text-xs text-muted-foreground">
                            {fmtDate(row.billDate || row.submittedAt)}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-foreground">{row.description}</div>
                            <div className="text-xs text-muted-foreground">
                              {row.vendor}
                              {row.billNumber ? ` · #${row.billNumber}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <Badge variant="outline" className="text-xs">
                              {row.categoryLabel}
                            </Badge>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap text-right font-semibold text-foreground">
                            {fmtINR(row.amount)}
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            {row.receipts?.length > 0 ? (
                              <a
                                href={row.receipts[0]}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                              >
                                Bill{row.receipts.length > 1 ? ` (${row.receipts.length})` : ''}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="py-2.5 whitespace-nowrap">
                            <StatusChip status={row.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Right Rail: Record Form */}
          <Card className="bg-card border-border/80 shadow-sm h-fit">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                {editingClaimId ? 'Fix & Resend Purchase' : 'Record Office Purchase'}
              </CardTitle>
              <CardDescription className="text-xs">
                Attach the bill (PDF or image) and send directly to Finance.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {canSubmit ? (
                renderPurchaseForm(false)
              ) : (
                <p className="text-xs text-muted-foreground">
                  View-only mode. Only Front Office Admin, Finance Admin, or Org Admin can submit purchases.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // =========================================================================
  // FINANCE / ORG ADMIN / CEO VIEW
  // =========================================================================
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2 text-foreground">
            <Receipt className="w-6 h-6 text-primary" />
            Office Expenses
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Review office purchases with receipts, approve or decline with a reason, and record payouts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="month"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="h-8 w-40 text-xs"
          />
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
            <RefreshCw className={cn('w-4 h-4 mr-1.5', loading && 'animate-spin')} />
            Refresh
          </Button>
          {canSubmit && (
            <Button
              size="sm"
              onClick={() => {
                resetForm();
                setAddModalOpen(true);
              }}
            >
              <Plus className="w-4 h-4 mr-1.5" />
              Add a purchase myself
            </Button>
          )}
        </div>
      </div>

      {/* 3 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="bg-card border-amber-500/35 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              Waiting for Approval
            </p>
            <p className="text-2xl font-extrabold text-amber-700 dark:text-amber-300 mt-1">
              {fmtINR(summary?.waitingApproval.amount)}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {summary?.waitingApproval.count || 0} claim(s) waiting
            </p>
          </CardContent>
        </Card>

        <Card className="bg-card border-blue-500/35 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
              Approved This Month
            </p>
            <p className="text-2xl font-extrabold text-blue-700 dark:text-blue-300 mt-1">
              {fmtINR(summary?.approvedThisMonth.amount)}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {summary?.approvedThisMonth.count || 0} approved purchase(s)
            </p>
          </CardContent>
        </Card>

        <Card className="bg-card border-emerald-500/35 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Paid Out This Month
            </p>
            <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1">
              {fmtINR(summary?.paidThisMonth.amount)}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {summary?.paidThisMonth.count || 0} reimbursed
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Tabs: Pending approvals vs All purchases */}
      <Tabs value={financeTab} onValueChange={(v) => setFinanceTab(v as 'pending' | 'all')}>
        <TabsList>
          <TabsTrigger value="pending" className="gap-1.5">
            Pending approvals
            {pendingRows.length > 0 && (
              <Badge className="bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40 text-[10px] px-1.5 py-0">
                {pendingRows.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="all">All Purchases ({filteredRows.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="pending" className="space-y-4 mt-4">
          <Card className="bg-card border-border/80 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-600" />
                Waiting for Finance Decision
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {pendingRows.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No office expense claims waiting for approval.
                </p>
              ) : (
                pendingRows.map((row) => (
                  <div
                    key={row.id}
                    className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">{row.description}</span>
                        <Badge variant="outline" className="text-[11px]">{row.categoryLabel}</Badge>
                        <span className="text-sm font-bold text-primary">{fmtINR(row.amount)}</span>
                      </div>
                      <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-3">
                        <span>Buyer: <strong className="text-foreground">{row.buyerName}</strong></span>
                        <span>Vendor: {row.vendor}</span>
                        <span>Bill Date: {fmtDate(row.billDate || row.submittedAt)}</span>
                        {row.receipts?.length > 0 && (
                          <a
                            href={row.receipts[0]}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                          >
                            View Bill{row.receipts.length > 1 ? ` (${row.receipts.length})` : ''}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>

                    {canDecideOrPay ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          disabled={actingId === row.id}
                          onClick={() => handleApprove(row)}
                        >
                          <Check className="w-3.5 h-3.5 mr-1" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive border-destructive/30 hover:bg-destructive/10"
                          disabled={actingId === row.id}
                          onClick={() => {
                            setDeclineTarget(row);
                            setDeclineReason('');
                          }}
                        >
                          <XCircle className="w-3.5 h-3.5 mr-1" />
                          Decline
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">View only</span>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="all" className="mt-4">
          <Card className="bg-card border-border/80 shadow-sm">
            <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-base">All Office Purchases</CardTitle>
              <div className="flex items-center gap-2">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="h-8 w-36 text-xs">
                    <SelectValue placeholder="All Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="approved">Approved</SelectItem>
                    <SelectItem value="reimbursed">Paid</SelectItem>
                    <SelectItem value="rejected">Declined</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger className="h-8 w-36 text-xs">
                    <SelectValue placeholder="All Categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    {OFFICE_CATEGORIES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {filteredRows.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center">No office purchases found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase text-muted-foreground border-b">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Buyer</th>
                        <th className="py-2 pr-3">Item & Vendor</th>
                        <th className="py-2 pr-3">Category</th>
                        <th className="py-2 pr-3 text-right">Amount</th>
                        <th className="py-2 pr-3">Bill</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => (
                        <tr key={row.id} className="border-b last:border-0 hover:bg-muted/20">
                          <td className="py-2.5 pr-3 whitespace-nowrap text-xs text-muted-foreground">
                            {fmtDate(row.billDate || row.submittedAt)}
                          </td>
                          <td className="py-2.5 pr-3 text-xs font-medium text-foreground">
                            {row.buyerName}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-foreground">{row.description}</div>
                            <div className="text-xs text-muted-foreground">{row.vendor}</div>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <Badge variant="outline" className="text-xs">{row.categoryLabel}</Badge>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap text-right font-semibold">
                            {fmtINR(row.amount)}
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            {row.receipts?.length > 0 ? (
                              <a
                                href={row.receipts[0]}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                              >
                                Bill <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 whitespace-nowrap">
                            <StatusChip status={row.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Bottom 3-block grid: Approved not paid yet + Month by category + Decided today */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Approved, not paid yet */}
        <Card className="bg-card border-border/80 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Banknote className="w-4 h-4 text-primary" />
              Approved, not paid yet ({approvedUnpaidRows.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {approvedUnpaidRows.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                All approved purchases have been paid.
              </p>
            ) : (
              approvedUnpaidRows.map((row) => (
                <div
                  key={row.id}
                  className="rounded-lg border border-border/70 bg-muted/20 p-3 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground truncate">{row.description}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {row.vendor} · {row.buyerName}
                    </p>
                    <p className="text-xs font-bold text-primary mt-0.5">{fmtINR(row.amount)}</p>
                  </div>
                  {canDecideOrPay && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs shrink-0"
                      onClick={() => {
                        setPayTarget(row);
                        setPayMethod('UPI');
                        setPayReference('');
                      }}
                    >
                      Mark paid
                    </Button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Month by category with bars */}
        <Card className="bg-card border-border/80 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Month by category</CardTitle>
            <CardDescription className="text-xs">{month} approved &amp; paid spend</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!summary || summary.byCategory.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No approved spend in {month}.
              </p>
            ) : (
              summary.byCategory.map((cat) => {
                const pct = Math.max(4, Math.round((cat.amount / maxCategoryAmount) * 100));
                return (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">
                        {cat.label} ({cat.count})
                      </span>
                      <span className="font-semibold text-foreground">{fmtINR(cat.amount)}</span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Decided today */}
        <Card className="bg-card border-border/80 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Decided today ({decidedTodayRows.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {decidedTodayRows.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No office expenses decided today yet.
              </p>
            ) : (
              decidedTodayRows.map((row) => (
                <div key={row.id} className="rounded-lg border border-border/70 bg-muted/20 p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground truncate">{row.description}</span>
                    <StatusChip status={row.status} />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {row.vendor} · {fmtINR(row.amount)}
                    {row.decidedByName ? ` · by ${row.decidedByName}` : ''}
                  </p>
                  {row.remarks && (
                    <p className="text-[11px] text-foreground">Note: {row.remarks}</p>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Add a purchase myself Dialog */}
      <Dialog open={addModalOpen} onOpenChange={setAddModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Office Purchase</DialogTitle>
            <DialogDescription>
              Submit an office purchase with bill attachment.
            </DialogDescription>
          </DialogHeader>
          {renderPurchaseForm(true)}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddModalOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmitForm} disabled={submitting || uploading}>
              {submitting ? 'Submitting...' : 'Submit Purchase'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Decline Reason Dialog */}
      <Dialog open={Boolean(declineTarget)} onOpenChange={(open) => !open && setDeclineTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Decline Office Expense</DialogTitle>
            <DialogDescription>
              {declineTarget
                ? `${declineTarget.description} · ${declineTarget.vendor} (${fmtINR(declineTarget.amount)})`
                : 'Enter a reason to send this purchase back to the buyer.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="decline-expense-reason">Reason (at least 5 characters) *</Label>
            <Input
              id="decline-expense-reason"
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              placeholder="e.g. Bill image is blurry, please upload clear GST invoice"
              maxLength={300}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeclineTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={declineReason.trim().length < 5 || actingId === declineTarget?.id}
              onClick={handleDeclineSubmit}
            >
              Confirm Decline
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mark Paid Dialog */}
      <Dialog open={Boolean(payTarget)} onOpenChange={(open) => !open && setPayTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark Office Expense Paid</DialogTitle>
            <DialogDescription>
              {payTarget
                ? `${payTarget.description} · ${payTarget.vendor} (${fmtINR(payTarget.amount)})`
                : 'Record payment mode and reference.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>Payment Mode *</Label>
              <Select value={payMethod} onValueChange={setPayMethod}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_MODES.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Payment Reference / UTR</Label>
              <Input
                value={payReference}
                onChange={(e) => setPayReference(e.target.value)}
                placeholder="e.g. UTR402918231"
                maxLength={100}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayTarget(null)}>
              Cancel
            </Button>
            <Button disabled={!payMethod || actingId === payTarget?.id} onClick={handleMarkPaidSubmit}>
              Confirm Paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
