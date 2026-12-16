// @ts-nocheck
import express from 'express';
import {
  getStudents,
  getStudent,
  createStudent,
  updateStudent,
  approveStudent,
  deleteStudent,
  getInternalMarks,
  getInternalMark,
  createInternalMark,
  updateInternalMark,
  deleteInternalMark,
  getStudentInstallments,
  payStudentInstallment,
  submitStatusChangeRequest,
  getStatusChangeRequests,
  verifyStatusChangeRequest,
  confirmStatusChangeRequest,
  rejectStudentByUniversity,
  requestUniversityChange,
  approveUniversityChange,
  rejectUniversityChange,
  updateStudentAcademicAnswers,
  getAcademicAnswersMissing,
} from '../controllers/studentController.js';
import { getExamDetails, startExam, submitExam, getMyExamSubmissions } from '../controllers/examController.js';
import { protect, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  internalMarkCreateSchema,
  internalMarkUpdateSchema,
  submitExamSchema,
  payStudentInstallmentSchema,
  statusChangeRequestSchema,
  actionRemarksSchema,
  rejectStudentSchema,
  requestUniversityChangeSchema,
  universityChangeDecisionSchema,
  studentCreateSchema,
  studentUpdateSchema,
} from '../validation/coreSchemas.js';

const router = express.Router();

router.use(protect);

// Internal marks routes (must come before /:id routes)
router.route('/marks').get(getInternalMarks).post(authorize('ops_admin', 'employee'), validateBody(internalMarkCreateSchema), createInternalMark);
router.route('/marks/:id').get(getInternalMark).put(authorize('ops_admin', 'employee'), validateBody(internalMarkUpdateSchema), updateInternalMark).delete(authorize('ops_admin'), deleteInternalMark);

// Exam routes
router.get('/exams/submissions', getMyExamSubmissions);
router.get('/exams/:materialId/details', getExamDetails);
router.post('/exams/:materialId/start', startExam);
router.post('/exams/:materialId/submit', validateBody(submitExamSchema), submitExam);


// Installments routes
router.get('/:id/installments', getStudentInstallments);
router.post('/:id/pay-installment', authorize('center_admin'), validateBody(payStudentInstallmentSchema), payStudentInstallment);

// Status change request routes
router.get('/status-requests', authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin', 'finance_admin', 'finance', 'center_admin', 'branch_manager', 'employee'), getStatusChangeRequests);
router.post('/:id/status-request', authorize('center_admin'), validateBody(statusChangeRequestSchema), submitStatusChangeRequest);
router.put('/status-requests/:requestId/verify', authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), validateBody(actionRemarksSchema), verifyStatusChangeRequest);
router.put('/status-requests/:requestId/confirm', authorize('finance_admin', 'finance', 'employee'), validateBody(actionRemarksSchema), confirmStatusChangeRequest);

// University rejection and transfer approval routes
router.put('/:id/reject-by-university', authorize('ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager', 'org_admin', 'superadmin'), validateBody(rejectStudentSchema), rejectStudentByUniversity);
router.post('/:id/request-university-change', authorize('ops_admin', 'ops_sub_admin', 'general_manager', 'project_manager', 'org_admin', 'superadmin'), validateBody(requestUniversityChangeSchema), requestUniversityChange);
router.post('/:id/approve-university-change', authorize('center_admin', 'org_admin', 'superadmin'), validateBody(universityChangeDecisionSchema), approveUniversityChange);
router.post('/:id/reject-university-change', authorize('center_admin', 'org_admin', 'superadmin'), validateBody(universityChangeDecisionSchema), rejectUniversityChange);

// Academic answers missing report (must come before /:id routes)
router.get('/academic-answers-missing', getAcademicAnswersMissing);
router.patch('/:id/academic-answers', updateStudentAcademicAnswers);

// Student routes
router.route('/').get(getStudents).post(authorize('org_admin', 'superadmin', 'center_admin', 'ops_admin', 'ops_sub_admin', 'branch_manager'), validateBody(studentCreateSchema), createStudent);
router.route('/:id').get(getStudent).put(authorize('org_admin', 'superadmin', 'center_admin', 'ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), validateBody(studentUpdateSchema), updateStudent).delete(authorize('org_admin', 'superadmin', 'ops_admin'), deleteStudent);
router.put('/:id/approve', authorize('finance_admin', 'finance', 'ops_admin'), approveStudent);

export default router;
