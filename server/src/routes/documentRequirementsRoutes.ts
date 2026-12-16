import express, { Response, NextFunction } from 'express';
import { protect, AuthRequest } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';
import {
  listDocumentCategories,
  createDocumentCategory,
  updateDocumentCategory,
  deleteDocumentCategory,
  copyCategoryRequirements,
  listDocumentRequirements,
  getProgramDocumentRequirements,
  createDocumentRequirement,
  updateDocumentRequirement,
  reorderDocumentRequirements,
  deleteDocumentRequirement,
  getEnrollmentDocuments,
  submitEnrollmentDocument,
  updateEnrollmentDocumentStatus,
  getDocumentsPendingReport,
  listAcademicQuestions,
  createAcademicQuestion,
  updateAcademicQuestion,
  reorderAcademicQuestions,
  copyAcademicQuestionsFromCategory,
} from '../controllers/documentRequirementsController.js';
import { advanceEnrollmentDocumentReview } from '../controllers/enrollmentReviewController.js';

const MANAGE_ROLES = new Set(['org_admin', 'superadmin']);
const UPLOAD_ROLES = new Set([
  'center_admin',
  'center_staff',
  'sales_admin',
  'sales_sub_admin',
  'bde',
  'bda',
  'team_leader',
  'sales',
  'counselor',
]);
const VERIFY_ROLES = new Set(['finance_admin', 'finance_sub_admin', 'finance', 'org_admin', 'superadmin']);

function requireManageRole(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user || !MANAGE_ROLES.has(req.user.role)) {
    res.status(403).json({ success: false, message: 'Only Org Admin or Superadmin can manage document requirements' });
    return;
  }
  next();
}

function requireUploadRole(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' });
    return;
  }
  const isCenterStaff = Boolean(req.user.studyCenterId);
  if (!UPLOAD_ROLES.has(req.user.role) && !isCenterStaff) {
    res.status(403).json({ success: false, message: 'Only study center staff or sales can upload student documents' });
    return;
  }
  next();
}

function requireVerifyRole(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user || !VERIFY_ROLES.has(req.user.role)) {
    res.status(403).json({ success: false, message: 'Only Finance or Org Admin can verify, reject, or exempt documents' });
    return;
  }
  next();
}

// /api/v1/document-categories
export const documentCategoriesRouter = express.Router();
documentCategoriesRouter.use(protect);
documentCategoriesRouter.get('/', listDocumentCategories);
documentCategoriesRouter.post('/', requireManageRole, createDocumentCategory);
documentCategoriesRouter.patch('/:id', requireManageRole, updateDocumentCategory);
documentCategoriesRouter.delete('/:id', requireManageRole, deleteDocumentCategory);
documentCategoriesRouter.post('/:id/copy-requirements', requireManageRole, copyCategoryRequirements);

// /api/v1/document-requirements
export const documentRequirementsRouter = express.Router();
documentRequirementsRouter.use(protect);
documentRequirementsRouter.get('/', listDocumentRequirements);
documentRequirementsRouter.get('/academic-questions', listAcademicQuestions);
documentRequirementsRouter.post('/academic-questions', requireManageRole, createAcademicQuestion);
documentRequirementsRouter.patch('/academic-questions/reorder', requireManageRole, reorderAcademicQuestions);
documentRequirementsRouter.post('/academic-questions/copy-from', requireManageRole, copyAcademicQuestionsFromCategory);
documentRequirementsRouter.patch('/academic-questions/:id', requireManageRole, updateAcademicQuestion);
documentRequirementsRouter.get('/program/:programId', getProgramDocumentRequirements);
documentRequirementsRouter.post('/', requireManageRole, createDocumentRequirement);
documentRequirementsRouter.patch('/reorder', requireManageRole, reorderDocumentRequirements);
documentRequirementsRouter.patch('/:id', requireManageRole, updateDocumentRequirement);
documentRequirementsRouter.delete('/:id', requireManageRole, deleteDocumentRequirement);

// /api/v1/enrollments
export const enrollmentDocumentsRouter = express.Router();
enrollmentDocumentsRouter.use(protect);
enrollmentDocumentsRouter.get('/:id/documents', getEnrollmentDocuments);
enrollmentDocumentsRouter.post(
  '/:id/documents/:requirementId',
  requireUploadRole,
  upload.single('file'),
  submitEnrollmentDocument
);
enrollmentDocumentsRouter.patch(
  '/:id/documents/:requirementId/status',
  requireVerifyRole,
  updateEnrollmentDocumentStatus
);
enrollmentDocumentsRouter.post(
  '/:id/advance-document-review',
  requireManageRole,
  advanceEnrollmentDocumentReview
);

// /api/v1/reports
export const documentReportsRouter = express.Router();
documentReportsRouter.use(protect);
documentReportsRouter.get('/documents-pending', getDocumentsPendingReport);
