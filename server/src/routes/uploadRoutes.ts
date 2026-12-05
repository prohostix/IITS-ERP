import express, { NextFunction, Response } from 'express';
import { protect, AuthRequest } from '../middleware/auth.js';
import { getPrivateUpload, signUploadUrl, verifyUploadSignature } from '../controllers/uploadController.js';

import { validateBody } from '../middleware/validate.js';
import { signUploadSchema } from '../validation/moduleSchemas.js';
const router = express.Router();

// Issue a short-lived signed URL after full JWT + org + role authorization
router.post('/sign', protect, validateBody(signUploadSchema), signUploadUrl);

// Allow either valid short-lived HMAC signature (?sig=&exp=) OR standard Bearer JWT via protect
const authenticateUploadRequest = (req: AuthRequest, res: Response, next: NextFunction) => {
  const rawFilename = String(req.params.filename || '');
  if (rawFilename.includes('..') || rawFilename.includes('/') || rawFilename.includes('\\')) {
    res.status(400).json({ success: false, message: 'Invalid filename' });
    return;
  }

  const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
  const exp = typeof req.query.exp === 'string' ? req.query.exp : '';
  if (sig && exp) {
    if (verifyUploadSignature(rawFilename, sig, exp)) {
      (req as any).uploadSignatureVerified = true;
      return next();
    }
    res.status(401).json({ success: false, message: 'Invalid or expired download signature' });
    return;
  }

  return protect(req, res, next);
};

// Reject nested/traversal paths like /uploads/../../etc/passwd cleanly
router.get('/:filename', authenticateUploadRequest, getPrivateUpload);
router.use((_req, res) => {
  res.status(400).json({ success: false, message: 'Invalid upload path' });
});

export default router;
