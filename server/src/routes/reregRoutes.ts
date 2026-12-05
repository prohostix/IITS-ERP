// @ts-nocheck
import express from 'express';
import {
  createOrUpdateReregRules,
  getReregRules,
  getPendingReregs,
  getCompletedReregs,
  processRereg,
  carryForwardMissedReregs,
  getReregStats,
} from '../controllers/reregController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { reregRulesSchema, reregProcessSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

// All routes require authentication
router.use(protect);

// REREG rules management
router
  .route('/rules')
  .post(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(reregRulesSchema), createOrUpdateReregRules)
  .get(authorize('finance_admin', 'finance', 'ops_admin', 'superadmin', 'org_admin'), getReregRules);

// REREG processing
router
  .route('/pending')
  .get(authorize('finance_admin', 'finance', 'ops_admin', 'superadmin', 'org_admin'), getPendingReregs);

router
  .route('/completed')
  .get(authorize('finance_admin', 'finance', 'ops_admin', 'superadmin', 'org_admin'), getCompletedReregs);

router
  .route('/process/:studentId')
  .post(authorize('ops_admin', 'superadmin', 'org_admin'), validateBody(reregProcessSchema), processRereg);

// Cron job endpoint (should be protected with API key in production)
router
  .route('/carryforward')
  .post(carryForwardMissedReregs);

router
  .route('/stats')
  .get(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getReregStats);

export default router;
