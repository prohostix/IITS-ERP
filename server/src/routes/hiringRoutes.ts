import { Router } from 'express';
import { protect, authorize } from '../middleware/auth.js';
import { 
  createHiringRequest, 
  getHiringRequests, 
  updateHiringRequestStatus, 
  addCandidate, 
  updateCandidateStatus, 
  getManagerHiringRequests,
  getMyDocuments
} from '../controllers/hiringController.js';

import { validateBody } from '../middleware/validate.js';
import { hiringRequestCreateSchema, hiringRequestStatusSchema, candidateAddSchema, candidateStatusSchema } from '../validation/moduleSchemas.js';
const router = Router();

// Employee API
router.get('/my-documents', protect, getMyDocuments);

// Manager API (accessible to any authenticated manager/staff who has My Hiring Requests)
router.post('/request', protect, validateBody(hiringRequestCreateSchema), createHiringRequest);
router.get('/manager-requests', protect, getManagerHiringRequests);

// HR API
router.get('/requests', protect, authorize('hr_admin', 'hr_sub_admin', 'hr', 'ceo', 'org_admin', 'superadmin'), getHiringRequests);
router.put('/requests/:id/status', protect, authorize('hr_admin', 'hr_sub_admin', 'hr', 'ceo', 'org_admin', 'superadmin'), validateBody(hiringRequestStatusSchema), updateHiringRequestStatus);

router.post('/candidates', protect, authorize('hr_admin', 'hr_sub_admin', 'hr', 'ceo', 'org_admin', 'superadmin'), validateBody(candidateAddSchema), addCandidate);
router.put('/candidates/:id/status', protect, authorize('hr_admin', 'hr_sub_admin', 'hr', 'ceo', 'org_admin', 'superadmin'), validateBody(candidateStatusSchema), updateCandidateStatus);

export default router;
