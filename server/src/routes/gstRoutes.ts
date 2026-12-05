// @ts-nocheck
import express from 'express';
import {
  createGSTSetting,
  getGSTSettings,
  getGSTSetting,
  updateGSTSetting,
  deleteGSTSetting,
  getApplicableGST,
  calculateGST,
  getGSTSummary,
  getActiveGSTSettings,
} from '../controllers/gstController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { gstSettingSchema, gstCalculateSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

// All routes require authentication
router.use(protect);

// GST settings management
router
  .route('/settings')
  .post(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(gstSettingSchema), createGSTSetting)
  .get(authorize('finance_admin', 'finance', 'ops_admin', 'superadmin', 'org_admin'), getGSTSettings);

router
  .route('/active')
  .get(protect, getActiveGSTSettings);

router
  .route('/settings/:id')
  .get(authorize('finance_admin', 'finance', 'ops_admin', 'superadmin', 'org_admin'), getGSTSetting)
  .patch(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(gstSettingSchema), updateGSTSetting)
  .delete(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), deleteGSTSetting);

// GST calculation and lookup
router
  .route('/applicable/:feeType')
  .get(protect, getApplicableGST);

router
  .route('/calculate')
  .post(protect, validateBody(gstCalculateSchema), calculateGST);

router
  .route('/summary')
  .get(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getGSTSummary);

export default router;
