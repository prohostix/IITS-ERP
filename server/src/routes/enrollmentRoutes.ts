// @ts-nocheck
import express from 'express';
import {
  getWallet,
  submitTopUp,
  getTopUpHistory,
  getWalletTransactions,
  getEnrollablePrograms,
  createEnrollment,
  updateEnrollment,
  getMyEnrollments,
  getMyCenterStatus,
  submitMyCenterPayment,
  getAllEnrollments,
  getActiveSessions,
  checkEmailUniqueness,
  processPaymentStage,
  saveDraft,
  getDrafts,
  deleteDraft,
} from '../controllers/enrollmentController.js';
import {
  getPendingReviews,
  getDeptReviewEnrollments,
  getUnassignedPendingReviewCount,
  approveDeptEnrollment,
  rejectDeptEnrollment,
  updateDocumentStatus,
} from '../controllers/enrollmentReviewController.js';
import { protect, authorize } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';
import { validateBody } from '../middleware/validate.js';
import {
  walletTopUpSchema,
  checkEmailUniquenessSchema,
  enrollmentCreateSchema,
  enrollmentUpdateSchema,
  enrollmentPayStageSchema,
  enrollmentDraftSchema,
  centerPaymentSubmitSchema,
  remarksOnlySchema,
  enrollmentDocumentStatusSchema,
} from '../validation/coreSchemas.js';

const router = express.Router();

router.use(protect);

// Study Center wallet routes
router.get('/wallet', authorize('center_admin'), getWallet);
router.post('/wallet/topup', authorize('center_admin'), upload.single('proofDocument'), validateBody(walletTopUpSchema), submitTopUp);
router.get('/wallet/topups', authorize('center_admin'), getTopUpHistory);
router.get('/wallet/transactions', authorize('center_admin'), getWalletTransactions);

// Study Center enrollment routes
router.get('/programs', authorize('center_admin'), getEnrollablePrograms);
router.get('/sessions', authorize('center_admin'), getActiveSessions);
router.post('/check-email', authorize('center_admin'), validateBody(checkEmailUniquenessSchema), checkEmailUniqueness);
router.post('/enroll', authorize('center_admin'), validateBody(enrollmentCreateSchema), createEnrollment);
router.put('/enroll/:id', authorize('center_admin'), validateBody(enrollmentUpdateSchema), updateEnrollment);
router.post('/enroll/:id/pay', authorize('center_admin'), validateBody(enrollmentPayStageSchema), processPaymentStage);
router.get('/enrollments', authorize('center_admin'), getMyEnrollments);

// Draft routes
router.post('/drafts', authorize('center_admin'), validateBody(enrollmentDraftSchema), saveDraft);
router.get(
  '/drafts',
  authorize(
    'center_admin',
    'org_admin',
    'superadmin',
    'ceo',
    'general_manager',
    'project_manager',
    'ops_admin',
    'ops_sub_admin',
    'branch_manager',
    'sales_admin',
    'sales_sub_admin',
    'bde',
    'team_leader',
    'sales'
  ),
  getDrafts
);
router.delete('/drafts/:id', authorize('center_admin'), deleteDraft);

// Center onboarding status & payment (authenticated)
router.get('/my-center-status', authorize('center_admin'), getMyCenterStatus);
router.post('/submit-payment', authorize('center_admin'), upload.single('proofFile'), validateBody(centerPaymentSubmitSchema), submitMyCenterPayment);

// Dedicated file upload for enrollment documents
router.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No file uploaded' });
  }
  const uploadPath = process.env.UPLOAD_PATH || './uploads';
  const fileUrl = `/uploads/${req.file.filename}`;
  res.json({ success: true, url: fileUrl, filename: req.file.originalname });
});

// Global enrollment list (for admins/staff)
router.get('/all', authorize('superadmin', 'org_admin', 'ceo', 'general_manager', 'ops_admin', 'ops_sub_admin', 'finance_admin', 'finance', 'finance_sub_admin', 'sales_admin', 'sales_sub_admin', 'center_admin', 'branch_manager', 'bde', 'employee', 'staff'), getAllEnrollments);

import { requireEnrollmentInBranch } from '../utils/branchScope.js';

// Dept/Sub-dept/Branch manager review routes
router.get('/review/unassigned-count', authorize('ops_admin'), getUnassignedPendingReviewCount);
router.get('/review', authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee', 'superadmin', 'org_admin'), getPendingReviews);
router.put('/review/:id/approve', authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee', 'superadmin', 'org_admin'), requireEnrollmentInBranch('id'), approveDeptEnrollment);
router.put('/review/:id/reject', authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee', 'superadmin', 'org_admin'), requireEnrollmentInBranch('id'), validateBody(remarksOnlySchema), rejectDeptEnrollment);
router.put('/review/:id/document', authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee', 'superadmin', 'org_admin'), requireEnrollmentInBranch('id'), validateBody(enrollmentDocumentStatusSchema), updateDocumentStatus);

export default router;
