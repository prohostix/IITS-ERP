// @ts-nocheck
import express from 'express';
import {
  getLeads,
  getLead,
  createLead,
  updateLead,
  convertLead,
  deleteLead,
  getTargets,
  getTarget,
  createTarget,
  updateTarget,
  deleteTarget,
  generateInvite,
  listMyInvites,
  regenerateInvite,
  getTeamPerformance,
  getMyCenters,
  getMyCenterAdmissions,
  getMyCenterDetail,
  getProgramsByUniversity,
  getTeamMembers,
  getSalesUsers,
  reassignCenter,
  getSalesStaffAdmissionReport,
} from '../controllers/salesController.js';
import {
  getAdmissionHierarchyReport,
  getTargetVsAchievementReport,
  getSessionReport,
} from '../controllers/salesReportController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { targetCreateSchema, targetUpdateSchema } from '../validation/coreSchemas.js';
import { leadCreateSchema, leadUpdateSchema, inviteGenerateSchema, inviteRegenerateSchema, reassignCenterSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);

// Lead routes
router.route('/leads').get(getLeads).post(validateBody(leadCreateSchema), createLead);
router.route('/leads/:id').get(getLead).put(validateBody(leadUpdateSchema), updateLead).delete(deleteLead);
router.put('/leads/:id/convert', convertLead);

// Target routes
router.route('/targets').get(getTargets).post(authorize('sales_admin', 'ceo', 'superadmin', 'org_admin', 'branch_manager'), validateBody(targetCreateSchema), createTarget);
router.route('/targets/:id').get(getTarget).put(authorize('sales_admin', 'ceo', 'superadmin', 'org_admin', 'branch_manager'), validateBody(targetUpdateSchema), updateTarget).delete(authorize('sales_admin', 'ceo', 'superadmin', 'org_admin', 'branch_manager'), deleteTarget);

// Sales users (for target assignment & scoping)
router.get('/sales-users', getSalesUsers);

// Invite routes — available to all sales department employees
router.route('/invites').get(listMyInvites).post(validateBody(inviteGenerateSchema), generateInvite);
router.patch('/invites/:id/regenerate', validateBody(inviteRegenerateSchema), regenerateInvite);

// Programs by university (for invite creation)
router.get('/programs-by-university', getProgramsByUniversity);

// Team performance
router.get('/team-performance', getTeamPerformance);

// Team members list for reassignment selection
router.get('/team-members', getTeamMembers);

// My study centers (via invite links — self + subordinates)
router.get('/my-centers', getMyCenters);
router.get('/my-centers/admissions', getMyCenterAdmissions);
router.get('/my-centers/:studyCenterId', getMyCenterDetail);
router.put('/my-centers/:studyCenterId/reassign', validateBody(reassignCenterSchema), reassignCenter);

// Sales staff admission report (monthly/yearly filters)
router.get('/staff-admission-report', getSalesStaffAdmissionReport);

// Advanced Branch & Sales Reports
router.get('/reports/admission-hierarchy', getAdmissionHierarchyReport);
router.get('/reports/target-vs-achievement', getTargetVsAchievementReport);
router.get('/reports/session-report', getSessionReport);

export default router;
