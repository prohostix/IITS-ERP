import express from 'express';
import rateLimit from 'express-rate-limit';
import {
  login,
  refreshSession,
  getMe,
  updateDetails,
  updatePassword,
  logout,
} from '../controllers/authController.js';
import { protect } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  authLoginSchema,
  authRefreshSchema,
  authUpdateDetailsSchema,
  authUpdatePasswordSchema,
} from '../validation/coreSchemas.js';

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.LOGIN_RATE_LIMIT_MAX || '20') || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many login requests from this IP. Please try again later.',
  },
});

router.post('/login', loginLimiter, validateBody(authLoginSchema), login);
router.post('/refresh', validateBody(authRefreshSchema), refreshSession);
router.post('/logout', logout);
router.get('/me', protect, getMe);
router.put('/updatedetails', protect, validateBody(authUpdateDetailsSchema), updateDetails);
router.put('/updatepassword', protect, validateBody(authUpdatePasswordSchema), updatePassword);

export default router;
