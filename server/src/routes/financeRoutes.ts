// @ts-nocheck
import express from 'express';
import {
  getInvoices,
  getInvoice,
  createInvoice,
  updateInvoice,
  deleteInvoice,
  approveInvoice,
  getPayments,
  getPayment,
  createPayment,
  updatePayment,
  deletePayment,
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  approveExpense,
  reimburseExpense,
  getOfficeExpenses,
  getOfficeExpensesSummary,
  createOfficeExpense,
  updateOfficeExpense,
  decideOfficeExpense,
  payOfficeExpense,
  getTargets,
  getTarget,
  createTarget,
  updateTarget,
  deleteTarget,
  getFeeStructures,
  getFeeStructure,
  createFeeStructure,
  updateFeeStructure,
  deleteFeeStructure,
  getAuthFees,
  createAuthFee,
  updateAuthFee,
  getPendingPaymentCenters,
  financeVerifyCenter,
  createStudyCenter,
  getIncomeExpenditureReport,
  getFinanceSalesUsers,
  getUniversityFeePayments,
  payUniversityFee,
  batchPayUniversityFees,
  getUniversityFeeBatches,
  getUniversityFeeTransactionDetails,
  getTotalReport,
  getReregPendingReport,
  getReregCompletedReport,
  getUniversityWalletLedger,
  addUniversityWalletTransaction,
  getFinanceSalesUsersReport,
  getFinanceOverviewStats
} from '../controllers/financeController.js';
import { upload } from '../middleware/upload.js';
import {
  getProgramFees,
  getProgramFee,
  createProgramFee,
  updateProgramFee,
  deleteProgramFee,
} from '../controllers/programFeeController.js';
import {
  getWalletTopUps,
  approveWalletTopUp,
  rejectWalletTopUp,
  getWalletLedger,
} from '../controllers/walletTopUpController.js';
import {
  getFinanceEnrollments,
  approveFinanceEnrollment,
  rejectFinanceEnrollment,
  getAllEnrollments,
  processRefund,
} from '../controllers/financeEnrollmentController.js';
import {
  getStudentPaymentLogs,
  recordReceipt,
  addExtraFee,
} from '../controllers/financeStudentPaymentController.js';
import {
  getFinanceSalaryConfigs,
  approveSalaryConfig,
} from '../controllers/salaryController.js';
import {
  importStatement,
  listStatements,
  deleteStatement,
  createManualBankLine,
  listBankAccounts,
  listTransactions,
  candidates as getBankMatchCandidates,
  matchTransaction,
  unmatchTransaction,
  ignoreTransaction,
  reportSummary as getBankReconciliationSummary,
  exportReport as exportBankReconciliationReport,
  getMatchableLines,
  getLineDetails,
  getLinePaymentCandidates,
  addLineAllocation,
  unlinkLineAllocation,
  closeLineWithDifference,
  reopenBankLine,
  getPaymentLinkedLine,
} from '../controllers/bankReconciliationController.js';
import {
  importBodySchema,
  manualLineBodySchema,
  matchBodySchema,
  remarksBodySchema,
  allocationCreateSchema,
  closeWithDifferenceSchema,
} from '../validation/bankReconciliationSchemas.js';
import {
  getUniversityAccountsAssignments,
  getEligibleUniversityAccountStaff,
  updateUniversityAccountAssignment,
  requireFinanceAdminEditor,
} from '../controllers/universityAccountsAssignmentController.js';
import { universityAccountAssignmentSchema } from '../validation/moduleSchemas.js';
import {
  getPayrollBatches,
  getPayrollBatch,
  financeApprovePayrollBatch,
  financeRejectPayrollBatch,
  markBatchPaymentInProgress,
  completeBatchPayment,
} from '../controllers/payrollController.js';
import {
  getCommissionAgainstUniversityReport,
  getUniversityFeePaymentReport,
  getReregPaymentReport,
  getStudentLedgerList,
  getStudentLedgerDetails,
  getCenterLedgerList,
  getCenterLedgerDetails,
  getRefundReport,
} from '../controllers/financeLedgerReportsController.js';
import { protect, authorize, requirePayrollAccess, requirePayrollFinanceApprover } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  invoiceCreateSchema,
  invoiceUpdateSchema,
  paymentCreateSchema,
  paymentUpdateSchema,
  expenseCreateSchema,
  expenseUpdateSchema,
  actionRemarksSchema,
  remarksOnlySchema,
  reimburseExpenseSchema,
  officeExpenseCreateSchema,
  officeExpenseUpdateSchema,
  officeExpenseDecideSchema,
  officeExpensePaySchema,
  targetCreateSchema,
  targetUpdateSchema,
  feeStructureCreateSchema,
  feeStructureUpdateSchema,
  authFeeCreateSchema,
  authFeeUpdateSchema,
  studyCenterCreateSchema,
  programFeeCreateSchema,
  programFeeUpdateSchema,
  recordReceiptSchema,
  addExtraFeeSchema,
  processRefundSchema,
  batchPayUniversityFeesSchema,
  payUniversityFeeSchema,
  payrollBatchApproveSchema,
  payrollBatchRejectSchema,
  payrollBatchCompletePaymentSchema,
  universityWalletTransactionSchema,
} from '../validation/coreSchemas.js';

const router = express.Router();

router.use(protect);

// Invoices
router.route('/invoices').get(getInvoices).post(validateBody(invoiceCreateSchema), createInvoice);
router.route('/invoices/:id')
  .get(getInvoice)
  .put(validateBody(invoiceUpdateSchema), updateInvoice)
  .delete(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), deleteInvoice);
router.put('/invoices/:id/approve', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), approveInvoice);

// Payments
router.route('/payments').get(getPayments).post(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(paymentCreateSchema), createPayment);
router.route('/payments/:id')
  .get(getPayment)
  .put(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(paymentUpdateSchema), updatePayment)
  .delete(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), deletePayment);

// Expenses & TA/DA Claims
router.route('/expenses').get(getExpenses).post(validateBody(expenseCreateSchema), createExpense);
router.route('/expenses/:id')
  .get(getExpense)
  .put(validateBody(expenseUpdateSchema), updateExpense)
  .delete(deleteExpense);
router.put('/expenses/:id/approve', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin'), validateBody(actionRemarksSchema), approveExpense);
router.put('/expenses/:id/reimburse', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin'), validateBody(reimburseExpenseSchema), reimburseExpense);

// Office Expense Claims (Receipts + Direct Finance Approval; strict role checks in controller)
router.get('/office-expenses/summary', getOfficeExpensesSummary);
router.route('/office-expenses')
  .get(getOfficeExpenses)
  .post(validateBody(officeExpenseCreateSchema), createOfficeExpense);
router.put('/office-expenses/:id', validateBody(officeExpenseUpdateSchema), updateOfficeExpense);
router.put('/office-expenses/:id/decide', validateBody(officeExpenseDecideSchema), decideOfficeExpense);
router.put('/office-expenses/:id/pay', validateBody(officeExpensePaySchema), payOfficeExpense);

// Targets
router.route('/targets').get(getTargets).post(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(targetCreateSchema), createTarget);
router.route('/targets/:id')
  .get(getTarget)
  .put(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(targetUpdateSchema), updateTarget)
  .delete(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), deleteTarget);

// Fee Structures
router.route('/fees').get(getFeeStructures).post(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(feeStructureCreateSchema), createFeeStructure);
router.route('/fees/:id')
  .get(getFeeStructure)
  .put(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(feeStructureUpdateSchema), updateFeeStructure)
  .delete(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), deleteFeeStructure);

// University Auth Fees
router.route('/auth-fees').get(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getAuthFees).post(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(authFeeCreateSchema), createAuthFee);
router.put('/auth-fees/:id', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(authFeeUpdateSchema), updateAuthFee);

// Study Center Payment Verification & Creation
router.get('/centers/pending-payment', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getPendingPaymentCenters);
router.post('/centers', authorize('finance_admin', 'finance', 'org_admin', 'superadmin'), validateBody(studyCenterCreateSchema), createStudyCenter);
router.put('/centers/:id/finance-verify', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(actionRemarksSchema), financeVerifyCenter);

// Program Fee Structures
router.route('/program-fees').get(getProgramFees).post(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(programFeeCreateSchema), createProgramFee);
router.route('/program-fees/:id')
  .get(getProgramFee)
  .put(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(programFeeUpdateSchema), updateProgramFee)
  .delete(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), deleteProgramFee);

// Wallet Top-Ups
router.get('/wallet-topups', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getWalletTopUps);
router.put('/wallet-topups/:id/approve', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), approveWalletTopUp);
router.put('/wallet-topups/:id/reject', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(remarksOnlySchema), rejectWalletTopUp);
router.get('/wallet-ledger', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getWalletLedger);

// Student Payments (Finance)
router.get('/student-payments', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getStudentPaymentLogs);
router.post('/student-payments/:id/receipt', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(recordReceiptSchema), recordReceipt);
router.post('/student-payments/:id/extra-fee', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(addExtraFeeSchema), addExtraFee);

// Finance Enrollment Review
router.get('/enrollments/all', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getAllEnrollments);
router.get('/enrollments', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getFinanceEnrollments);
router.put('/enrollments/:id/approve', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), approveFinanceEnrollment);
router.put('/enrollments/:id/reject', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(remarksOnlySchema), rejectFinanceEnrollment);
router.post('/enrollments/:id/refund', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin'), upload.single('receipt'), validateBody(processRefundSchema), processRefund);

// Reports
router.get('/overview-stats', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'), getFinanceOverviewStats);
router.get('/reports/income-expenditure', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getIncomeExpenditureReport);

// Sales users (for target assignment)
router.get('/sales-users', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'), getFinanceSalesUsers);

// University Fee Payments
router.get('/university-fees', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getUniversityFeePayments);
router.post('/university-fees/batch-pay', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), upload.single('screenshot'), validateBody(batchPayUniversityFeesSchema), batchPayUniversityFees);
router.get('/university-fees/batches', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getUniversityFeeBatches);
router.get('/university-fees/transaction/:identifier', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getUniversityFeeTransactionDetails);
router.post('/university-fees/:id/pay', authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), upload.single('screenshot'), validateBody(payUniversityFeeSchema), payUniversityFee);

// Salary Config Approval — Restricted exclusively to Shaju Sir & Pramod Sir
router.get('/salary-configs', requirePayrollFinanceApprover, getFinanceSalaryConfigs);
router.put('/salary-configs/:id/approve', requirePayrollFinanceApprover, validateBody(actionRemarksSchema), approveSalaryConfig);

// Payroll Batches — Viewable by HR & Finance Payroll Approvers; Approval/Disbursement strictly Shaju Sir & Pramod Sir
router.get('/payroll-batches', requirePayrollAccess, getPayrollBatches);
router.get('/payroll-batches/:id', requirePayrollAccess, getPayrollBatch);
router.post('/payroll-batches/:id/approve', requirePayrollFinanceApprover, validateBody(payrollBatchApproveSchema), financeApprovePayrollBatch);
router.post('/payroll-batches/:id/reject', requirePayrollFinanceApprover, validateBody(payrollBatchRejectSchema), financeRejectPayrollBatch);
router.put('/payroll-batches/:id/payment-in-progress', requirePayrollFinanceApprover, markBatchPaymentInProgress);
router.put('/payroll-batches/:id/complete-payment', requirePayrollFinanceApprover, validateBody(payrollBatchCompletePaymentSchema), completeBatchPayment);

// Total Data Report
router.get('/total-report', getTotalReport);

// Re-Reg Pending Report
router.get('/rereg-pending-report', authorize('finance_admin', 'finance_sub_admin', 'finance', 'center_admin', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getReregPendingReport);
router.get('/rereg-completed-report', authorize('finance_admin', 'finance_sub_admin', 'finance', 'center_admin', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getReregCompletedReport);

// University Wallet Ledger
router.get('/university-wallet/:universityId', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ops_admin', 'ops_sub_admin'), getUniversityWalletLedger);
router.post('/university-wallet/:universityId', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin'), validateBody(universityWalletTransactionSchema), addUniversityWalletTransaction);

// ─── Commission Report Against University ─────────────────────────────────────
router.get('/reports/commission-against-university', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getCommissionAgainstUniversityReport);

// ─── University Fee Payment Report ────────────────────────────────────────────
router.get('/reports/university-fee-payments', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getUniversityFeePaymentReport);

// ─── Re-Registration Fee Payment Report ────────────────────────────────────────
router.get('/reports/rereg-payments', authorize('finance_admin', 'finance_sub_admin', 'finance', 'center_admin', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getReregPaymentReport);

// ─── Student Ledger ───────────────────────────────────────────────────────────
router.get('/student-ledger', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'center_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getStudentLedgerList);
router.get('/student-ledger/:id', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'center_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getStudentLedgerDetails);

// ─── Center Ledger (Study Center Ledger) ──────────────────────────────────────
router.get('/center-ledger', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getCenterLedgerList);
router.get('/center-ledger/:centerId', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'center_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getCenterLedgerDetails);

// ─── Sales Users Financial Performance Report ─────────────────────────────────
router.get('/reports/sales-users', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getFinanceSalesUsersReport);
router.get('/sales-users-report', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin'), getFinanceSalesUsersReport);

// ─── Refund Report ────────────────────────────────────────────────────────────
router.get('/reports/refunds', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin', 'center_admin', 'project_manager'), getRefundReport);
router.get('/refunds-report', authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo', 'ops_admin', 'ops_sub_admin', 'center_admin', 'project_manager'), getRefundReport);

// ─── Bank Reconciliation ──────────────────────────────────────────────────────
router.post(
  '/bank-reconciliation/import',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  upload.single('file'),
  validateBody(importBodySchema),
  importStatement
);
router.get(
  '/bank-reconciliation/statements',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  listStatements
);
router.delete(
  '/bank-reconciliation/statements/:id',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  deleteStatement
);
router.post(
  '/bank-reconciliation/manual-line',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  validateBody(manualLineBodySchema),
  createManualBankLine
);
router.get(
  '/bank-reconciliation/accounts',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  listBankAccounts
);
router.get(
  '/bank-reconciliation/transactions',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  listTransactions
);
router.get(
  '/bank-reconciliation/transactions/:id/candidates',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getBankMatchCandidates
);
router.post(
  '/bank-reconciliation/transactions/:id/match',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  validateBody(matchBodySchema),
  matchTransaction
);
router.post(
  '/bank-reconciliation/transactions/:id/unmatch',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  validateBody(remarksBodySchema),
  unmatchTransaction
);
router.post(
  '/bank-reconciliation/transactions/:id/ignore',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  validateBody(remarksBodySchema),
  ignoreTransaction
);
router.get(
  '/bank-reconciliation/report/summary',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getBankReconciliationSummary
);
router.get(
  '/bank-reconciliation/report/export',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  exportBankReconciliationReport
);
router.get(
  '/bank-reconciliation/lines/matchable',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getMatchableLines
);
router.get(
  '/bank-reconciliation/lines/:id',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getLineDetails
);
router.get(
  '/bank-reconciliation/lines/:id/payment-candidates',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getLinePaymentCandidates
);
router.post(
  '/bank-reconciliation/lines/:id/allocations',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  validateBody(allocationCreateSchema),
  addLineAllocation
);
router.post(
  '/bank-reconciliation/lines/:id/allocations/:allocationId/unlink',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  unlinkLineAllocation
);
router.post(
  '/bank-reconciliation/lines/:id/close-with-difference',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  validateBody(closeWithDifferenceSchema),
  closeLineWithDifference
);
router.post(
  '/bank-reconciliation/lines/:id/reopen',
  authorize('finance_admin', 'finance', 'superadmin', 'org_admin'),
  reopenBankLine
);
router.get(
  '/bank-reconciliation/payments/:erpType/:erpId/line',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getPaymentLinkedLine
);

// ─── University Accounts Assignment ───────────────────────────────────────────
router.get(
  '/university-accounts-assignments',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getUniversityAccountsAssignments
);
router.get(
  '/university-accounts-assignments/staff',
  authorize('finance_admin', 'finance_sub_admin', 'finance', 'superadmin', 'org_admin', 'ceo'),
  getEligibleUniversityAccountStaff
);
router.put(
  '/university-accounts-assignments/:universityId',
  requireFinanceAdminEditor,
  validateBody(universityAccountAssignmentSchema),
  updateUniversityAccountAssignment
);

export default router;
