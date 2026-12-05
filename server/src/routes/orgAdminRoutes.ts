// @ts-nocheck
import express from 'express';
import {
  createCeoPanel, getCeoPanels, getCeoPanel, updateCeoPanel, deleteCeoPanel,
  createCustomDepartment, getCustomDepartments,
  getOrgHierarchy, assignHierarchy, syncHierarchyReporting,
  getDesignations, createDesignation, updateDesignation, deleteDesignation,
  assignUserToDesignation, unassignUserFromDesignation,
} from '../controllers/orgAdminController.js';
import {
  getBranches, getBranch, createBranch, updateBranch, deleteBranch,
  assignBranchManager, updateBranchDepartments, getMyBranch,
} from '../controllers/branchController.js';
import { protect, authorize } from '../middleware/auth.js';

import { validateBody } from '../middleware/validate.js';
import { ceoPanelSchema, departmentCreateSchema, assignHierarchySchema, designationSchema, designationUpdateSchema, userIdOnlySchema, branchSchema, branchUpdateSchema, branchManagerSchema, branchDepartmentsSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

router.use(protect);

// Branch manager self-service — accessible to any authenticated user with a branchId
router.get('/branches/my', getMyBranch);

// Branch read — accessible to any authenticated user (needed by various panels)
router.get('/branches', getBranches);
router.get('/branches/:id', getBranch);
router.get('/designations', getDesignations);

router.use(authorize('org_admin', 'superadmin', 'hr_admin', 'hr_sub_admin', 'ceo', 'general_manager', 'project_manager', 'branch_manager', 'finance_admin', 'finance', 'ops_admin', 'ops_sub_admin', 'sales_admin'));

// CEO Panel routes
router.route('/ceo-panels').get(getCeoPanels).post(validateBody(ceoPanelSchema), createCeoPanel);
router.route('/ceo-panels/:id').get(getCeoPanel).patch(validateBody(ceoPanelSchema), updateCeoPanel).delete(deleteCeoPanel);

// Custom Department routes
router.route('/departments/custom').get(getCustomDepartments).post(validateBody(departmentCreateSchema), createCustomDepartment);

// Hierarchy routes
router.get('/hierarchy', getOrgHierarchy);
router.patch('/hierarchy/assign', validateBody(assignHierarchySchema), assignHierarchy);
router.post('/hierarchy/sync', syncHierarchyReporting);

// Designation routes
router.route('/designations').get(getDesignations).post(validateBody(designationSchema), createDesignation);
router.route('/designations/:id').patch(validateBody(designationUpdateSchema), updateDesignation).delete(deleteDesignation);
router.patch('/designations/:id/assign', validateBody(userIdOnlySchema), assignUserToDesignation);
router.patch('/designations/:id/unassign', validateBody(userIdOnlySchema), unassignUserFromDesignation);

// Branch write routes (admin-only)
router.post('/branches', validateBody(branchSchema), createBranch);
router.patch('/branches/:id', validateBody(branchUpdateSchema), updateBranch);
router.delete('/branches/:id', deleteBranch);
router.patch('/branches/:id/manager', validateBody(branchManagerSchema), assignBranchManager);
router.patch('/branches/:id/departments', validateBody(branchDepartmentsSchema), updateBranchDepartments);

export default router;
