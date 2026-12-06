import express from 'express';
import { protect } from '../middleware/auth.js';
import {
  getTeamPermissionsMeta,
  upsertTeamPermission,
  deleteTeamPermission,
  getMyTeamPermission,
} from '../controllers/teamPermissionController.js';

const router = express.Router();

router.use(protect);

// Strictly enforce hr_admin / finance_admin only (not hr_sub_admin, finance_sub_admin, or HR/Finance dept employees)
const requireTeamAdminOnly = (req: any, res: any, next: any) => {
  if (req.user?.role !== 'hr_admin' && req.user?.role !== 'finance_admin') {
    return res.status(403).json({
      success: false,
      message: 'Only HR Admin or Finance Admin can access team permissions settings',
    });
  }
  next();
};

router.get('/my', getMyTeamPermission);
router.get('/meta', requireTeamAdminOnly, getTeamPermissionsMeta);
router.put('/:subAdminUserId', requireTeamAdminOnly, upsertTeamPermission);
router.delete('/:subAdminUserId', requireTeamAdminOnly, deleteTeamPermission);

export default router;
