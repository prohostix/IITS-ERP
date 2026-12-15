import { useState, useEffect } from 'react';
import { Search, ChevronDown, ChevronUp, Plus, Receipt, BookOpen } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import api from '@/lib/api';
import { BankLineLinkBox } from '@/components/bank/BankLineLinkBox';

export function FinanceStudentPaymentLogsPanel({ onViewLedger }: { onViewLedger?: (studentId: string) => void } = {}) {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  // Dialog states
  const [receiptDialog, setReceiptDialog] = useState<{ open: boolean, enrId: string | null }>({ open: false, enrId: null });
  const [extraFeeDialog, setExtraFeeDialog] = useState<{ open: boolean, enrId: string | null }>({ open: false, enrId: null });
  
  // Forms
  const [receiptForm, setReceiptForm] = useState({ amount: '', paymentMode: 'Bank Transfer', referenceNo: '', remarks: '', receiptDate: new Date().toISOString().split('T')[0] });
  const [extraFeeForm, setExtraFeeForm] = useState({ amount: '', reason: '' });

  // Filters
  const [universityId, setUniversityId] = useState('all');
  const [programId, setProgramId] = useState('all');
  const [branchId, setBranchId] = useState('all');

  const [universities, setUniversities] = useState<any[]>([]);
  const [programs, setPrograms] = useState<any[]>([]);
  const [centers, setCenters] = useState<any[]>([]);

  useEffect(() => { 
    fetchLogs(); 
  }, [search, universityId, programId, branchId]);

  useEffect(() => {
    api.get('/operations/universities').then(r => setUniversities(r.data.data || [])).catch(() => {});
    api.get('/operations/programs').then(r => setPrograms(r.data.data || [])).catch(() => {});
    api.get('/operations/centers/options').then(r => setCenters(r.data.data || [])).catch(() => {});
  }, []);

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const res = await api.get('/finance/student-payments', { 
        params: { search, universityId, programId, branchId } 
      });
      setLogs(res.data.data);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to fetch logs');
    } finally {
      setLoading(false);
    }
  };

  const [selectedBankLineId, setSelectedBankLineId] = useState<string | null>(null);
  const [submittingReceipt, setSubmittingReceipt] = useState(false);
  const [receiptBankLinks, setReceiptBankLinks] = useState<Record<string, { linked: boolean; reference?: string | null; description?: string | null }>>({});
  const [linkDialog, setLinkDialog] = useState<{ open: boolean; receipt: any | null }>({ open: false, receipt: null });
  const [linkSelectedLineId, setLinkSelectedLineId] = useState<string | null>(null);
  const [linkingExisting, setLinkingExisting] = useState(false);

  const loadReceiptBankLink = async (receiptId: string) => {
    try {
      const res = await api.get(`/finance/bank-reconciliation/payments/student_receipt/${receiptId}/line`);
      const info = res.data?.data;
      setReceiptBankLinks((prev) => ({
        ...prev,
        [receiptId]: info?.linked
          ? { linked: true, reference: info.reference || info.description || 'Linked', description: info.description }
          : { linked: false },
      }));
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    const receiptIds = logs.flatMap((l: any) => (l.receipts || []).map((r: any) => r.id)).filter(Boolean);
    const missing = receiptIds.filter((id: string) => !(id in receiptBankLinks));
    if (missing.length === 0) return;
    missing.slice(0, 30).forEach((id: string) => {
      loadReceiptBankLink(id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs]);

  const handleLinkExistingReceipt = async () => {
    if (!linkDialog.receipt || !linkSelectedLineId) return;
    setLinkingExisting(true);
    try {
      await api.post(`/finance/bank-reconciliation/lines/${linkSelectedLineId}/allocations`, {
        erpType: 'student_receipt',
        erpId: linkDialog.receipt.id,
      });
      toast.success('Receipt linked to bank statement line');
      await loadReceiptBankLink(linkDialog.receipt.id);
      setLinkDialog({ open: false, receipt: null });
      setLinkSelectedLineId(null);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to link bank line');
    } finally {
      setLinkingExisting(false);
    }
  };

  const handleRecordReceipt = async (linkBank = false) => {
    if (!receiptDialog.enrId) return;
    setSubmittingReceipt(true);
    try {
      const payload = linkBank && selectedBankLineId
        ? { ...receiptForm, bankTransactionId: selectedBankLineId }
        : receiptForm;
      await api.post(`/finance/student-payments/${receiptDialog.enrId}/receipt`, payload);
      toast.success(linkBank && selectedBankLineId ? 'Receipt recorded and linked to bank statement' : 'Receipt recorded successfully');
      setReceiptDialog({ open: false, enrId: null });
      setSelectedBankLineId(null);
      setReceiptForm({ amount: '', paymentMode: 'Bank Transfer', referenceNo: '', remarks: '', receiptDate: new Date().toISOString().split('T')[0] });
      fetchLogs();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to record receipt');
    } finally {
      setSubmittingReceipt(false);
    }
  };

  const handleAddExtraFee = async () => {
    if (!extraFeeDialog.enrId) return;
    try {
      await api.post(`/finance/student-payments/${extraFeeDialog.enrId}/extra-fee`, extraFeeForm);
      toast.success('Extra fee added successfully');
      setExtraFeeDialog({ open: false, enrId: null });
      setExtraFeeForm({ amount: '', reason: '' });
      fetchLogs();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to add extra fee');
    }
  };

  const toggleRow = (id: string) => {
    setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-start">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Student Payment Log</h2>
          <p className="text-sm text-slate-500 mt-1">Payment Logs Directory - View comprehensive status of student fee completion</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input 
              placeholder="Search by name, enrollment..." 
              className="pl-8 w-[250px] bg-white"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && fetchLogs()}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 bg-white p-3 rounded-lg border shadow-sm">
        <Select value={universityId} onValueChange={setUniversityId}>
          <SelectTrigger className="w-[180px]"><SelectValue placeholder="All Universities" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Universities</SelectItem>
            {universities.map((u: any) => (
              <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={programId} onValueChange={setProgramId}>
          <SelectTrigger className="w-[180px]"><SelectValue placeholder="All Programs" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Programs</SelectItem>
            {programs.map((p: any) => (
              <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={branchId} onValueChange={setBranchId}>
          <SelectTrigger className="w-[180px]"><SelectValue placeholder="All Branches" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Branches</SelectItem>
            {centers.map((c: any) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="border-none shadow-sm">
        <CardContent className="p-0">
          <div className="rounded-md border bg-white">
            <div className="grid grid-cols-12 gap-4 p-4 border-b font-medium text-xs text-muted-foreground uppercase tracking-wider bg-slate-50/50">
              <div className="col-span-4 pl-8">Student Details</div>
              <div className="col-span-3">Program</div>
              <div className="col-span-1 text-right">Total Fee</div>
              <div className="col-span-2 text-right">Amount Received</div>
              <div className="col-span-1 text-right">Balance</div>
              <div className="col-span-1 text-center">Status</div>
            </div>

            {loading ? (
              <div className="p-8 text-center text-slate-500">Loading...</div>
            ) : logs.length === 0 ? (
              <div className="p-8 text-center text-slate-500">No payment logs found</div>
            ) : (
              <div className="divide-y">
                {logs.map((log) => (
                  <div key={log.id} className="group">
                    <div className="grid grid-cols-12 gap-4 p-4 items-center hover:bg-slate-50/50 transition-colors">
                      <div className="col-span-4 flex items-center gap-3">
                        <button onClick={() => toggleRow(log.id)} className="p-1 hover:bg-slate-200 rounded-md transition-colors text-slate-400">
                          {expandedRows[log.id] ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                        <div>
                          <p className="font-semibold text-slate-900">{log.studentName}</p>
                          <p className="text-xs text-slate-500">{log.enrollmentNumber}</p>
                        </div>
                      </div>
                      <div className="col-span-3">
                        <p className="text-sm font-medium text-slate-700">
                          {log.program?.name}
                          {log.program?.billingCycle && (
                            <span className="text-xs text-slate-500 ml-1">
                              ({log.program.billingCycle === 'per_semester' ? 'Semester' : log.program.billingCycle === 'per_year' || log.program.billingCycle === 'yearly' ? 'Yearly' : log.program.billingCycle === 'one_time' ? 'One Time' : log.program.billingCycle})
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="col-span-1 text-right font-semibold">₹{log.totalFee?.toLocaleString()}</div>
                      <div className="col-span-2 text-right font-medium text-green-600">₹{log.received?.toLocaleString()}</div>
                      <div className="col-span-1 text-right font-bold text-orange-600">₹{log.balance?.toLocaleString()}</div>
                      <div className="col-span-1 text-center">
                        <Badge variant="outline" className={
                          log.status === 'Paid' ? 'bg-green-50 text-green-700 border-green-200' :
                          log.status === 'Partial' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                          log.status === 'No Fee Set' ? 'bg-slate-50 text-slate-700 border-slate-200' :
                          'bg-orange-50 text-orange-700 border-orange-200'
                        }>
                          {log.status}
                        </Badge>
                      </div>
                    </div>

                    {expandedRows[log.id] && (
                      <div className="pl-14 pr-4 py-4 bg-slate-50 border-t">
                        <div className="flex justify-between items-center mb-4">
                          <h4 className="font-semibold text-sm text-slate-800">Fee Breakdown & Receipts</h4>
                          <div className="flex gap-2">
                            {onViewLedger && (
                              <Button size="sm" variant="outline" className="text-blue-600 border-blue-200 hover:bg-blue-50" onClick={() => onViewLedger(log.id)}>
                                <BookOpen className="w-3.5 h-3.5 mr-1" /> View Ledger
                              </Button>
                            )}
                            <Button size="sm" variant="outline" onClick={() => setExtraFeeDialog({ open: true, enrId: log.id })}>
                              <Plus className="w-3.5 h-3.5 mr-1" /> Add Extra Fee
                            </Button>
                            <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setReceiptDialog({ open: true, enrId: log.id })}>
                              <Receipt className="w-3.5 h-3.5 mr-1" /> Record Receipt
                            </Button>
                          </div>
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {/* Main Fee Cards (Breakdown) */}
                          {log.feeBreakdown && log.feeBreakdown.length > 0 ? (
                            (() => {
                              let remainingReceived = log.received || 0;
                              let firstUnpaidFound = false;

                              return log.feeBreakdown.map((b: any, idx: number) => {
                                const semTotal = Number(b.baseFee || 0) + Number(b.examFee || 0) + (Array.isArray(b.additionalFees) ? b.additionalFees.reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0) : 0);
                                
                                let semStatus = 'Locked';
                                
                                if (remainingReceived >= semTotal && semTotal > 0) {
                                  semStatus = 'Paid';
                                  remainingReceived -= semTotal;
                                } else if (remainingReceived > 0) {
                                  semStatus = 'Partial';
                                  remainingReceived = 0;
                                  firstUnpaidFound = true;
                                } else if (!firstUnpaidFound) {
                                  semStatus = 'Current';
                                  firstUnpaidFound = true;
                                } else {
                                  semStatus = 'Locked';
                                }

                                const isLocked = semStatus === 'Locked';

                                return (
                                  <div key={idx} className={`bg-white border rounded-xl p-4 shadow-sm ${isLocked ? 'opacity-70' : ''}`}>
                                    <div className="flex justify-between items-start mb-3">
                                      <Badge variant="secondary" className="bg-slate-100 text-slate-600 uppercase text-[10px] tracking-wider">
                                        {b.installmentType === 'semester' || log.program?.billingCycle === 'per_semester' ? `Semester ${b.year || idx + 1}` : `Year ${b.year || idx + 1}`}
                                      </Badge>
                                      {isLocked ? (
                                        <Badge variant="outline" className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-slate-200">Locked</Badge>
                                      ) : semStatus === 'Paid' ? (
                                        <Badge variant="outline" className="uppercase text-[10px] tracking-wider bg-green-50 text-green-600 border-green-200">Paid</Badge>
                                      ) : semStatus === 'Partial' ? (
                                        <Badge variant="outline" className="uppercase text-[10px] tracking-wider bg-yellow-50 text-yellow-600 border-yellow-200">Partial</Badge>
                                      ) : (
                                        <Badge variant="outline" className="uppercase text-[10px] tracking-wider bg-blue-50 text-blue-600 border-blue-200">Current</Badge>
                                      )}
                                    </div>
                                    <div className="space-y-2 text-sm">
                                      <div className="flex justify-between"><span className="text-slate-500">Amount:</span><span className="font-semibold">₹{semTotal.toLocaleString()}</span></div>
                                    </div>
                                  </div>
                                );
                              });
                            })()
                          ) : (
                            <div className="bg-white border rounded-xl p-4 shadow-sm">
                              <div className="flex justify-between items-start mb-3">
                                <Badge variant="secondary" className="bg-slate-100 text-slate-600 uppercase text-[10px] tracking-wider">Total Enrollment Fee</Badge>
                              </div>
                              <div className="space-y-2 text-sm">
                                <div className="flex justify-between"><span className="text-slate-500">Amount:</span><span className="font-semibold">₹{log.baseFee?.toLocaleString()}</span></div>
                              </div>
                            </div>
                          )}

                          {/* Extra Fees */}
                          {log.extraFees?.map((fee: any, idx: number) => (
                            <div key={idx} className="bg-orange-50/50 border border-orange-100 rounded-xl p-4 shadow-sm">
                              <div className="flex justify-between items-start mb-3">
                                <Badge variant="outline" className="bg-white text-orange-600 uppercase text-[10px] tracking-wider border-orange-200">Extra Fee</Badge>
                                <span className="text-[10px] text-slate-400">{new Date(fee.date).toLocaleDateString()}</span>
                              </div>
                              <div className="space-y-2 text-sm">
                                <div className="flex justify-between"><span className="text-slate-500">Amount:</span><span className="font-semibold text-orange-700">₹{fee.amount?.toLocaleString()}</span></div>
                                <div className="flex justify-between"><span className="text-slate-500">Reason:</span><span className="text-slate-700 truncate ml-2">{fee.reason}</span></div>
                              </div>
                            </div>
                          ))}

                          {/* Receipts */}
                          {log.receipts?.map((receipt: any) => {
                            const bankLink = receiptBankLinks[receipt.id];
                            return (
                            <div key={receipt.id} className="bg-green-50/50 dark:bg-emerald-950/20 border border-green-100 dark:border-emerald-800/40 rounded-xl p-4 shadow-sm">
                              <div className="flex justify-between items-start mb-3">
                                <Badge variant="outline" className="bg-card text-emerald-700 dark:text-emerald-300 uppercase text-[10px] tracking-wider border-emerald-200 dark:border-emerald-800">Receipt</Badge>
                                <span className="text-[10px] text-muted-foreground">{new Date(receipt.receiptDate).toLocaleDateString()}</span>
                              </div>
                              <div className="space-y-2 text-sm">
                                <div className="flex justify-between"><span className="text-muted-foreground">Received:</span><span className="font-semibold text-emerald-700 dark:text-emerald-300">₹{receipt.amount?.toLocaleString()}</span></div>
                                <div className="flex justify-between"><span className="text-muted-foreground">Mode:</span><span className="text-foreground truncate ml-2">{receipt.paymentMode}</span></div>
                                {receipt.referenceNo && <div className="flex justify-between"><span className="text-muted-foreground">Ref:</span><span className="text-foreground truncate ml-2 text-xs">{receipt.referenceNo}</span></div>}
                                <div className="flex items-center justify-between pt-2 mt-1 border-t border-border/50">
                                  <span className="text-xs text-muted-foreground">Bank statement:</span>
                                  {bankLink?.linked ? (
                                    <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 font-mono max-w-[140px] truncate">
                                      {bankLink.reference}
                                    </Badge>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-6 px-2 text-[11px]"
                                      onClick={() => {
                                        setLinkDialog({ open: true, receipt });
                                        setLinkSelectedLineId(null);
                                      }}
                                    >
                                      Link bank line
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Record Receipt Dialog */}
      <Dialog open={receiptDialog.open} onOpenChange={(val) => { setReceiptDialog({ ...receiptDialog, open: val }); if (!val) setSelectedBankLineId(null); }}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record Receipt</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Amount (₹)</Label>
              <Input type="number" value={receiptForm.amount} onChange={e => setReceiptForm({...receiptForm, amount: e.target.value})} />
            </div>
            <div className="space-y-2">
              <Label>Payment Mode</Label>
              <Select value={receiptForm.paymentMode} onValueChange={v => setReceiptForm({...receiptForm, paymentMode: v})}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                  <SelectItem value="UPI">UPI</SelectItem>
                  <SelectItem value="Cash">Cash</SelectItem>
                  <SelectItem value="Cheque">Cheque</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Reference No (Optional)</Label>
              <Input value={receiptForm.referenceNo} onChange={e => setReceiptForm({...receiptForm, referenceNo: e.target.value})} />
            </div>
            <div className="space-y-2">
              <Label>Receipt Date</Label>
              <Input type="date" value={receiptForm.receiptDate} onChange={e => setReceiptForm({...receiptForm, receiptDate: e.target.value})} />
            </div>
            <div className="space-y-2">
              <Label>Remarks</Label>
              <Input value={receiptForm.remarks} onChange={e => setReceiptForm({...receiptForm, remarks: e.target.value})} />
            </div>
            <BankLineLinkBox
              amount={Number(receiptForm.amount) || 0}
              date={receiptForm.receiptDate}
              direction="in"
              selectedId={selectedBankLineId}
              onSelect={setSelectedBankLineId}
              disabled={submittingReceipt}
            />
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => { setReceiptDialog({ open: false, enrId: null }); setSelectedBankLineId(null); }} disabled={submittingReceipt}>
              Cancel
            </Button>
            <Button variant="secondary" onClick={() => handleRecordReceipt(false)} disabled={submittingReceipt}>
              Record without linking
            </Button>
            <Button onClick={() => handleRecordReceipt(true)} disabled={submittingReceipt || !selectedBankLineId}>
              {submittingReceipt ? 'Saving...' : 'Record and link'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Link Existing Receipt to Bank Line Dialog */}
      <Dialog open={linkDialog.open} onOpenChange={(val) => { setLinkDialog({ open: val, receipt: val ? linkDialog.receipt : null }); if (!val) setLinkSelectedLineId(null); }}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Link Receipt to Bank Statement Line</DialogTitle>
          </DialogHeader>
          {linkDialog.receipt && (
            <div className="space-y-4 py-2">
              <div className="rounded-lg border bg-muted/30 p-3 text-xs flex flex-wrap gap-4">
                <span>Amount: <strong>₹{Number(linkDialog.receipt.amount || 0).toLocaleString('en-IN')}</strong></span>
                <span>Date: <strong>{new Date(linkDialog.receipt.receiptDate).toLocaleDateString()}</strong></span>
                {linkDialog.receipt.referenceNo && <span>Ref: <strong className="font-mono">{linkDialog.receipt.referenceNo}</strong></span>}
              </div>
              <BankLineLinkBox
                amount={Number(linkDialog.receipt.amount) || 0}
                date={String(linkDialog.receipt.receiptDate || '').slice(0, 10)}
                direction="in"
                selectedId={linkSelectedLineId}
                onSelect={setLinkSelectedLineId}
                disabled={linkingExisting}
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkDialog({ open: false, receipt: null })} disabled={linkingExisting}>
              Cancel
            </Button>
            <Button onClick={handleLinkExistingReceipt} disabled={linkingExisting || !linkSelectedLineId}>
              {linkingExisting ? 'Linking...' : 'Link bank line'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Extra Fee Dialog */}
      <Dialog open={extraFeeDialog.open} onOpenChange={(val) => setExtraFeeDialog({ ...extraFeeDialog, open: val })}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Extra Fee</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Amount (₹)</Label>
              <Input type="number" value={extraFeeForm.amount} onChange={e => setExtraFeeForm({...extraFeeForm, amount: e.target.value})} />
            </div>
            <div className="space-y-2">
              <Label>Reason</Label>
              <Input placeholder="e.g. Late Fee, Study Material..." value={extraFeeForm.reason} onChange={e => setExtraFeeForm({...extraFeeForm, reason: e.target.value})} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExtraFeeDialog({ open: false, enrId: null })}>Cancel</Button>
            <Button onClick={handleAddExtraFee}>Add Fee</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
