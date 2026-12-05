// @ts-nocheck
import express from 'express';
import {
  getLicenses,
  getLicense,
  createLicense,
  updateLicense,
  deleteLicense,
} from '../controllers/licenseController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { licenseSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);
router.use(authorize('superadmin'));

router.route('/').get(getLicenses).post(validateBody(licenseSchema), createLicense);
router.route('/:id').get(getLicense).put(validateBody(licenseSchema), updateLicense).delete(deleteLicense);

export default router;
