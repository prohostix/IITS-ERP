import express from 'express';
import { protect } from '../middleware/auth.js';
import {
  getTeamPermissionsMeta,
  getOpsAssignmentMeta,
  upsertTeamPermission,
  deleteTeamPermission,
  getMyTeamPermission,
} from '../controllers/teamPermissionController.js';

const router = express.Router();

router.use(protect);

// Strictly enforce hr_admin / finance_admin / ops_admin only (not sub-admins or regular dept employees)
const requireTeamAdminOnly = (req: any, res: any, next: any) => {
  if (req.user?.role !== 'hr_admin' && req.user?.role !== 'finance_admin' && req.user?.role !== 'ops_admin') {
    return res.status(403).json({
      success: false,
      message: 'Only HR Admin, Finance Admin, or Ops Admin can access team permissions settings',
    });
  }
  next();
};

router.get('/my', getMyTeamPermission);
router.get('/meta', requireTeamAdminOnly, getTeamPermissionsMeta);
router.get('/ops-meta', requireTeamAdminOnly, getOpsAssignmentMeta);
router.put('/:subAdminUserId', requireTeamAdminOnly, upsertTeamPermission);
router.delete('/:subAdminUserId', requireTeamAdminOnly, deleteTeamPermission);

export default router;
