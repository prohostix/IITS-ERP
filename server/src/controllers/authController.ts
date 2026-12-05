// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import {
  generateToken,
  generateOpaqueRefreshToken,
  hashRefreshToken,
  generateCsrfToken,
  REFRESH_TOKEN_TTL_DAYS,
} from '../utils/jwt.js';
import {
  setAuthCookies,
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  parseCookieHeader,
} from '../middleware/cookiesAndCsrf.js';
import {
  checkLoginLockout,
  recordFailedLogin,
  clearLoginFailures,
} from '../utils/loginLockout.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { hashPassword, comparePassword, generateUserId } from '../utils/authUtils.js';
import { applyBranchManagerRole } from '../utils/branchScope.js';

const ALLOWED_REGISTER_ROLES = new Set([
  'superadmin',
  'org_admin',
  'ceo',
  'general_manager',
  'project_manager',
  'branch_manager',
  'ops_admin',
  'ops_sub_admin',
  'finance_admin',
  'finance_sub_admin',
  'hr_admin',
  'hr_sub_admin',
  'sales_admin',
  'sales_sub_admin',
  'front_office_admin',
  'center_admin',
  'university_admin',
  'finance',
  'sales',
  'bde',
  'bda',
  'team_leader',
  'counselor',
  'employee',
  'staff',
  'student',
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validatePasswordStrength = (password: unknown): string | null => {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must contain at least one uppercase letter';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must contain at least one lowercase letter';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must contain at least one number';
  }
  return null;
};

// @desc    Register user (Admin only)
// @route   POST /api/v1/auth/register
// @access  Private (superadmin, org_admin)
export const register = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Not authorized' });
    return;
  }

  const callerRole = req.user.role;
  if (callerRole !== 'superadmin' && callerRole !== 'org_admin') {
    res.status(403).json({
      success: false,
      message: 'Only superadmin or org_admin can register users',
    });
    return;
  }

  const {
    organizationId,
    departmentId,
    subDepartmentId,
    email,
    password,
    name,
    role,
    phone,
    designation,
    reportingTo,
  } = req.body || {};

  // Validate name
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName) {
    res.status(400).json({ success: false, message: 'Please provide a valid name' });
    return;
  }

  // Validate email
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
    res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    return;
  }

  // Validate password strength
  const passwordError = validatePasswordStrength(password);
  if (passwordError) {
    res.status(400).json({ success: false, message: passwordError });
    return;
  }

  // Validate and enforce role assignment
  const requestedRole =
    typeof role === 'string' && role.trim() !== '' ? role.trim().toLowerCase() : 'employee';

  if (!ALLOWED_REGISTER_ROLES.has(requestedRole)) {
    res.status(400).json({
      success: false,
      message: `Invalid role: ${requestedRole}`,
    });
    return;
  }

  if (callerRole !== 'superadmin' && requestedRole === 'superadmin') {
    res.status(403).json({
      success: false,
      message: 'Organization admins cannot assign the superadmin role',
    });
    return;
  }

  // Enforce organization scoping: org_admin can only create users in their own organization
  let targetOrganizationId: string | null = null;
  if (callerRole === 'superadmin') {
    targetOrganizationId =
      typeof organizationId === 'string' && organizationId.trim() !== ''
        ? organizationId.trim()
        : (req.user.organizationId || null);
  } else {
    if (!req.user.organizationId) {
      res.status(403).json({
        success: false,
        message: 'Caller is not associated with an organization',
      });
      return;
    }
    targetOrganizationId = req.user.organizationId;
  }

  // Check if user exists
  const userExists = await prisma.user.findUnique({ where: { email: cleanEmail } });
  if (userExists) {
    res.status(400).json({ success: false, message: 'User already exists' });
    return;
  }

  // Generate userId and hash password
  const userId = await generateUserId();
  const hashedPassword = await hashPassword(password);

  // Create user
  const user = await prisma.user.create({
    data: {
      userId,
      organizationId: targetOrganizationId,
      departmentId: departmentId || null,
      subDepartmentId: subDepartmentId || null,
      email: cleanEmail,
      password: hashedPassword,
      name: cleanName,
      role: requestedRole,
      phone: phone || null,
      designation: designation || null,
      reportingTo: reportingTo || null,
      status: 'active' as any,
    },
  });

  if (user) {
    res.status(201).json({
      success: true,
      data: {
        id: user.id,
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role,
        organizationId: user.organizationId,
      },
    });
  } else {
    res.status(400).json({ success: false, message: 'Invalid user data' });
  }
});

function getClientIp(req: AuthRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || '';
}

async function writeLoginAudit(params: {
  action: 'AUTH_LOGIN_SUCCESS' | 'AUTH_LOGIN_FAILED' | 'AUTH_LOGIN_LOCKED';
  user?: { id: string; organizationId?: string | null; email?: string | null } | null;
  identifier: string;
  ipAddress: string;
  reason?: string;
}): Promise<void> {
  const { action, user, identifier, ipAddress, reason } = params;
  if (user?.id && user?.organizationId) {
    try {
      await prisma.auditLog.create({
        data: {
          organizationId: user.organizationId,
          userId: user.id,
          action,
          entityType: 'User',
          entityId: user.id,
          ipAddress: ipAddress || null,
          newValue: {
            identifier,
            ...(reason ? { reason } : {}),
          },
        },
      });
    } catch (err) {
      console.error('[AuthAudit] Failed to write AuditLog:', err);
    }
  } else {
    console.warn('[AuthAudit]', { action, identifier, ipAddress, reason });
  }
}

async function issueAuthSession(res: Response, userId: string, req: AuthRequest) {
  const accessToken = generateToken(userId);
  const rawRefreshToken = generateOpaqueRefreshToken();
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const csrfToken = generateCsrfToken();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
      ipAddress: getClientIp(req) || null,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
    },
  });

  setAuthCookies(res, accessToken, rawRefreshToken, csrfToken);
  return { accessToken, rawRefreshToken, csrfToken };
}

// @desc    Login user
// @route   POST /api/v1/auth/login
// @access  Public
export const login = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { email, password } = req.body;
  const ip = getClientIp(req);

  if (!email || !password) {
    res.status(400).json({ 
      success: false, 
      message: 'Please provide email and password' 
    });
    return;
  }

  // Check per-account & per-IP lockout before password check
  const lockout = checkLoginLockout(email, ip);
  if (lockout.locked) {
    const lockedUser = await prisma.user.findFirst({
      where: { OR: [{ email }, { userId: email }] },
      select: { id: true, organizationId: true, email: true },
    });
    await writeLoginAudit({
      action: 'AUTH_LOGIN_LOCKED',
      user: lockedUser,
      identifier: email,
      ipAddress: ip,
      reason: `Locked by ${lockout.scope}`,
    });
    res.setHeader('Retry-After', String(lockout.retryAfterSeconds));
    res.status(429).json({
      success: false,
      message: `Too many failed login attempts. Try again in ${Math.ceil(lockout.retryAfterSeconds / 60)} minute(s).`,
    });
    return;
  }

  // Check for user (by email or unique userId)
  const user = await prisma.user.findFirst({ 
    where: {
      OR: [
        { email: email },
        { userId: email }
      ]
    },
    include: {
      organization: true,
      department: true,
      subDepartment: true,
      designationRef: true,
      managedDepartments: true,
      managedBranch: { select: { id: true, name: true, code: true } },
    }
  });
  applyBranchManagerRole(user);

  if (!user) {
    recordFailedLogin(email, ip);
    await writeLoginAudit({
      action: 'AUTH_LOGIN_FAILED',
      user: null,
      identifier: email,
      ipAddress: ip,
      reason: 'user_not_found',
    });
    res.status(401).json({ success: false, message: 'Invalid credentials' });
    return;
  }

  // Check if password matches
  const isMatch = await comparePassword(password, user.password);

  if (!isMatch) {
    const { lockedNow } = recordFailedLogin(email, ip);
    await writeLoginAudit({
      action: lockedNow ? 'AUTH_LOGIN_LOCKED' : 'AUTH_LOGIN_FAILED',
      user,
      identifier: email,
      ipAddress: ip,
      reason: 'invalid_password',
    });
    res.status(401).json({ success: false, message: 'Invalid credentials' });
    return;
  }

  // Check if user account is suspended or resigned
  if (user.status === 'suspended') {
    await writeLoginAudit({ action: 'AUTH_LOGIN_FAILED', user, identifier: email, ipAddress: ip, reason: 'suspended' });
    res.status(403).json({ 
      success: false, 
      message: 'Your account has been suspended. Please contact HR or Administrator.' 
    });
    return;
  }

  if (user.status === 'resigned') {
    await writeLoginAudit({ action: 'AUTH_LOGIN_FAILED', user, identifier: email, ipAddress: ip, reason: 'resigned' });
    res.status(403).json({ 
      success: false, 
      message: 'Your account has been deactivated due to resignation. Please contact HR.' 
    });
    return;
  }

  if (user.status === 'inactive') {
    await writeLoginAudit({ action: 'AUTH_LOGIN_FAILED', user, identifier: email, ipAddress: ip, reason: 'inactive' });
    res.status(403).json({ 
      success: false, 
      message: 'Your account is currently inactive. Please contact Administrator.' 
    });
    return;
  }

  // Clear lockout counters and record successful login in AuditLog
  clearLoginFailures(email, ip);

  // Update last login
  await prisma.user.update({
    where: { id: user.id },
    data: { lastLogin: new Date() }
  });

  await writeLoginAudit({
    action: 'AUTH_LOGIN_SUCCESS',
    user,
    identifier: email,
    ipAddress: ip,
  });

  const { accessToken: token, rawRefreshToken: refreshToken } = await issueAuthSession(res, user.id, req);

  // For center_admin, include center status so frontend can gate the dashboard
  let centerStatus: string | null = null;
  if (user.role === 'center_admin' && user.studyCenterId) {
    const center = await prisma.studyCenter.findUnique({
      where: { id: user.studyCenterId },
      select: { status: true }
    });
    centerStatus = center?.status ?? null;
  }

  const isDepartmentManager = Boolean(user.department?.managerId === user.id) || Boolean((user as any).managedDepartments?.length > 0);

  res.status(200).json({
    success: true,
    data: {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        organizationId: user.organizationId,
        departmentId: user.departmentId,
        subDepartmentId: user.subDepartmentId,
        studyCenterId: user.studyCenterId,
        branchId: (user as any).branchId || (user as any).designationRef?.branchId || (user as any).managedBranch?.id || null,
        designation: user.designation || (user as any).designationRef?.title,
        status: user.status,
        canAddPrograms: user.canAddPrograms || false,
        permissions: (user as any).permissions || [],
        accessibleModules: (user as any).accessibleModules || [],
        department: user.department,
        subDepartment: user.subDepartment,
        managedDepartments: (user as any).managedDepartments || [],
        isDepartmentManager,
        ...(centerStatus !== null && { centerStatus }),
      },
      token,
      refreshToken,
    },
  });
});

// @desc    Get current logged in user
// @route   GET /api/v1/auth/me
// @access  Private
export const getMe = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    include: {
      organization: true,
      department: true,
      subDepartment: true,
      designationRef: true,
      managedDepartments: true,
      managedBranch: { select: { id: true, name: true, code: true } },
    }
  });
  applyBranchManagerRole(user);

  const isDepartmentManager = Boolean(user?.department?.managerId === user?.id) || Boolean((user as any)?.managedDepartments?.length > 0);

  res.status(200).json({
    success: true,
    data: {
      ...user,
      designation: user?.designation || (user as any)?.designationRef?.title,
      isDepartmentManager,
    },
  });
});

// @desc    Update user details
// @route   PUT /api/v1/auth/updatedetails
// @access  Private
export const updateDetails = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { name, email, phone, avatar } = req.body;

  const data: any = {};
  if (name !== undefined) data.name = name;
  if (email !== undefined) data.email = email;
  if (phone !== undefined) data.phone = phone;
  if (avatar !== undefined) data.avatar = avatar;

  const user = await prisma.user.update({
    where: { id: req.user.id },
    data
  });

  res.status(200).json({
    success: true,
    data: user,
  });
});

// @desc    Update password
// @route   PUT /api/v1/auth/updatepassword
// @access  Private
export const updatePassword = asyncHandler(async (req: AuthRequest, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id }
  });

  if (!user) {
    res.status(404).json({ success: false, message: 'User not found' });
    return;
  }

  // Check current password
  const isMatch = await comparePassword(req.body.currentPassword, user.password);

  if (!isMatch) {
    res.status(401).json({ success: false, message: 'Password is incorrect' });
    return;
  }

  const hashedPassword = await hashPassword(req.body.newPassword);
  
  await prisma.user.update({
    where: { id: user.id },
    data: { password: hashedPassword }
  });

  // Revoke all existing refresh tokens for this user on password change
  await prisma.refreshToken.updateMany({
    where: { userId: user.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  const { accessToken: token } = await issueAuthSession(res, user.id, req);

  res.status(200).json({
    success: true,
    data: { token },
  });
});

// @desc    Rotate refresh token and issue a fresh access token cookie
// @route   POST /api/v1/auth/refresh
// @access  Public (requires valid refresh cookie or body token)
export const refreshSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const cookies = (req as any).cookies || parseCookieHeader(req.headers.cookie);
  const rawToken = cookies[REFRESH_COOKIE_NAME] || req.body?.refreshToken || '';

  if (!rawToken || typeof rawToken !== 'string') {
    clearAuthCookies(res);
    res.status(401).json({ success: false, message: 'Refresh token missing' });
    return;
  }

  const tokenHash = hashRefreshToken(rawToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: { select: { id: true, status: true } },
    },
  });

  if (!stored || !stored.user) {
    clearAuthCookies(res);
    res.status(401).json({ success: false, message: 'Invalid refresh token' });
    return;
  }

  // Reuse detection: if an already-revoked token is presented, revoke all user sessions
  if (stored.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { userId: stored.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    clearAuthCookies(res);
    res.status(401).json({ success: false, message: 'Refresh token has been revoked' });
    return;
  }

  if (stored.expiresAt <= new Date()) {
    await prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });
    clearAuthCookies(res);
    res.status(401).json({ success: false, message: 'Refresh token expired' });
    return;
  }

  if (['suspended', 'resigned', 'inactive', 'deleted'].includes(String(stored.user.status))) {
    await prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });
    clearAuthCookies(res);
    res.status(403).json({ success: false, message: 'Account is no longer active' });
    return;
  }

  // Rotate refresh token
  const newRawRefresh = generateOpaqueRefreshToken();
  const newHash = hashRefreshToken(newRawRefresh);
  const newAccessToken = generateToken(stored.userId);
  const newCsrf = generateCsrfToken();
  const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.$transaction([
    prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date(), replacedByTokenHash: newHash },
    }),
    prisma.refreshToken.create({
      data: {
        userId: stored.userId,
        tokenHash: newHash,
        expiresAt: newExpiresAt,
        ipAddress: getClientIp(req) || null,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
      },
    }),
  ]);

  setAuthCookies(res, newAccessToken, newRawRefresh, newCsrf);

  res.status(200).json({
    success: true,
    data: { token: newAccessToken },
  });
});

// @desc    Logout user (revoke refresh token & clear auth cookies)
// @route   POST /api/v1/auth/logout
// @access  Public / Authenticated
export const logout = asyncHandler(async (req: AuthRequest, res: Response) => {
  const cookies = (req as any).cookies || parseCookieHeader(req.headers.cookie);
  const rawToken = cookies[REFRESH_COOKIE_NAME] || req.body?.refreshToken || '';

  if (rawToken && typeof rawToken === 'string') {
    const tokenHash = hashRefreshToken(rawToken);
    await prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  clearAuthCookies(res);
  res.status(200).json({
    success: true,
    data: {},
  });
});
