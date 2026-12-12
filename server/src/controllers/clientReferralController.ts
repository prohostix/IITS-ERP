import type { Response } from 'express';
import prisma from '../lib/prisma.js';
import type { AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { normalizeEmail, normalizePhone } from '../utils/contactNormalize.js';

const ADMIN_ROLES = ['org_admin', 'ceo', 'superadmin'];
const REFERRAL_STATUSES = ['new', 'contacted', 'converted', 'dropped'];

const isAdminRole = (role: string) => ADMIN_ROLES.includes(role);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

// ---------------------------------------------------------------- products

export const listProducts = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const where: any = { organizationId: user.organizationId };
  if (!isAdminRole(user.role)) where.isActive = true;

  const products = await prisma.product.findMany({
    where,
    orderBy: { name: 'asc' },
    include: { _count: { select: { referrals: true } } },
  });

  res.json({ success: true, count: products.length, data: products });
});

export const createProduct = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const name = str(req.body?.name);
  if (!name) {
    return res.status(400).json({ success: false, message: 'A product name is required.' });
  }

  const existing = await prisma.product.findFirst({
    where: { organizationId: user.organizationId!, name },
    select: { id: true },
  });
  if (existing) {
    return res.status(409).json({ success: false, message: 'A product with this name already exists.' });
  }

  try {
    const product = await prisma.product.create({
      data: {
        organizationId: user.organizationId!,
        name,
        code: str(req.body?.code) || null,
        description: str(req.body?.description) || null,
        isActive: req.body?.isActive === undefined ? true : Boolean(req.body.isActive),
        createdBy: user.id,
      },
    });
    return res.status(201).json({ success: true, data: product });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return res.status(409).json({ success: false, message: 'A product with this name already exists.' });
    }
    throw err;
  }
});

export const updateProduct = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const existing = await prisma.product.findFirst({
    where: { id: req.params.id, organizationId: user.organizationId! },
    select: { id: true },
  });
  if (!existing) return res.status(404).json({ success: false, message: 'Product not found.' });

  const data: any = {};
  if (req.body?.name !== undefined) {
    const name = str(req.body.name);
    if (!name) return res.status(400).json({ success: false, message: 'A product name is required.' });
    data.name = name;
  }
  if (req.body?.code !== undefined) data.code = str(req.body.code) || null;
  if (req.body?.description !== undefined) data.description = str(req.body.description) || null;
  if (req.body?.isActive !== undefined) data.isActive = Boolean(req.body.isActive);

  try {
    const product = await prisma.product.update({ where: { id: existing.id }, data });
    return res.json({ success: true, data: product });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return res.status(409).json({ success: false, message: 'A product with this name already exists.' });
    }
    throw err;
  }
});

// --------------------------------------------------------------- referrals

const REFERRAL_SELECT = {
  id: true,
  productId: true,
  clientName: true,
  clientEmail: true,
  clientPhone: true,
  status: true,
  notes: true,
  createdAt: true,
  referredByUserId: true,
  product: { select: { id: true, name: true, code: true } },
  referredBy: { select: { id: true, name: true } },
} as const;

function duplicateMessage(productName: string, clash: any): string {
  const who = clash?.referredBy?.name ? ` by ${clash.referredBy.name}` : '';
  const when = clash?.createdAt
    ? new Date(clash.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : '';
  const on = when ? ` on ${when}` : '';
  return `This client is already referred for ${productName}${who}${on}. One referral per client per product.`;
}

export const createReferral = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const productId = str(req.body?.productId);
  const clientName = str(req.body?.clientName);
  const clientEmail = str(req.body?.clientEmail) || null;
  const clientPhone = str(req.body?.clientPhone) || null;
  const notes = str(req.body?.notes);

  if (!productId) return res.status(400).json({ success: false, message: 'Choose a product.' });
  if (!clientName) return res.status(400).json({ success: false, message: 'The client name is required.' });
  if (!clientEmail && !clientPhone) {
    return res.status(400).json({ success: false, message: 'Enter an email or a phone number for the client.' });
  }

  const product = await prisma.product.findFirst({
    where: { id: productId, organizationId: user.organizationId!, isActive: true },
    select: { id: true, name: true },
  });
  if (!product) {
    return res.status(400).json({ success: false, message: 'That product is not available.' });
  }

  const clientEmailNorm = normalizeEmail(clientEmail);
  const clientPhoneNorm = normalizePhone(clientPhone);

  const or: any[] = [];
  if (clientEmailNorm) or.push({ clientEmailNorm });
  if (clientPhoneNorm) or.push({ clientPhoneNorm });

  if (or.length > 0) {
    const clash = await prisma.clientReferral.findFirst({
      where: { organizationId: user.organizationId!, productId: product.id, OR: or },
      select: { id: true, createdAt: true, referredBy: { select: { name: true } } },
    });
    if (clash) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_REFERRAL',
        existingId: clash.id,
        message: duplicateMessage(product.name, clash),
      });
    }
  }

  try {
    const referral = await prisma.clientReferral.create({
      data: {
        organizationId: user.organizationId!,
        productId: product.id,
        referredByUserId: user.id,
        clientName,
        clientEmail,
        clientPhone,
        clientEmailNorm,
        clientPhoneNorm,
        notes,
        branchId: (user as any).branchId || null,
      },
      select: REFERRAL_SELECT,
    });
    return res.status(201).json({ success: true, data: referral });
  } catch (err: any) {
    // Two people submitting the same client at the same moment: the unique
    // indexes are the real guard, this turns that into the same message.
    if (err?.code === 'P2002') {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_REFERRAL',
        message: `This client is already referred for ${product.name}. One referral per client per product.`,
      });
    }
    throw err;
  }
});

export const listMyReferrals = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const referrals = await prisma.clientReferral.findMany({
    where: { organizationId: user.organizationId!, referredByUserId: user.id },
    orderBy: { createdAt: 'desc' },
    select: REFERRAL_SELECT,
  });
  res.json({ success: true, count: referrals.length, data: referrals });
});

export const listReferrals = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const where: any = { organizationId: user.organizationId! };

  if (!isAdminRole(user.role)) {
    // Managers see their own branch, everyone else sees only their own.
    const branchId = (user as any).branchId;
    if (user.role === 'branch_manager' && branchId) {
      where.OR = [{ branchId }, { referredByUserId: user.id }];
    } else {
      where.referredByUserId = user.id;
    }
  }
  if (req.query.productId) where.productId = String(req.query.productId);
  if (req.query.status) where.status = String(req.query.status);

  const rawSearch = str(req.query.search).slice(0, 100);
  const queryWhere: any = rawSearch
    ? {
        AND: [
          where,
          {
            OR: [
              { clientName: { contains: rawSearch, mode: 'insensitive' } },
              { clientEmail: { contains: rawSearch, mode: 'insensitive' } },
              { clientPhone: { contains: rawSearch, mode: 'insensitive' } },
              { notes: { contains: rawSearch, mode: 'insensitive' } },
              { product: { is: { name: { contains: rawSearch, mode: 'insensitive' } } } },
              { referredBy: { is: { name: { contains: rawSearch, mode: 'insensitive' } } } },
            ],
          },
        ],
      }
    : where;

  const referrals = await prisma.clientReferral.findMany({
    where: queryWhere,
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: REFERRAL_SELECT,
  });
  res.json({ success: true, count: referrals.length, data: referrals });
});

export const updateReferralStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const status = str(req.body?.status);
  if (!REFERRAL_STATUSES.includes(status)) {
    return res.status(400).json({ success: false, message: 'Unknown status.' });
  }

  const existing = await prisma.clientReferral.findFirst({
    where: { id: req.params.id, organizationId: user.organizationId! },
    select: { id: true },
  });
  if (!existing) return res.status(404).json({ success: false, message: 'Referral not found.' });

  const referral = await prisma.clientReferral.update({
    where: { id: existing.id },
    data: { status, statusUpdatedBy: user.id, statusUpdatedAt: new Date() },
    select: REFERRAL_SELECT,
  });
  res.json({ success: true, data: referral });
});
