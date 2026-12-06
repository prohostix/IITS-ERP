// @ts-nocheck
import express from 'express';
import {
  getPayrolls,
  getPayroll,
  createPayroll,
  updatePayroll,
  processSalaryArrears,
  processPayroll,
  markPayrollPaid,
  deletePayroll,
  generateMonthlyPayroll,
  generateSmartPayroll,
  confirmPayroll,
  transferToFinance,
  getPayrollBatches,
  getPayrollBatch,
  financeApprovePayrollBatch,
  financeRejectPayrollBatch,
  markBatchPaymentInProgress,
  completeBatchPayment,
} from '../controllers/payrollController.js';
import { protect, requirePayrollAccess, requirePayrollFinanceApprover } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  payrollBatchApproveSchema,
  payrollBatchRejectSchema,
  payrollBatchCompletePaymentSchema,
  payrollMonthSchema,
  payrollArrearsSchema,
  payrollTransferSchema,
  payrollCreateSchema,
  payrollUpdateSchema,
  payrollMarkPaidSchema,
} from '../validation/coreSchemas.js';

const router = express.Router();

router.use(protect);

// Payroll batches: HR + configured Finance Payroll Approvers can view; Finance approval & payment strictly configured approvers
router.get('/batches', requirePayrollAccess, getPayrollBatches);
router.get('/batches/:id', requirePayrollAccess, getPayrollBatch);
router.post('/batches/:id/approve', requirePayrollFinanceApprover, validateBody(payrollBatchApproveSchema), financeApprovePayrollBatch);
router.post('/batches/:id/reject', requirePayrollFinanceApprover, validateBody(payrollBatchRejectSchema), financeRejectPayrollBatch);
router.put('/batches/:id/payment-in-progress', requirePayrollFinanceApprover, markBatchPaymentInProgress);
router.put('/batches/:id/complete-payment', requirePayrollFinanceApprover, validateBody(payrollBatchCompletePaymentSchema), completeBatchPayment);

// Payroll actions (HR + configured Finance Payroll Approvers)
router.post('/generate', requirePayrollAccess, validateBody(payrollMonthSchema), generateMonthlyPayroll);
router.post('/generate-smart', requirePayrollAccess, validateBody(payrollMonthSchema), generateSmartPayroll);
router.post('/arrears', requirePayrollAccess, validateBody(payrollArrearsSchema), processSalaryArrears);
router.post('/transfer-to-finance', requirePayrollAccess, validateBody(payrollTransferSchema), transferToFinance);

// Payroll CRUD (GET allows personal payslip when ?employeeId=<self>, enforced inside controller)
router.route('/').get(getPayrolls).post(requirePayrollAccess, validateBody(payrollCreateSchema), createPayroll);
router.route('/:id').get(getPayroll).put(requirePayrollAccess, validateBody(payrollUpdateSchema), updatePayroll).delete(requirePayrollAccess, deletePayroll);

// Payroll instance actions
router.put('/:id/process', requirePayrollAccess, processPayroll);
router.put('/:id/confirm', requirePayrollAccess, confirmPayroll);
router.put('/:id/pay', requirePayrollFinanceApprover, validateBody(payrollMarkPaidSchema), markPayrollPaid);

export default router;
