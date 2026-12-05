import express from 'express';
import { exportDatabaseBackup, importDatabaseBackup } from '../controllers/backupController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { backupImportSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);
router.use(authorize('superadmin'));

router.get('/export', exportDatabaseBackup);
router.post('/import', validateBody(backupImportSchema), importDatabaseBackup);

export default router;
