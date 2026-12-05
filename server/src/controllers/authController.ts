// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { generateToken, generateRefreshToken } from '../utils/jwt.js';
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

// @desc    Login user
// @route   POST /api/v1/auth/login
// @access  Public
export const login = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { email, password } = req.body;

  if (!email || !password) {
    res.status(400).json({ 
      success: false, 
      message: 'Please provide email and password' 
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
    res.status(401).json({ success: false, message: 'Invalid credentials' });
    return;
  }

  // Check if password matches
  const isMatch = await comparePassword(password, user.password);

  if (!isMatch) {
    res.status(401).json({ success: false, message: 'Invalid credentials' });
    return;
  }

  // Check if user account is suspended or resigned
  if (user.status === 'suspended') {
    res.status(403).json({ 
      success: false, 
      message: 'Your account has been suspended. Please contact HR or Administrator.' 
    });
    return;
  }

  if (user.status === 'resigned') {
    res.status(403).json({ 
      success: false, 
      message: 'Your account has been deactivated due to resignation. Please contact HR.' 
    });
    return;
  }

  if (user.status === 'inactive') {
    res.status(403).json({ 
      success: false, 
      message: 'Your account is currently inactive. Please contact Administrator.' 
    });
    return;
  }

  // Update last login
  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: { lastLogin: new Date() }
  });

  const token = generateToken(user.id);
  const refreshToken = generateRefreshToken(user.id);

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

  const token = generateToken(user.id);

  res.status(200).json({
    success: true,
    data: { token },
  });
});

// @desc    Logout user
// @route   POST /api/v1/auth/logout
// @access  Private
export const logout = asyncHandler(async (req: AuthRequest, res: Response) => {
  res.status(200).json({
    success: true,
    data: {},
  });
});
