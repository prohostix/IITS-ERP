// @ts-nocheck
import express from 'express';
import {
  submitEditDeleteRequest,
  getEditDeleteRequests,
  getEditDeleteRequest,
  respondToEditDeleteRequest,
  getEditDeleteStats,
} from '../controllers/editDeleteController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { editDeleteCreateSchema, editDeleteRespondSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

// All routes require authentication
router.use(protect);

// Ops can submit requests, Finance can view all
router
  .route('/request')
  .post(authorize('ops_admin', 'superadmin', 'org_admin'), validateBody(editDeleteCreateSchema), submitEditDeleteRequest);

router
  .route('/requests')
  .get(authorize('ops_admin', 'finance_admin', 'finance', 'superadmin', 'org_admin'), getEditDeleteRequests);

router
  .route('/requests/:id')
  .get(authorize('ops_admin', 'finance_admin', 'finance', 'superadmin', 'org_admin'), getEditDeleteRequest)
  .patch(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), validateBody(editDeleteRespondSchema), respondToEditDeleteRequest);

router
  .route('/stats')
  .get(authorize('finance_admin', 'finance', 'superadmin', 'org_admin'), getEditDeleteStats);

export default router;
