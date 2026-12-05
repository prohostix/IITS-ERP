// @ts-nocheck
import express from 'express';
import {
  getUsers,
  getUser,
  createUser,
  updateUser,
  deleteUser,
  bulkImportUsers,
} from '../controllers/userController.js';
import { protect, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  userBulkImportSchema,
  userCreateSchema,
  userUpdateSchema,
} from '../validation/coreSchemas.js';

const router = express.Router();

router.use(protect);

router.post('/bulk-import', authorize('superadmin', 'org_admin', 'hr_admin'), validateBody(userBulkImportSchema), bulkImportUsers);

router
  .route('/')
  .get(getUsers)
  .post(authorize('superadmin', 'org_admin', 'hr_admin'), validateBody(userCreateSchema), createUser);

router
  .route('/:id')
  .get(getUser)
  .put(authorize('superadmin', 'org_admin', 'hr_admin'), validateBody(userUpdateSchema), updateUser)
  .delete(authorize('superadmin', 'org_admin', 'hr_admin'), deleteUser);

export default router;
