import { z } from 'zod';
import {
  nonEmptyStr,
  optStr,
  optNullableStr,
  optId,
  idStr,
  emailStr,
  optEmailStr,
  nonNegNum,
  posNum,
  optNum,
  optNonNegNum,
  optBool,
  dateVal,
  jsonVal,
  strArray,
} from './common.js';

// ============================================================================
// ATTENDANCE & SHIFTS
// ============================================================================
export const shiftCreateSchema = z
  .object({
    name: nonEmptyStr,
    startTime: optStr,
    endTime: optStr,
    isOpenShift: optBool,
    graceTimeMinutes: optNonNegNum,
  })
  .strict();

export const shiftUpdateSchema = shiftCreateSchema.partial().strict();

export const shiftAssignSchema = z
  .object({
    employeeId: optId,
    employeeIds: strArray,
    departmentId: optId,
    shiftId: optId,
    lateDeductionEnabled: optBool,
  })
  .strict();

export const lateDeductionToggleSchema = z.object({ enabled: z.boolean() }).strict();

export const hrSettingsSchema = z
  .object({
    officeHours: jsonVal,
    latePolicy: jsonVal,
    lateDeductionRules: jsonVal,
    leaveCarryForwardRules: jsonVal,
    location: jsonVal,
    locations: jsonVal,
    requireLocation: optBool,
    requireLocationForCheckIn: optBool,
    biometric: jsonVal,
  })
  .strict();

export const biometricSyncSchema = z
  .object({
    records: z.array(z.record(z.string(), z.unknown())).min(1),
  })
  .strict();

export const punchInSchema = z
  .object({
    isWFH: optBool,
    isHalfDay: optBool,
    latitude: optNum,
    longitude: optNum,
    address: optNullableStr,
    checkInLocation: jsonVal,
  })
  .strict();

export const punchOutSchema = z
  .object({
    latitude: optNum,
    longitude: optNum,
    address: optNullableStr,
    checkOutLocation: jsonVal,
    isWFH: optBool,
    isHalfDay: optBool,
  })
  .strict();

export const attendanceCreateSchema = z
  .object({
    userId: optId,
    employeeId: optId,
    date: dateVal,
    checkIn: dateVal,
    checkOut: dateVal,
    status: optStr,
    workingHours: optNonNegNum,
    isLate: optBool,
    lateMinutes: optNonNegNum,
    isHalfDay: optBool,
    isWFH: optBool,
    lateDeductionAmount: optNonNegNum,
    notes: optNullableStr,
  })
  .strict();

export const attendanceUpdateSchema = attendanceCreateSchema.partial().strict();

// ============================================================================
// BACKUP & UPLOADS
// ============================================================================
export const backupImportSchema = z
  .object({
    organizationId: idStr,
    data: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  })
  .strict();

export const signUploadSchema = z
  .object({
    filename: optNullableStr,
    url: optNullableStr,
  })
  .strict()
  .refine((d) => Boolean(d.filename || d.url), { message: 'filename or url is required' });

// ============================================================================
// COMMISSIONS, CREDENTIALS, EDIT-DELETE, ESCALATIONS, CEO
// ============================================================================
export const commissionInSchema = z
  .object({
    receivedAmount: optNonNegNum,
    grossAmount: optNonNegNum,
    tdsPercentage: optNonNegNum,
    tdsAmount: optNonNegNum,
    netAmount: optNonNegNum,
    paymentDetails: jsonVal,
    centerPayoutAmount: optNonNegNum,
  })
  .strict();

export const commissionOutSchema = z
  .object({
    amount: optNonNegNum,
    tdsPercentage: optNonNegNum,
    tdsAmount: optNonNegNum,
    netAmount: optNonNegNum,
    paymentDetails: jsonVal,
  })
  .strict();

export const credentialRequestCreateSchema = z
  .object({
    entityType: optStr,
    entityId: optId,
    centerId: optId,
    studentId: optId,
    universityId: optId,
    requestType: optStr,
    reason: optNullableStr,
    details: jsonVal,
  })
  .strict();

export const credentialRequestRespondSchema = z
  .object({
    status: optStr,
    action: optStr,
    remarks: optNullableStr,
    credentials: jsonVal,
  })
  .strict();

export const editDeleteCreateSchema = z
  .object({
    entityType: nonEmptyStr,
    entityId: idStr,
    requestType: nonEmptyStr,
    reason: optNullableStr,
    proposedChanges: jsonVal,
  })
  .strict();

export const editDeleteRespondSchema = z
  .object({
    status: optStr,
    action: optStr,
    remarks: optNullableStr,
  })
  .strict();

export const escalationCreateSchema = z
  .object({
    title: optNullableStr,
    description: optNullableStr,
    priority: optStr,
    category: optStr,
    type: optStr,
    impact: optStr,
    entityType: optNullableStr,
    entityId: optId,
    maxLevel: optNum,
    assignedTo: optId,
    departmentId: optId,
    relatedEntityType: optNullableStr,
    relatedEntityId: optId,
  })
  .strict();

export const escalationUpdateSchema = escalationCreateSchema
  .partial()
  .extend({
    status: optStr,
    resolution: optNullableStr,
    remarks: optNullableStr,
    action: optStr,
    newDeadline: dateVal,
    reassignTo: optId,
  })
  .strict();

export const ceoAssignTaskSchema = z
  .object({
    title: nonEmptyStr,
    description: optNullableStr,
    assignedTo: idStr,
    priority: optStr,
    deadline: dateVal,
    departmentId: optId,
  })
  .strict();

// ============================================================================
// DEPARTMENTS & SUB-DEPARTMENTS
// ============================================================================
export const departmentCreateSchema = z
  .object({
    name: nonEmptyStr,
    code: optNullableStr,
    description: optNullableStr,
    type: optStr,
    organizationId: optId,
    managerId: optId,
    features: strArray,
    status: optStr,
  })
  .strict();

export const departmentUpdateSchema = departmentCreateSchema.partial().strict();

export const assignManagerSchema = z.object({ managerId: optId }).strict();
export const addAssistantManagerSchema = z.object({ userId: idStr }).strict();

export const subDepartmentCreateSchema = z
  .object({
    name: nonEmptyStr,
    parentDeptId: optId,
    features: strArray,
    assignedUniversities: strArray,
    assignedPrograms: strArray,
    assignedCenters: strArray,
    managerId: optId,
    status: optStr,
  })
  .strict();

export const subDepartmentUpdateSchema = subDepartmentCreateSchema.partial().strict();

// ============================================================================
// FRONT OFFICE (VISITORS, ROOMS, BOOKINGS)
// ============================================================================
export const visitorCreateSchema = z
  .object({
    name: nonEmptyStr,
    phone: optNullableStr,
    email: optEmailStr,
    company: optNullableStr,
    visitDate: dateVal,
    checkInTime: optNullableStr,
    checkOutTime: optNullableStr,
    purpose: optNullableStr,
    hostUserId: optId,
    idProofType: optNullableStr,
    idProofNumber: optNullableStr,
    passNumber: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const visitorUpdateSchema = visitorCreateSchema.partial().extend({ status: optStr }).strict();

export const meetingRoomCreateSchema = z
  .object({
    name: nonEmptyStr,
    code: optNullableStr,
    floor: optNullableStr,
    capacity: optNonNegNum,
    amenities: jsonVal,
    status: optStr,
    description: optNullableStr,
  })
  .strict();

export const meetingRoomUpdateSchema = meetingRoomCreateSchema.partial().strict();

export const roomBookingCreateSchema = z
  .object({
    roomId: idStr,
    userId: optId,
    title: nonEmptyStr,
    description: optNullableStr,
    date: dateVal,
    startTime: nonEmptyStr,
    endTime: nonEmptyStr,
    attendeesCount: optNonNegNum,
    remarks: optNullableStr,
  })
  .strict();

export const roomBookingUpdateSchema = roomBookingCreateSchema.partial().extend({ status: optStr }).strict();
export const bookingStatusSchema = z.object({ status: nonEmptyStr }).strict();

// Staff self-service booking request: allows optional ignored fields (hostId/userId/status)
// so controller can explicitly ignore them and force host=req.user.id, status='pending'.
export const roomBookingRequestSchema = z
  .object({
    roomId: idStr,
    title: nonEmptyStr,
    description: optNullableStr,
    date: dateVal,
    startTime: nonEmptyStr,
    endTime: nonEmptyStr,
    attendeesCount: optNonNegNum,
    remarks: optNullableStr,
    hostId: optNullableStr,
    userId: optNullableStr,
    status: optNullableStr,
    decidedById: optNullableStr,
    decidedAt: optNullableStr,
    decisionNote: optNullableStr,
  })
  .strict();

export const roomBookingApproveSchema = z
  .object({
    note: optNullableStr,
    decisionNote: optNullableStr,
  })
  .strict();

export const roomBookingDeclineSchema = z
  .object({
    reason: optNullableStr,
    decisionNote: optNullableStr,
  })
  .strict();

export const roomBookingCancelSchema = z
  .object({
    note: optNullableStr,
    reason: optNullableStr,
    decisionNote: optNullableStr,
  })
  .strict();

// ============================================================================
// GST, HIRING, HR, INCENTIVES, LICENSES
// ============================================================================
export const gstSettingSchema = z
  .object({
    feeType: optStr,
    gstPercentage: optNonNegNum,
    cgst: optNonNegNum,
    sgst: optNonNegNum,
    igst: optNonNegNum,
    hsnCode: optNullableStr,
    isActive: optBool,
    effectiveFrom: dateVal,
  })
  .strict();

export const gstCalculateSchema = z
  .object({
    amount: nonNegNum,
    feeType: optStr,
  })
  .strict();

export const hiringRequestCreateSchema = z
  .object({
    departmentId: optId,
    designationId: optId,
    parentDesignationId: optId,
    branchId: optId,
    title: optNullableStr,
    description: optNullableStr,
    count: optNonNegNum,
  })
  .strict();

export const hiringRequestStatusSchema = z
  .object({
    status: nonEmptyStr,
    hrRemarks: optNullableStr,
  })
  .strict();

export const candidateAddSchema = z
  .object({
    hiringRequestId: idStr,
    name: nonEmptyStr,
    email: emailStr,
    phone: optNullableStr,
    offerLetterUrl: optNullableStr,
    hireImmediately: optBool,
    password: optStr,
    role: optStr,
    joinDate: dateVal,
    employmentRole: optStr,
  })
  .strict();

export const candidateStatusSchema = z
  .object({
    status: nonEmptyStr,
    appointmentLetterUrl: optNullableStr,
    joinDate: dateVal,
    employmentRole: optStr,
    password: optStr,
    role: optStr,
  })
  .strict();

export const leaveRequestCreateSchema = z
  .object({
    startDate: dateVal,
    endDate: dateVal,
    departmentId: optId,
    type: nonEmptyStr,
    isHalfDay: optBool,
    attachmentUrl: optNullableStr,
    reason: optNullableStr,
  })
  .strict();

export const leaveRequestUpdateSchema = leaveRequestCreateSchema.partial().strict();

export const vacancyCreateSchema = z
  .object({
    title: optNullableStr,
    designation: optNullableStr,
    designationId: optId,
    parentDesignationId: optId,
    branchId: optId,
    departmentId: optId,
    count: optNonNegNum,
    positions: optNonNegNum,
    status: optStr,
    filled: optNonNegNum,
  })
  .strict();

export const vacancyUpdateSchema = vacancyCreateSchema.partial().strict();

export const complaintCreateSchema = z
  .object({
    title: optNullableStr,
    subject: optNullableStr,
    description: optNullableStr,
    category: optStr,
    priority: optStr,
    assignedToId: optId,
    userId: optId,
    isAnonymous: optBool,
    status: optStr,
  })
  .strict();

export const complaintUpdateSchema = complaintCreateSchema
  .partial()
  .extend({ status: optStr, resolution: optNullableStr, remarks: optNullableStr })
  .strict();

export const holidayCreateSchema = z
  .object({
    name: nonEmptyStr,
    date: dateVal,
    type: optStr,
    description: optNullableStr,
  })
  .strict();

export const holidayUpdateSchema = holidayCreateSchema.partial().strict();

export const salaryConfigUpsertSchema = z
  .object({
    effectiveFrom: dateVal,
    basicSalary: nonNegNum,
    allowances: jsonVal,
    deductions: jsonVal,
    professionalTax: optNonNegNum,
    labourWelfareFund: optNonNegNum,
    tds: optNonNegNum,
    lateDeductionPerMinute: optNonNegNum,
    lateDeductionEnabled: optBool,
    remarks: optNullableStr,
  })
  .strict();

export const bulkInitLeaveSchema = z
  .object({
    year: posNum,
    casualLeave: optNonNegNum,
    sickLeave: optNonNegNum,
    earnedLeave: optNonNegNum,
  })
  .strict();

export const leaveAllocationUpsertSchema = z
  .object({
    year: optNum,
    casualLeave: optNonNegNum,
    sickLeave: optNonNegNum,
    earnedLeave: optNonNegNum,
    unpaidLeave: optNonNegNum,
    carryForward: optNonNegNum,
  })
  .strict();

export const pollCreateSchema = z
  .object({
    question: nonEmptyStr,
    title: optNullableStr,
    description: optNullableStr,
    options: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).min(2),
    allowMultiple: optBool,
    isAnonymous: optBool,
    expiresAt: dateVal,
    targetRole: optNullableStr,
    departmentId: optId,
  })
  .strict();

export const pollVoteSchema = z
  .object({
    optionIndexes: z.array(z.coerce.number().int().min(0)).min(1),
  })
  .strict();

export const employeeProfileUpsertSchema = z
  .object({
    dateOfBirth: dateVal,
    gender: optNullableStr,
    bloodGroup: optNullableStr,
    maritalStatus: optNullableStr,
    address: optNullableStr,
    city: optNullableStr,
    state: optNullableStr,
    pincode: optNullableStr,
    emergencyContactName: optNullableStr,
    emergencyContactPhone: optNullableStr,
    emergencyContactRelation: optNullableStr,
    emergencyContact: jsonVal,
    employeeCode: optNullableStr,
    joinDate: dateVal,
    confirmationDate: dateVal,
    bankName: optNullableStr,
    accountNumber: optNullableStr,
    ifscCode: optNullableStr,
    panNumber: optNullableStr,
    aadhaarNumber: optNullableStr,
    uanNumber: optNullableStr,
    esiNumber: optNullableStr,
    joiningDate: dateVal,
    resignationDate: dateVal,
    probationEndDate: dateVal,
    employmentType: optNullableStr,
    workLocation: optNullableStr,
    shiftId: optId,
    lateDeductionEnabled: optBool,
    qualifications: jsonVal,
    experience: jsonVal,
    documents: jsonVal,
  })
  .strict();

export const incentiveStructureSchema = z
  .object({
    name: optNullableStr,
    role: optStr,
    departmentId: optId,
    type: optStr,
    slabs: jsonVal,
    rate: optNonNegNum,
    minTarget: optNonNegNum,
    maxIncentive: optNonNegNum,
    isActive: optBool,
    status: optStr,
  })
  .strict();

export const incentiveCalculateSchema = z
  .object({
    employeeId: optId,
    month: optStr,
    achieved: optNonNegNum,
    structureId: optId,
  })
  .strict();

export const licenseSchema = z
  .object({
    name: optNullableStr,
    type: optStr,
    plan: optStr,
    maxUsers: optNonNegNum,
    maxStudents: optNonNegNum,
    maxCenters: optNonNegNum,
    maxStorage: optNonNegNum,
    price: optNonNegNum,
    durationMonths: optNonNegNum,
    features: jsonVal,
    status: optStr,
  })
  .strict();

// ============================================================================
// NOTIFICATIONS, OPERATIONS, ORG-ADMIN, ORGANIZATIONS
// ============================================================================
export const broadcastNotificationSchema = z
  .object({
    target: nonEmptyStr,
    targetId: optId,
    title: nonEmptyStr,
    message: nonEmptyStr,
    priority: optStr,
    link: optNullableStr,
  })
  .strict();

export const universitySchema = z
  .object({
    name: nonEmptyStr,
    code: optNullableStr,
    category: optStr,
    status: optStr,
    location: optNullableStr,
    website: optNullableStr,
    logo: optNullableStr,
    description: optNullableStr,
    allowedBranchIds: strArray,
    optionalFields: jsonVal,
    contactEmail: optEmailStr,
    contactPhone: optNullableStr,
    address: optNullableStr,
    contact: optNullableStr,
    coordinatorName: optNullableStr,
  })
  .strict();

export const universityUpdateSchema = universitySchema.partial().strict();

export const programSchema = z
  .object({
    name: nonEmptyStr,
    code: optNullableStr,
    universityId: idStr,
    courseType: optStr,
    duration: optNum,
    durationUnit: optStr,
    hasSemesters: optBool,
    semesters: jsonVal,
    specialisations: jsonVal,
    certificateRequirements: jsonVal,
    categoryId: optId,
    subDepartmentId: optId,
    status: optStr,
    description: optNullableStr,
  })
  .strict();

export const programUpdateSchema = programSchema.partial().strict();

export const bulkImportCentersSchema = z
  .object({
    centers: z.array(z.record(z.string(), z.unknown())).min(1),
  })
  .strict();

export const branchSettingsSchema = z
  .object({
    branchName: optNullableStr,
    allowInternalMarks: optBool,
    customEnrollmentFields: jsonVal,
  })
  .strict();

export const admissionSessionSchema = z
  .object({
    name: nonEmptyStr,
    code: optNullableStr,
    universityId: optId,
    subDepartmentId: optId,
    programIds: strArray,
    capacity: optNonNegNum,
    startDate: dateVal,
    endDate: dateVal,
    status: optStr,
    isActive: optBool,
  })
  .strict();

export const admissionSessionUpdateSchema = admissionSessionSchema.partial().strict();

export const announcementSchema = z
  .object({
    title: optNullableStr,
    content: optNullableStr,
    message: optNullableStr,
    priority: optStr,
    targetRoles: strArray,
    departmentId: optId,
    expiresAt: dateVal,
    isActive: optBool,
  })
  .strict();

export const announcementUpdateSchema = announcementSchema.partial().strict();

export const allocateProgramSchema = z
  .object({
    centerId: optId,
    programId: optId,
    programIds: strArray,
  })
  .strict();

export const allocateUniversitySchema = z
  .object({
    centerId: optId,
    universityId: optId,
    universityIds: strArray,
  })
  .strict();

export const programMaterialSchema = z
  .object({
    title: nonEmptyStr,
    description: optNullableStr,
    category: optStr,
    semesterNumber: optNum,
    externalUrl: optNullableStr,
    durationMinutes: optNonNegNum,
  })
  .strict();

export const programMaterialUpdateSchema = programMaterialSchema.partial().strict();

export const uniEnrollmentNumberSchema = z
  .object({
    uniEnrollmentNumber: nonEmptyStr,
  })
  .strict();

export const gradeExamSchema = z
  .object({
    grades: jsonVal,
  })
  .strict();

export const ceoPanelSchema = z
  .object({
    name: optNullableStr,
    userId: optId,
    departmentIds: strArray,
    permissions: strArray,
    status: optStr,
  })
  .strict();

export const assignHierarchySchema = z
  .object({
    userId: idStr,
    reportingToId: optId,
  })
  .strict();

export const designationSchema = z
  .object({
    name: optNullableStr,
    title: optNullableStr,
    code: optNullableStr,
    departmentId: optId,
    subDepartmentId: optId,
    branchId: optId,
    parentDesignationId: optId,
    level: optNum,
    maxHeadcount: optNonNegNum,
    description: optNullableStr,
    permissions: strArray,
    status: optStr,
  })
  .strict();

export const designationUpdateSchema = designationSchema.partial().strict();
export const userIdOnlySchema = z.object({ userId: idStr }).strict();

export const branchSchema = z
  .object({
    name: nonEmptyStr,
    code: optNullableStr,
    address: optNullableStr,
    city: optNullableStr,
    state: optNullableStr,
    branchManagerId: optId,
    status: optStr,
  })
  .strict();

export const branchUpdateSchema = branchSchema.partial().strict();

export const branchManagerSchema = z
  .object({
    userId: optId,
    additionalDeptIds: strArray,
  })
  .strict();

export const branchDepartmentsSchema = z
  .object({
    additionalDeptIds: strArray,
  })
  .strict();

export const billingConfigSchema = z
  .object({
    defaultRatePerStudent: optNonNegNum,
    organizationId: optId,
    orgRatePerStudent: optNonNegNum,
    monthKey: optStr,
    billingStatus: optStr,
    referenceNo: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const organizationCreateSchema = z
  .object({
    name: nonEmptyStr,
    email: emailStr,
    phone: optNullableStr,
    address: optNullableStr,
    website: optNullableStr,
    logo: optNullableStr,
    status: optStr,
  })
  .strict();

export const organizationUpdateSchema = organizationCreateSchema.partial().strict();

export const assignLicenseSchema = z
  .object({
    licenseId: idStr,
    durationMonths: optNonNegNum,
  })
  .strict();

// ============================================================================
// PUBLIC, REFERRAL, REREG, SALES, SESSION REQUESTS, TASKS
// ============================================================================
export const publicRegisterSchema = z
  .object({
    token: nonEmptyStr,
    name: nonEmptyStr,
    code: optNullableStr,
    address: optNullableStr,
    contact: jsonVal,
    email: optEmailStr,
    universityIds: z.union([strArray, z.string()]).optional(),
  })
  .strict();

export const referralCreateSchema = z.object({ customSlug: optNullableStr }).strict();
export const referralStatusSchema = z.object({ status: nonEmptyStr }).strict();

export const reregRulesSchema = z
  .object({
    universityId: optId,
    programId: optId,
    rules: jsonVal,
    graceDays: optNonNegNum,
    lateFee: optNonNegNum,
    isActive: optBool,
  })
  .strict();

export const reregProcessSchema = z
  .object({
    studentId: optId,
    enrollmentId: optId,
    semester: optNum,
    amount: optNonNegNum,
    remarks: optNullableStr,
  })
  .strict();

export const leadCreateSchema = z
  .object({
    name: optNullableStr,
    contactName: optNullableStr,
    centerName: optNullableStr,
    email: optEmailStr,
    phone: optNullableStr,
    address: optNullableStr,
    city: optNullableStr,
    state: optNullableStr,
    source: optNullableStr,
    status: optStr,
    notes: optNullableStr,
    assignedTo: optId,
    nextFollowUp: dateVal,
  })
  .strict();

export const leadUpdateSchema = leadCreateSchema.partial().strict();

export const inviteGenerateSchema = z
  .object({
    universityIds: strArray,
    programIds: strArray,
    branchId: optId,
    expiresAt: dateVal,
  })
  .strict();

export const inviteRegenerateSchema = z.object({ expiresAt: dateVal }).strict();
export const reassignCenterSchema = z.object({ newSalesUserId: idStr }).strict();

export const sessionRequestCreateSchema = z
  .object({
    name: optNullableStr,
    universityId: optId,
    programId: optId,
    startDate: dateVal,
    endDate: dateVal,
    reason: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const taskExplanationSchema = z.object({ explanation: nonEmptyStr }).strict();
export const taskResolveEscalationSchema = z
  .object({
    resolution: optNullableStr,
    action: optStr,
  })
  .strict();

export const taskCreateSchema = z
  .object({
    title: nonEmptyStr,
    description: optNullableStr,
    assignedTo: optId,
    assignedToIds: strArray,
    deadline: dateVal,
    priority: optStr,
    departmentId: optId,
    relatedCategory: optNullableStr,
    relatedEntityType: optNullableStr,
    relatedEntityId: optId,
    relatedEntityName: optNullableStr,
    issueType: optNullableStr,
  })
  .strict();

export const taskUpdateSchema = taskCreateSchema.partial().extend({ status: optStr }).strict();

export const universityAccountAssignmentSchema = z
  .object({
    mode: z.enum(['staff', 'team_label', 'clear']),
    handlerUserId: optNullableStr,
    teamLabel: optNullableStr,
  })
  .strict();
