import express from 'express';
import rateLimit from 'express-rate-limit';
import {
  register,
  login,
  getMe,
  updateDetails,
  updatePassword,
  logout,
} from '../controllers/authController.js';
import { protect, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  authRegisterSchema,
  authLoginSchema,
  authUpdateDetailsSchema,
  authUpdatePasswordSchema,
} from '../validation/coreSchemas.js';

const router = express.Router();

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many user registration attempts. Please try again later.',
  },
});

router.post(
  '/register',
  registerLimiter,
  protect,
  authorize('superadmin', 'org_admin'),
  validateBody(authRegisterSchema),
  register
);
router.post('/login', validateBody(authLoginSchema), login);
router.post('/logout', protect, logout);
router.get('/me', protect, getMe);
router.put('/updatedetails', protect, validateBody(authUpdateDetailsSchema), updateDetails);
router.put('/updatepassword', protect, validateBody(authUpdatePasswordSchema), updatePassword);

export default router;
