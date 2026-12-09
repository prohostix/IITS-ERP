// @ts-nocheck
import express from 'express';
import {
  getUniversities,
  getUniversity,
  createUniversity,
  updateUniversity,
  deleteUniversity,
  activateUniversity,
  getPrograms,
  getProgram,
  createProgram,
  updateProgram,
  deleteProgram,
  activateProgram,
  getStudyCenters,
  getStudyCenterOptions,
  getStudyCenterCounts,
  getStudyCenter,
  createStudyCenter,
  updateStudyCenter,
  deleteStudyCenter,
  approveStudyCenter,
  suspendStudyCenter,
  getAdmissionSessions,
  getAdmissionSession,
  createAdmissionSession,
  updateAdmissionSession,
  deleteAdmissionSession,
  approveAdmissionSession,
  duplicateSession,
  toggleAdmissionSessionStatus,
  getInternalMarks,
  createInternalMark,
  updateInternalMark,
  deleteInternalMark,
  getAnnouncements,
  getAnnouncement,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  getPendingVerificationCenters,
  verifyCenter,
  getProgramAllocations,
  allocateProgram,
  removeAllocation,
  getUniversityAllocations,
  allocateUniversity,
  removeUniversityAllocation,
  bulkImportStudyCenters,
  updateBranchSettings,
} from '../controllers/operationsController.js';
import { updateEnrollmentUniNumber } from '../controllers/universityStudentsController.js';
import {
  getProgramDetail,
  getProgramMaterials,
  uploadProgramMaterial,
  updateProgramMaterial,
  deleteProgramMaterial,
} from '../controllers/programMaterialController.js';
import { protect, authorize } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';
import { getExamSubmissions, gradeSubjectiveExam } from '../controllers/examController.js';
import { requireCenterInBranch } from '../utils/branchScope.js';

import { validateBody } from '../middleware/validate.js';
import { actionRemarksSchema, studyCenterCreateSchema, studyCenterUpdateSchema, remarksOnlySchema, internalMarkCreateSchema, internalMarkUpdateSchema } from '../validation/coreSchemas.js';
import { universitySchema, universityUpdateSchema, programSchema, programUpdateSchema, bulkImportCentersSchema, branchSettingsSchema, admissionSessionSchema, admissionSessionUpdateSchema, announcementSchema, announcementUpdateSchema, allocateProgramSchema, allocateUniversitySchema, programMaterialSchema, programMaterialUpdateSchema, uniEnrollmentNumberSchema, gradeExamSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);

// Universities — write access restricted to org_admin / superadmin & operations admin
router.route('/universities').get(getUniversities).post(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), validateBody(universitySchema), createUniversity);
router.route('/universities/:id')
  .get(getUniversity)
  .put(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), validateBody(universityUpdateSchema), updateUniversity)
  .delete(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), deleteUniversity);
router.put('/universities/:id/activate', authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), activateUniversity);

// Programs — write access restricted to org_admin / superadmin & operations admin
router.route('/programs').get(getPrograms).post(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), validateBody(programSchema), createProgram);
router.route('/programs/:id')
  .get(getProgram)
  .put(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), validateBody(programUpdateSchema), updateProgram)
  .delete(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), deleteProgram);
router.put('/programs/:id/activate', authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), activateProgram);

// Onboarding — document verification (must be before /centers/:id to avoid route conflict)
router.get('/centers/pending-verification', authorize('org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), getPendingVerificationCenters);
router.put('/centers/:id/verify', authorize('org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), validateBody(actionRemarksSchema), verifyCenter);

// Study Centers Bulk Import
router.post('/centers/bulk-import', authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin', 'sales_admin', 'sales_sub_admin', 'branch_manager'), validateBody(bulkImportCentersSchema), bulkImportStudyCenters);

// Study Center lightweight options for dropdowns (must be before /centers/:id)
router.get('/centers/options', getStudyCenterOptions);

// Study Center status counts (must be before /centers/:id)
router.get('/centers/counts', getStudyCenterCounts);

// Branch-level settings (must be before /centers/:id)
router.put('/centers/branch-settings', authorize('org_admin', 'superadmin'), validateBody(branchSettingsSchema), updateBranchSettings);

// Study Centers
router.route('/centers')
  .get(getStudyCenters)
  .post(authorize('org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'sales_admin', 'sales_sub_admin', 'bde', 'bda', 'team_leader', 'sales', 'counselor', 'branch_manager', 'employee'), validateBody(studyCenterCreateSchema), createStudyCenter);
router.route('/centers/:id')
  .get(getStudyCenter)
  .put(authorize('org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), validateBody(studyCenterUpdateSchema), updateStudyCenter)
  .delete(authorize('org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin'), deleteStudyCenter);
router.put('/centers/:id/approve', authorize('org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'finance_admin', 'finance_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), validateBody(remarksOnlySchema), approveStudyCenter);
router.put('/centers/:id/suspend', authorize('org_admin', 'superadmin', 'ceo', 'general_manager', 'project_manager', 'ops_admin', 'ops_sub_admin', 'branch_manager'), requireCenterInBranch('id'), suspendStudyCenter);

// Admission Sessions
router.route('/sessions').get(getAdmissionSessions).post(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), validateBody(admissionSessionSchema), createAdmissionSession);
router.route('/sessions/:id')
  .get(getAdmissionSession)
  .put(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), validateBody(admissionSessionUpdateSchema), updateAdmissionSession)
  .delete(authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), deleteAdmissionSession);
router.put('/sessions/:id/approve', authorize('finance_admin', 'finance'), approveAdmissionSession);
router.post('/sessions/:id/duplicate', authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), duplicateSession);
router.patch('/sessions/:id/toggle-status', authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), toggleAdmissionSessionStatus);
router.put('/sessions/:id/toggle-status', authorize('org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'), toggleAdmissionSessionStatus);

// Internal Marks — study centers enter marks, ops has read-only
router.route('/marks').get(getInternalMarks).post(authorize('center_admin', 'ops_admin', 'org_admin', 'superadmin'), validateBody(internalMarkCreateSchema), createInternalMark);
router.route('/marks/:id').put(authorize('center_admin', 'ops_admin', 'org_admin', 'superadmin'), validateBody(internalMarkUpdateSchema), updateInternalMark).delete(authorize('center_admin', 'ops_admin', 'org_admin', 'superadmin'), deleteInternalMark);

// Announcements
router.route('/announcements').get(getAnnouncements).post(authorize('ops_admin', 'hr_admin'), validateBody(announcementSchema), createAnnouncement);
router.route('/announcements/:id')
  .get(getAnnouncement)
  .put(authorize('ops_admin', 'hr_admin'), validateBody(announcementUpdateSchema), updateAnnouncement)
  .delete(authorize('ops_admin', 'hr_admin'), deleteAnnouncement);

// Onboarding — program allocation
router.route('/centers/:id/allocations')
  .get(authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), getProgramAllocations)
  .post(authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), validateBody(allocateProgramSchema), allocateProgram);
router.delete('/centers/:id/allocations/:allocId', authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), removeAllocation);

// Onboarding — university allocation
router.route('/centers/:id/uni-allocations')
  .get(authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), getUniversityAllocations)
  .post(authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), validateBody(allocateUniversitySchema), allocateUniversity);
router.delete('/centers/:id/uni-allocations/:allocId', authorize('ops_admin', 'ops_sub_admin', 'branch_manager', 'employee'), requireCenterInBranch('id'), removeUniversityAllocation);

// Program detail & materials
router.get('/programs/:programId/detail', getProgramDetail);
router.get('/programs/:programId/materials', getProgramMaterials);
router.post('/programs/:programId/materials', authorize('ops_admin', 'ops_sub_admin', 'employee', 'org_admin', 'superadmin'), upload.single('file'), validateBody(programMaterialSchema), uploadProgramMaterial);
router.put('/programs/:programId/materials/:materialId', authorize('ops_admin', 'ops_sub_admin', 'employee', 'org_admin', 'superadmin'), upload.single('file'), validateBody(programMaterialUpdateSchema), updateProgramMaterial);
router.delete('/programs/:programId/materials/:materialId', authorize('ops_admin', 'ops_sub_admin', 'employee', 'org_admin', 'superadmin'), deleteProgramMaterial);

// Enrollment Uni Enrollment Number Updates
router.put('/enrollments/:id', authorize('ops_admin', 'ops_sub_admin', 'employee', 'org_admin', 'superadmin'), validateBody(uniEnrollmentNumberSchema), updateEnrollmentUniNumber);

// Exam grading
router.get('/exams/:examId/submissions', authorize('ops_admin', 'ops_sub_admin', 'employee', 'org_admin', 'superadmin'), getExamSubmissions);
router.post('/exams/submissions/:submissionId/grade', authorize('ops_admin', 'ops_sub_admin', 'employee', 'org_admin', 'superadmin'), validateBody(gradeExamSchema), gradeSubjectiveExam);

export default router;
