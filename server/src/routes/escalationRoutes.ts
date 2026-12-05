// @ts-nocheck
import express from 'express';
import {
  getEscalations,
  getEscalation,
  createEscalation,
  updateEscalation,
  deleteEscalation,
  resolveEscalation,
} from '../controllers/escalationController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { escalationCreateSchema, escalationUpdateSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);

router.route('/').get(getEscalations).post(validateBody(escalationCreateSchema), createEscalation);
router.route('/:id')
  .get(getEscalation)
  .put(authorize('ceo', 'ops_admin', 'finance_admin', 'finance', 'hr_admin', 'sales_admin'), validateBody(escalationUpdateSchema), updateEscalation)
  .delete(authorize('ceo', 'superadmin'), deleteEscalation);
router.put('/:id/resolve', authorize('ceo', 'ops_admin', 'finance_admin', 'finance', 'hr_admin', 'sales_admin'), resolveEscalation);

export default router;
