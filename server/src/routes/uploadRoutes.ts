import express, { NextFunction, Response } from 'express';
import { protect, AuthRequest } from '../middleware/auth.js';
import { getPrivateUpload } from '../controllers/uploadController.js';

const router = express.Router();

// Allow token via Authorization header (preferred) or ?token= for browser <img>/download elements
const attachQueryTokenIfPresent = (req: AuthRequest, _res: Response, next: NextFunction) => {
  if (!req.headers.authorization && typeof req.query.token === 'string' && req.query.token.trim()) {
    req.headers.authorization = `Bearer ${req.query.token.trim()}`;
  }
  next();
};

router.get('/:filename', attachQueryTokenIfPresent, protect, getPrivateUpload);

export default router;
