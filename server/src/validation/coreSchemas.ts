import { z } from 'zod';
import {
  nonEmptyStr,
  optStr,
  optNullableStr,
  optId,
  idStr,
  emailStr,
  optEmailStr,
  monthStr,
  numField,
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
// AUTH
// ============================================================================
export const authRegisterSchema = z
  .object({
    name: nonEmptyStr.max(150),
    email: emailStr.max(254),
    password: z.string().min(8).max(128),
    role: optStr,
    organizationId: optId,
    departmentId: optId,
    additionalDepartmentIds: strArray,
    subDepartmentId: optId,
    phone: optNullableStr,
    designation: optNullableStr,
    reportingTo: optId,
  })
  .strict();

const LOGIN_USER_ID_REGEX = /^[A-Za-z0-9-]{3,30}$/;

export const authLoginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .min(1)
      .max(254)
      .refine(
        (val) => z.string().email().safeParse(val).success || LOGIN_USER_ID_REGEX.test(val),
        { message: 'Enter a valid email address or User ID' }
      ),
    password: z.string().min(1),
  })
  .strict();

export const authUpdateDetailsSchema = z
  .object({
    name: nonEmptyStr.max(150).optional(),
    email: emailStr.max(254).optional(),
    phone: optNullableStr,
    avatar: optNullableStr,
  })
  .strict();

export const authUpdatePasswordSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  })
  .strict();

export const authRefreshSchema = z
  .object({
    refreshToken: optNullableStr,
  })
  .strict();

// ============================================================================
// USERS
// ============================================================================
export const userCreateSchema = z
  .object({
    userId: optNullableStr,
    name: nonEmptyStr.max(150),
    email: emailStr.max(254),
    password: z.string().min(6).max(128).optional(),
    phone: optNullableStr,
    role: optStr,
    status: optStr,
    designation: optNullableStr,
    designationId: optId,
    organizationId: optId,
    departmentId: optId,
    additionalDepartmentIds: strArray,
    subDepartmentId: optId,
    branchId: optId,
    studyCenterId: optId,
    reportingTo: optId,
    reportingToId: optId,
    vacancyId: optId,
    avatar: optNullableStr,
    remarks: optNullableStr,
    permissions: strArray,
    assignedUniversities: strArray,
    assignedPrograms: strArray,
    assignedCenters: strArray,
    canAddPrograms: optBool,
    isMainOffice: optBool,
    lateDeductionEnabled: optBool,
    isTest: optBool,
    joinDate: dateVal,
    salary: optNum,
    basicSalary: optNum,
  })
  .strict();

export const userUpdateSchema = userCreateSchema
  .partial()
  .extend({
    resignationDate: dateVal,
  })
  .strict();

export const userBulkImportSchema = z
  .object({
    organizationId: optId,
    users: z.array(userCreateSchema.partial().extend({ name: nonEmptyStr, email: emailStr }).strict()).min(1),
  })
  .strict();

// ============================================================================
// PAYROLL
// ============================================================================
export const payrollMonthSchema = z
  .object({
    month: monthStr,
  })
  .strict();

export const payrollCreateSchema = z
  .object({
    employeeId: idStr,
    month: monthStr,
    basicSalary: nonNegNum,
    allowances: jsonVal,
    deductions: jsonVal,
    bonus: optNonNegNum,
    overtime: optNonNegNum,
    arrears: optNum,
    professionalTax: optNonNegNum,
    labourWelfareFund: optNonNegNum,
    tds: optNonNegNum,
    remarks: optNullableStr,
    status: optStr,
  })
  .strict();

export const payrollUpdateSchema = z
  .object({
    basicSalary: optNonNegNum,
    allowances: jsonVal,
    deductions: jsonVal,
    bonus: optNonNegNum,
    overtime: optNonNegNum,
    arrears: optNum,
    professionalTax: optNonNegNum,
    labourWelfareFund: optNonNegNum,
    tds: optNonNegNum,
    remarks: optNullableStr,
    status: optStr,
  })
  .strict();

export const payrollArrearsSchema = z
  .object({
    employeeId: idStr,
    month: monthStr,
    amount: posNum,
    mode: z.enum(['add', 'replace']).optional(),
    fromPeriod: optNullableStr,
    toPeriod: optNullableStr,
    reason: optNullableStr,
  })
  .strict();

export const payrollTransferSchema = z
  .object({
    payrollIds: z.array(idStr).min(1).optional(),
    month: monthStr.optional(),
    remarks: optNullableStr,
  })
  .strict();

export const payrollMarkPaidSchema = z
  .object({
    paymentDate: dateVal,
    paymentMethod: optStr,
    paymentReference: optNullableStr,
  })
  .strict();

export const payrollBatchApproveSchema = z
  .object({
    remarks: optNullableStr,
  })
  .strict();

export const payrollBatchRejectSchema = z
  .object({
    rejectionReason: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const payrollBatchCompletePaymentSchema = z
  .object({
    paymentMethod: z.enum(['bank_transfer', 'cash', 'cheque']).optional(),
    paymentDate: dateVal,
    paymentReference: optNullableStr,
  })
  .strict();

// ============================================================================
// FINANCE & WALLET
// ============================================================================
export const invoiceCreateSchema = z
  .object({
    centerId: optId,
    studentId: optId,
    invoiceNo: optNullableStr,
    amount: nonNegNum,
    tax: optNonNegNum,
    total: optNonNegNum,
    status: optStr,
    items: jsonVal,
    dueDate: dateVal,
  })
  .strict();

export const invoiceUpdateSchema = invoiceCreateSchema
  .partial()
  .extend({ paidAt: dateVal })
  .strict();

export const paymentCreateSchema = z
  .object({
    invoiceId: optId,
    amount: posNum,
    notes: optNullableStr,
    method: optStr,
    paymentMethod: optStr,
    referenceNo: optNullableStr,
    referenceNumber: optNullableStr,
    transactionId: optNullableStr,
    receivedAt: dateVal,
    paymentDate: dateVal,
  })
  .strict();

export const paymentUpdateSchema = paymentCreateSchema.partial().strict();

export const expenseCreateSchema = z
  .object({
    amount: optNonNegNum,
    category: optStr,
    claimType: optStr,
    taAmount: optNonNegNum,
    daAmount: optNonNegNum,
    otherAmount: optNonNegNum,
    travelDate: dateVal,
    endDate: dateVal,
    fromLocation: optNullableStr,
    toLocation: optNullableStr,
    travelMode: optNullableStr,
    distanceKm: optNonNegNum,
    description: optNullableStr,
    receipts: jsonVal,
  })
  .strict();

export const expenseUpdateSchema = expenseCreateSchema
  .partial()
  .extend({ remarks: optNullableStr })
  .strict();

export const actionRemarksSchema = z
  .object({
    action: optStr,
    remarks: optNullableStr,
  })
  .strict();

export const remarksOnlySchema = z
  .object({
    remarks: optNullableStr,
  })
  .strict();

export const reimburseExpenseSchema = z
  .object({
    paymentMethod: optStr,
    paymentReference: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const officeExpenseCreateSchema = z
  .object({
    vendor: optNullableStr,
    category: optStr,
    billDate: dateVal,
    billNumber: optNullableStr,
    amount: z.coerce.number(),
    description: optNullableStr,
    receipts: z.array(z.string()).optional(),
    // Ignored by controller (server forces employeeId=req.user.id, claimType='office', status='pending')
    employeeId: optNullableStr,
    claimType: optNullableStr,
    status: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const officeExpenseUpdateSchema = z
  .object({
    vendor: optNullableStr,
    category: optStr,
    billDate: dateVal,
    billNumber: optNullableStr,
    amount: z.coerce.number().optional(),
    description: optNullableStr,
    receipts: z.array(z.string()).optional(),
    remarks: optNullableStr,
    employeeId: optNullableStr,
    claimType: optNullableStr,
    status: optNullableStr,
  })
  .strict();

export const officeExpenseDecideSchema = z
  .object({
    action: nonEmptyStr,
    remarks: optNullableStr,
    reason: optNullableStr,
  })
  .strict();

export const officeExpensePaySchema = z
  .object({
    paymentMethod: nonEmptyStr,
    paymentReference: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const targetCreateSchema = z
  .object({
    employeeId: optId,
    departmentId: optId,
    centerId: optId,
    universityId: optId,
    sessionId: optId,
    type: optStr,
    period: optStr,
    target: nonNegNum,
    achieved: optNonNegNum,
    incentive: optNonNegNum,
    deadline: dateVal,
  })
  .strict();

export const targetUpdateSchema = targetCreateSchema
  .partial()
  .extend({ status: optStr })
  .strict();

export const feeStructureCreateSchema = z
  .object({
    programId: idStr,
    registrationFee: optNonNegNum,
    tuitionFee: optNonNegNum,
    examFee: optNonNegNum,
    otherCharges: optNonNegNum,
    gstPercentage: optNonNegNum,
  })
  .strict();

export const feeStructureUpdateSchema = feeStructureCreateSchema.partial().strict();

export const authFeeCreateSchema = z
  .object({
    universityId: idStr,
    amount: nonNegNum,
    currency: optStr,
  })
  .strict();

export const authFeeUpdateSchema = z
  .object({
    amount: optNonNegNum,
    currency: optStr,
  })
  .strict();

export const studyCenterCreateSchema = z
  .object({
    name: nonEmptyStr,
    code: optNullableStr,
    email: optEmailStr,
    contactEmail: optEmailStr,
    referredById: optId,
    status: optStr,
    branchName: optNullableStr,
    coordinatorName: optNullableStr,
    contact: jsonVal,
    contactPhone: optNullableStr,
    contactPerson: optNullableStr,
    address: optNullableStr,
    city: optNullableStr,
    state: optNullableStr,
    universityIds: strArray,
    programIds: strArray,
    branchId: optId,
  })
  .strict();

export const studyCenterUpdateSchema = studyCenterCreateSchema
  .partial()
  .extend({
    customEnrollmentFields: jsonVal,
    allowInternalMarks: optBool,
  })
  .strict();

export const programFeeCreateSchema = z
  .object({
    level: optStr,
    programId: optId,
    universityId: optId,
    admissionSessionId: optId,
    specialisation: optNullableStr,
    billingCycle: optStr,
    baseFee: optNonNegNum,
    fullProgramFee: optNonNegNum,
    universityFee: optNonNegNum,
    additionalFees: jsonVal,
    commissionRate: optNonNegNum,
    currency: optStr,
    feeBreakdown: jsonVal,
    oneTimeUniversityFee: optNonNegNum,
    oneTimeCommission: optNonNegNum,
    effectiveFrom: dateVal,
  })
  .strict();

export const programFeeUpdateSchema = programFeeCreateSchema.partial().strict();

export const recordReceiptSchema = z
  .object({
    amount: posNum,
    paymentMode: optStr,
    referenceNo: optNullableStr,
    remarks: optNullableStr,
    receiptDate: dateVal,
    bankTransactionId: optNullableStr,
  })
  .strict();

export const addExtraFeeSchema = z
  .object({
    amount: posNum,
    reason: nonEmptyStr,
  })
  .strict();

export const processRefundSchema = z
  .object({
    refundAmount: nonNegNum,
    refundStatus: optStr,
    refundMethod: optStr,
    referenceNo: optNullableStr,
    remarks: optNullableStr,
    receiptUrl: optNullableStr,
  })
  .strict();

export const batchPayUniversityFeesSchema = z
  .object({
    paymentIds: z.union([z.array(idStr).min(1), z.string().min(1)]),
    referenceNo: optNullableStr,
    paidAt: dateVal,
  })
  .strict();

export const payUniversityFeeSchema = z
  .object({
    referenceNo: optNullableStr,
    paidAt: dateVal,
  })
  .strict();

export const universityWalletTransactionSchema = z
  .object({
    type: z.enum(['credit', 'debit']),
    amount: posNum,
    transactionId: optNullableStr,
    remarks: optNullableStr,
    date: dateVal,
  })
  .strict();

// ============================================================================
// STUDENTS
// ============================================================================
export const studentCreateSchema = z
  .object({
    firstName: optNullableStr,
    lastName: optNullableStr,
    name: optNullableStr,
    enrollmentNo: optNullableStr,
    centerId: optId,
    email: optEmailStr,
    phone: optNullableStr,
    programId: optId,
    universityId: optId,
    sessionId: optId,
    specialisation: optNullableStr,
    status: optStr,
    dob: dateVal,
    gender: optNullableStr,
    address: optNullableStr,
    fatherName: optNullableStr,
    motherName: optNullableStr,
    aadhaarNumber: optNullableStr,
    abcId: optNullableStr,
    debId: optNullableStr,
    alternativePhone: optNullableStr,
    religion: optNullableStr,
    caste: optNullableStr,
    maritalStatus: optNullableStr,
    currentlyWorking: optNullableStr,
    parentMobile: optNullableStr,
    pincode: optNullableStr,
    uniEnrollmentNumber: optNullableStr,
  })
  .strict();

export const studentUpdateSchema = studentCreateSchema
  .partial()
  .extend({
    uniEnrollmentNumber: optNullableStr,
    studentName: optNullableStr,
    studentEmail: optEmailStr,
    studentPhone: optNullableStr,
    studentAddress: optNullableStr,
    parentMobile: optNullableStr,
    pincode: optNullableStr,
    religion: optNullableStr,
    caste: optNullableStr,
    maritalStatus: optNullableStr,
    currentlyWorking: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const internalMarkCreateSchema = z
  .object({
    studentId: idStr,
    programId: optId,
    subject: optNullableStr,
    subjectId: optId,
    subjectName: optNullableStr,
    semester: optNum,
    marksObtained: optNonNegNum,
    marks: optNonNegNum,
    maxMarks: optNonNegNum,
    examType: optStr,
    remarks: optNullableStr,
  })
  .strict();

export const internalMarkUpdateSchema = internalMarkCreateSchema.partial().strict();

export const submitExamSchema = z
  .object({
    answers: jsonVal,
  })
  .strict();

export const payStudentInstallmentSchema = z
  .object({
    installmentName: nonEmptyStr,
    amount: posNum,
  })
  .strict();

export const statusChangeRequestSchema = z
  .object({
    requestedStatus: nonEmptyStr,
    reason: optNullableStr,
  })
  .strict();

export const rejectStudentSchema = z
  .object({
    reason: optNullableStr,
  })
  .strict();

export const requestUniversityChangeSchema = z
  .object({
    newUniversityId: idStr,
    newProgramId: idStr,
    newSessionId: optId,
    specialisation: optNullableStr,
    remarks: optNullableStr,
  })
  .strict();

export const universityChangeDecisionSchema = z
  .object({
    centerRemarks: optNullableStr,
  })
  .strict();

// ============================================================================
// ENROLLMENTS & CENTER WALLET
// ============================================================================
export const walletTopUpSchema = z
  .object({
    amount: posNum,
    paymentMode: optStr,
    paymentMethod: optStr,
    referenceNo: optNullableStr,
    referenceNumber: optNullableStr,
    transactionId: optNullableStr,
    utrNumber: optNullableStr,
    bankName: optNullableStr,
    remarks: optNullableStr,
    depositDate: dateVal,
    paymentDate: dateVal,
    proofDocument: optNullableStr,
  })
  .strict();

export const checkEmailUniquenessSchema = z
  .object({
    studentEmail: emailStr,
    programId: optId,
    sessionId: optId,
  })
  .strict();

export const enrollmentCreateSchema = z
  .object({
    studentName: nonEmptyStr,
    studentEmail: emailStr,
    studentPhone: optNullableStr,
    studentAddress: optNullableStr,
    programId: idStr,
    documents: jsonVal,
    checklistSubmissions: jsonVal,
    educationalDetails: jsonVal,
    academicAnswers: jsonVal,
    sessionId: optId,
    specialisation: optNullableStr,
    abcId: optNullableStr,
    debId: optNullableStr,
    aadhaarNumber: optNullableStr,
    dob: dateVal,
    gender: optNullableStr,
    religion: optNullableStr,
    caste: optNullableStr,
    fatherName: optNullableStr,
    motherName: optNullableStr,
    parentMobile: optNullableStr,
    studentPhoto: optNullableStr,
    admissionDate: dateVal,
    pincode: optNullableStr,
    alternativePhone: optNullableStr,
    maritalStatus: optNullableStr,
    currentlyWorking: optNullableStr,
    paymentMethod: optStr,
    totalFee: optNonNegNum,
  })
  .strict();

export const enrollmentUpdateSchema = enrollmentCreateSchema.partial().strict();

export const enrollmentPayStageSchema = z
  .object({
    paymentType: optStr,
    emiDetails: jsonVal,
    paymentProof: optNullableStr,
  })
  .strict();

export const enrollmentDraftSchema = z
  .object({
    id: optId,
    studentName: optNullableStr,
    studentEmail: optEmailStr,
    studentPhone: optNullableStr,
    studentAddress: optNullableStr,
    programId: optId,
    universityId: optId,
    sessionId: optId,
    specialisation: optNullableStr,
    documents: jsonVal,
    checklistMap: jsonVal,
    educationalDetails: jsonVal,
    academicAnswers: jsonVal,
    formData: jsonVal,
    form: jsonVal,
    selectedUniversityId: optId,
    selectedProgramId: optId,
    selectedSessionId: optId,
    educationList: jsonVal,
    academicDetails: jsonVal,
    documentList: jsonVal,
    paymentMethod: optStr,
    activeStep: optNum,
    programName: optNullableStr,
    step: optNum,
    abcId: optNullableStr,
    debId: optNullableStr,
    aadhaarNumber: optNullableStr,
    dob: dateVal,
    gender: optNullableStr,
    religion: optNullableStr,
    caste: optNullableStr,
    fatherName: optNullableStr,
    motherName: optNullableStr,
    parentMobile: optNullableStr,
    studentPhoto: optNullableStr,
    admissionDate: dateVal,
    pincode: optNullableStr,
    alternativePhone: optNullableStr,
    maritalStatus: optNullableStr,
    currentlyWorking: optNullableStr,
  })
  .strict();

export const centerPaymentSubmitSchema = z
  .object({
    amount: optNonNegNum,
    paymentMode: optStr,
    paymentMethod: optStr,
    referenceNo: optNullableStr,
    referenceNumber: optNullableStr,
    transactionId: optNullableStr,
    paymentDate: dateVal,
    remarks: optNullableStr,
    universityId: optId,
    enrollmentId: optId,
    studentId: optId,
  })
  .strict();

export const enrollmentDocumentStatusSchema = z
  .object({
    docName: nonEmptyStr,
    status: nonEmptyStr,
    remarks: optNullableStr,
  })
  .strict();
