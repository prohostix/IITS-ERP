import crypto from 'crypto';
import { Response } from 'express';
import fs from 'fs';
import path from 'path';
import prisma from '../lib/prisma.js';
import { AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const ORG_STAFF_ROLES = new Set([
  'org_admin',
  'ceo',
  'general_manager',
  'project_manager',
  'branch_manager',
  'ops_admin',
  'ops_sub_admin',
  'hr_admin',
  'hr_sub_admin',
  'finance_admin',
  'finance_sub_admin',
  'finance',
  'sales_admin',
  'sales_sub_admin',
  'front_office_admin',
]);

const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

function getSigningKey(): string {
  return process.env.JWT_SECRET || 'secret';
}

export function createUploadSignature(filename: string, exp: number): string {
  return crypto
    .createHmac('sha256', getSigningKey())
    .update(`upload:${filename}:${exp}`)
    .digest('hex');
}

export function verifyUploadSignature(filename: string, sig: string, expStr: string): boolean {
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = createUploadSignature(filename, exp);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

interface FileOwnership {
  organizationId: string | null;
  ownerUserId?: string | null;
  studyCenterId?: string | null;
  isSharedOrgMaterial?: boolean;
}

/**
 * Resolves which organization / user / study center owns an uploaded file.
 * Prevents cross-tenant and unauthorized access to sensitive documents (e.g. Aadhaar, ID proofs).
 */
export async function resolveFileOwnership(safeFilename: string): Promise<FileOwnership | null> {
  const candidates = [safeFilename, `/uploads/${safeFilename}`, `uploads/${safeFilename}`];

  // 1. User avatars
  const userWithAvatar = await prisma.user.findFirst({
    where: {
      OR: candidates.map((c) => ({ avatar: { contains: c } })),
    },
    select: { id: true, organizationId: true, studyCenterId: true },
  });
  if (userWithAvatar) {
    return {
      organizationId: userWithAvatar.organizationId,
      ownerUserId: userWithAvatar.id,
      studyCenterId: userWithAvatar.studyCenterId,
    };
  }

  // 2. Student photos
  const student = await prisma.student.findFirst({
    where: {
      OR: candidates.map((c) => ({ studentPhoto: { contains: c } })),
    },
    select: { organizationId: true, centerId: true, email: true },
  });
  if (student) {
    const stuUser = await prisma.user.findUnique({
      where: { email: student.email },
      select: { id: true },
    });
    return {
      organizationId: student.organizationId,
      ownerUserId: stuUser?.id || null,
      studyCenterId: student.centerId,
    };
  }

  // 3. Enrollments (studentPhoto)
  const enrollmentByPhoto = await prisma.enrollment.findFirst({
    where: {
      OR: candidates.map((c) => ({ studentPhoto: { contains: c } })),
    },
    select: { organizationId: true, studyCenterId: true, studentEmail: true },
  });
  if (enrollmentByPhoto) {
    const stuUser = enrollmentByPhoto.studentEmail
      ? await prisma.user.findUnique({ where: { email: enrollmentByPhoto.studentEmail }, select: { id: true } })
      : null;
    return {
      organizationId: enrollmentByPhoto.organizationId,
      ownerUserId: stuUser?.id || null,
      studyCenterId: enrollmentByPhoto.studyCenterId,
    };
  }

  // 4. Direct URL fields on LeaveRequest, ProgramMaterial, WalletTopUp
  const [leaveReq, material, walletTopUp, enrollments, enrollmentDocs, centers, profiles] = await Promise.all([
    prisma.leaveRequest.findFirst({
      where: { OR: candidates.map((c) => ({ attachmentUrl: { contains: c } })) },
      select: { organizationId: true, userId: true },
    }),
    prisma.programMaterial.findFirst({
      where: { OR: candidates.map((c) => ({ fileUrl: { contains: c } })) },
      select: { organizationId: true },
    }),
    prisma.walletTopUp.findFirst({
      where: { OR: candidates.map((c) => ({ proofDocument: { contains: c } })) },
      select: { organizationId: true, studyCenterId: true },
    }),
    prisma.enrollment.findMany({
      where: { documents: { not: undefined } },
      select: { organizationId: true, studyCenterId: true, studentEmail: true, documents: true },
    }),
    prisma.enrollmentDocument?.findMany
      ? prisma.enrollmentDocument.findMany({
          where: { OR: candidates.map((c) => ({ fileUrl: { contains: c } })) },
          select: {
            fileUrl: true,
            enrollment: {
              select: { organizationId: true, studyCenterId: true, studentEmail: true },
            },
          },
        })
      : Promise.resolve([]),
    prisma.studyCenter.findMany({
      select: { id: true, organizationId: true, pendingDocuments: true },
    }),
    prisma.employeeProfile.findMany({
      select: { userId: true, organizationId: true, documents: true },
    }),
  ]);

  if (leaveReq) {
    return { organizationId: leaveReq.organizationId, ownerUserId: leaveReq.userId };
  }

  if (material) {
    return { organizationId: material.organizationId, isSharedOrgMaterial: true };
  }

  if (walletTopUp) {
    return { organizationId: walletTopUp.organizationId, studyCenterId: walletTopUp.studyCenterId };
  }

  for (const e of enrollments) {
    if (e.documents && JSON.stringify(e.documents).includes(safeFilename)) {
      const stuUser = e.studentEmail
        ? await prisma.user.findUnique({ where: { email: e.studentEmail }, select: { id: true } })
        : null;
      return {
        organizationId: e.organizationId,
        ownerUserId: stuUser?.id || null,
        studyCenterId: e.studyCenterId,
      };
    }
  }

  for (const ed of enrollmentDocs) {
    if (ed.fileUrl && ed.fileUrl.includes(safeFilename) && ed.enrollment) {
      const stuUser = ed.enrollment.studentEmail
        ? await prisma.user.findUnique({ where: { email: ed.enrollment.studentEmail }, select: { id: true } })
        : null;
      return {
        organizationId: ed.enrollment.organizationId,
        ownerUserId: stuUser?.id || null,
        studyCenterId: ed.enrollment.studyCenterId,
      };
    }
  }

  for (const c of centers) {
    if (c.pendingDocuments && JSON.stringify(c.pendingDocuments).includes(safeFilename)) {
      return { organizationId: c.organizationId, studyCenterId: c.id };
    }
  }

  for (const p of profiles) {
    if (p.documents && JSON.stringify(p.documents).includes(safeFilename)) {
      return { organizationId: p.organizationId, ownerUserId: p.userId };
    }
  }

  return null;
}

function validateSafeUploadPath(rawFilename: string): { safeFilename: string; filePath: string } | null {
  if (!rawFilename || rawFilename.includes('..') || rawFilename.includes('/') || rawFilename.includes('\\')) {
    return null;
  }
  const safeFilename = path.basename(rawFilename);
  if (!safeFilename || safeFilename !== rawFilename) {
    return null;
  }
  const uploadRoot = path.resolve(process.env.UPLOAD_PATH || './uploads');
  const filePath = path.resolve(uploadRoot, safeFilename);
  if (!filePath.startsWith(uploadRoot + path.sep)) {
    return null;
  }
  return { safeFilename, filePath };
}

async function authorizeUploadAccess(
  user: any,
  safeFilename: string
): Promise<{ allowed: boolean; status?: number; message?: string }> {
  if (user.role === 'superadmin') {
    return { allowed: true };
  }

  const ownership = await resolveFileOwnership(safeFilename);
  if (!ownership) {
    if (user.role !== 'org_admin') {
      return { allowed: false, status: 403, message: 'Access denied to this document' };
    }
    return { allowed: true };
  }

  if (ownership.organizationId && ownership.organizationId !== user.organizationId) {
    return {
      allowed: false,
      status: 403,
      message: 'Access denied: document belongs to another organization',
    };
  }

  const role = user.role || '';
  const isOwner = Boolean(ownership.ownerUserId && ownership.ownerUserId === user.id);
  const isCenterMatch = Boolean(
    role === 'center_admin' &&
      ownership.studyCenterId &&
      (user.studyCenterId === ownership.studyCenterId || user.studyCenter?.id === ownership.studyCenterId)
  );

  if (isOwner || ownership.isSharedOrgMaterial || ORG_STAFF_ROLES.has(role) || isCenterMatch) {
    return { allowed: true };
  }

  return {
    allowed: false,
    status: 403,
    message: 'Access denied: insufficient role permissions for this document',
  };
}

// @desc    Generate a short-lived signed URL for an uploaded file (after auth + org + role check)
// @route   POST /api/v1/uploads/sign  and  POST /uploads/sign
// @access  Private
export const signUploadUrl = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' });
    return;
  }

  const rawInput = String(req.body?.filename || req.body?.url || '').trim();
  const stripped = rawInput.replace(/^\/?uploads\//, '').split('?')[0];
  const validated = validateSafeUploadPath(stripped);
  if (!validated) {
    res.status(400).json({ success: false, message: 'Invalid filename' });
    return;
  }

  if (!fs.existsSync(validated.filePath) || !fs.statSync(validated.filePath).isFile()) {
    res.status(404).json({ success: false, message: 'File not found' });
    return;
  }

  const authCheck = await authorizeUploadAccess(req.user, validated.safeFilename);
  if (!authCheck.allowed) {
    res.status(authCheck.status || 403).json({ success: false, message: authCheck.message });
    return;
  }

  const exp = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
  const sig = createUploadSignature(validated.safeFilename, exp);

  res.json({
    success: true,
    data: {
      url: `/uploads/${encodeURIComponent(validated.safeFilename)}?sig=${sig}&exp=${exp}`,
      expiresAt: exp * 1000,
    },
  });
});

// @desc    Serve uploaded document privately after auth (Bearer JWT or short-lived HMAC signature)
// @route   GET /uploads/:filename  and  GET /api/v1/uploads/:filename
// @access  Private
export const getPrivateUpload = asyncHandler(async (req: AuthRequest, res: Response) => {
  const rawFilename = String(req.params.filename || '');
  const validated = validateSafeUploadPath(rawFilename);
  if (!validated) {
    res.status(400).json({ success: false, message: 'Invalid filename' });
    return;
  }

  if (!fs.existsSync(validated.filePath) || !fs.statSync(validated.filePath).isFile()) {
    res.status(404).json({ success: false, message: 'File not found' });
    return;
  }

  // If verified via short-lived HMAC signature, ownership/role was already checked at signing time
  const verifiedBySignature = Boolean((req as any).uploadSignatureVerified);
  if (!verifiedBySignature) {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    const authCheck = await authorizeUploadAccess(req.user, validated.safeFilename);
    if (!authCheck.allowed) {
      res.status(authCheck.status || 403).json({ success: false, message: authCheck.message });
      return;
    }
  }

  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(validated.filePath);
});
