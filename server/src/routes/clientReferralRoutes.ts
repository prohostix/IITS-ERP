// @ts-nocheck
import express from 'express';
import {
  listProducts,
  createProduct,
  updateProduct,
  listReferrals,
  listMyReferrals,
  createReferral,
  updateReferralStatus,
} from '../controllers/clientReferralController.js';
import { protect, authorize } from '../middleware/auth.js';

const PRODUCT_ADMIN = ['org_admin', 'ceo', 'superadmin'];

// /api/v1/products - the sister-brand product list the admin maintains
export const productsRouter = express.Router();
productsRouter.use(protect);
productsRouter.route('/').get(listProducts).post(authorize(...PRODUCT_ADMIN), createProduct);
productsRouter.route('/:id').put(authorize(...PRODUCT_ADMIN), updateProduct);

// /api/v1/client-referrals - employees refer clients to those products
export const clientReferralsRouter = express.Router();
clientReferralsRouter.use(protect);
clientReferralsRouter.route('/').get(listReferrals).post(createReferral);
clientReferralsRouter.route('/mine').get(listMyReferrals);
clientReferralsRouter.route('/:id/status').patch(authorize(...PRODUCT_ADMIN), updateReferralStatus);
