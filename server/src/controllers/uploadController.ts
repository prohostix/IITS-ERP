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
async function resolveFileOwnership(safeFilename: string): Promise<FileOwnership | null> {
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

  // 3. Enrollments (studentPhoto or documents JSON containing Aadhaar / marksheets / signatures)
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

  // Search JSON documents on Enrollment, StudyCenter, EmployeeProfile
  const [enrollments, centers, profiles, leaveReq, material] = await Promise.all([
    prisma.enrollment.findMany({
      where: { documents: { not: undefined } },
      select: { organizationId: true, studyCenterId: true, studentEmail: true, documents: true },
    }),
    prisma.studyCenter.findMany({
      select: { id: true, organizationId: true, pendingDocuments: true },
    }),
    prisma.employeeProfile.findMany({
      select: { userId: true, organizationId: true, documents: true },
    }),
    prisma.leaveRequest.findFirst({
      where: {
        OR: candidates.map((c) => ({ attachmentUrl: { contains: c } })),
      },
      select: { organizationId: true, userId: true },
    }),
    prisma.programMaterial.findFirst({
      where: {
        OR: candidates.map((c) => ({ fileUrl: { contains: c } })),
      },
      select: { organizationId: true },
    }),
  ]);

  if (leaveReq) {
    return { organizationId: leaveReq.organizationId, ownerUserId: leaveReq.userId };
  }

  if (material) {
    return { organizationId: material.organizationId, isSharedOrgMaterial: true };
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

// @desc    Serve uploaded document privately after auth, organization, and role checks
// @route   GET /uploads/:filename  and  GET /api/v1/uploads/:filename
// @access  Private
export const getPrivateUpload = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' });
    return;
  }

  const rawFilename = String(req.params.filename || '');
  const safeFilename = path.basename(rawFilename);
  if (!safeFilename || safeFilename !== rawFilename || safeFilename.includes('..')) {
    res.status(400).json({ success: false, message: 'Invalid filename' });
    return;
  }

  const uploadRoot = path.resolve(process.env.UPLOAD_PATH || './uploads');
  const filePath = path.resolve(uploadRoot, safeFilename);
  if (!filePath.startsWith(uploadRoot + path.sep)) {
    res.status(400).json({ success: false, message: 'Invalid file path' });
    return;
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.status(404).json({ success: false, message: 'File not found' });
    return;
  }

  // Superadmin may access any file
  if (req.user.role !== 'superadmin') {
    const ownership = await resolveFileOwnership(safeFilename);

    if (!ownership) {
      // Unlinked/orphan file: only org_admin can access (never leak unknown files)
      if (req.user.role !== 'org_admin') {
        res.status(403).json({ success: false, message: 'Access denied to this document' });
        return;
      }
    } else {
      // Enforce organization isolation
      if (ownership.organizationId && ownership.organizationId !== req.user.organizationId) {
        res.status(403).json({ success: false, message: 'Access denied: document belongs to another organization' });
        return;
      }

      const role = req.user.role || '';
      const isOwner = Boolean(ownership.ownerUserId && ownership.ownerUserId === req.user.id);
      const isCenterMatch = Boolean(
        role === 'center_admin' &&
          ownership.studyCenterId &&
          (req.user.studyCenterId === ownership.studyCenterId || req.user.studyCenter?.id === ownership.studyCenterId)
      );

      const allowed =
        isOwner ||
        Boolean(ownership.isSharedOrgMaterial) ||
        ORG_STAFF_ROLES.has(role) ||
        isCenterMatch;

      if (!allowed) {
        res.status(403).json({ success: false, message: 'Access denied: insufficient role permissions for this document' });
        return;
      }
    }
  }

  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(filePath);
});
