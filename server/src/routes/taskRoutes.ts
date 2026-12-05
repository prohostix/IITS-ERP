// @ts-nocheck
import express from 'express';
import {
  getTasks,
  getTask,
  createTask,
  updateTask,
  completeTask,
  deleteTask,
  getAssignableUsers,
  getTaskContextEntities,
  getPendingExplanationTask,
  submitTaskExplanation,
  resolveTaskEscalation,
} from '../controllers/taskController.js';
import { protect } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';

import { validateBody } from '../middleware/validate.js';
import { remarksOnlySchema } from '../validation/coreSchemas.js';
import { taskExplanationSchema, taskResolveEscalationSchema, taskCreateSchema, taskUpdateSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);

router.get('/assignable-users', getAssignableUsers);
router.get('/context-entities', getTaskContextEntities);
router.get('/pending-explanation', getPendingExplanationTask);
router.post('/:id/explanation', upload.array('evidence', 5), validateBody(taskExplanationSchema), submitTaskExplanation);
router.post('/:id/resolve-escalation', validateBody(taskResolveEscalationSchema), resolveTaskEscalation);

router.route('/').get(getTasks).post(validateBody(taskCreateSchema), createTask);
router.route('/:id').get(getTask).put(validateBody(taskUpdateSchema), updateTask).delete(deleteTask);
router.put('/:id/complete', upload.array('evidence', 5), validateBody(remarksOnlySchema), completeTask);

export default router;
