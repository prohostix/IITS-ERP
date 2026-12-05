// @ts-nocheck
import express from 'express';
import {
  getPerformanceMetrics,
  getRiskMetrics,
  getEscalations,
  handleEscalation,
  getAnalytics,
  getDepartmentManagers,
  assignTask,
  getKPIKRAReport,
  getCenterOnboardingOverview,
  getStudentEnrollmentOverview,
} from '../controllers/ceoController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { escalationUpdateSchema, ceoAssignTaskSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);
router.use(authorize('ceo', 'superadmin', 'org_admin'));

// Metrics routes
router.get('/metrics/performance', getPerformanceMetrics);
router.get('/metrics/risk', getRiskMetrics);
router.get('/analytics', getAnalytics);

// Center onboarding & enrollment overview
router.get('/center-onboarding', getCenterOnboardingOverview);
router.get('/enrollment-overview', getStudentEnrollmentOverview);

// Escalation routes
router.get('/escalations', getEscalations);
router.patch('/escalations/:id', validateBody(escalationUpdateSchema), handleEscalation);

// Task assignment routes
router.get('/managers', getDepartmentManagers);
router.post('/tasks', validateBody(ceoAssignTaskSchema), assignTask);

// KPI / KRA org-wide report
router.get('/kpi-kra-report', getKPIKRAReport);

export default router;
