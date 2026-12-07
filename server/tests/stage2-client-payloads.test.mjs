import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authLoginSchema,
  userCreateSchema,
  userUpdateSchema,
  payrollMonthSchema,
  payrollUpdateSchema,
  payrollBatchRejectSchema,
  walletTopUpSchema,
  universityWalletTransactionSchema,
  enrollmentCreateSchema,
  enrollmentDraftSchema,
  studentCreateSchema,
  actionRemarksSchema,
} from '../dist/validation/coreSchemas.js';
import {
  leaveRequestCreateSchema,
  attendanceCreateSchema,
  attendanceUpdateSchema,
  punchInSchema,
  hiringRequestCreateSchema,
  hiringRequestStatusSchema,
  candidateAddSchema,
  candidateStatusSchema,
} from '../dist/validation/moduleSchemas.js';

const CLIENT_CASES = [
  {
    name: 'login (Login.tsx)',
    schema: authLoginSchema,
    payload: { email: 'admin@iits.in', password: 'Password123!' },
  },
  {
    name: 'user create (HRUsersPanel.tsx)',
    schema: userCreateSchema,
    payload: {
      userId: undefined,
      name: 'Dhanya K V',
      email: 'dhanya@iits.in',
      password: 'Password123!',
      role: 'employee',
      designation: '',
      departmentId: '',
      additionalDepartmentIds: ['dept-2'],
      subDepartmentId: '',
      reportingTo: '',
      permissions: [],
      canAddPrograms: false,
      avatar: undefined,
    },
  },
  {
    name: 'user update (HRUsersPanel.tsx edit & resign)',
    schema: userUpdateSchema,
    payload: {
      name: 'Dhanya K V',
      email: 'dhanya@iits.in',
      role: 'employee',
      designation: 'Executive',
      departmentId: 'dept-1',
      additionalDepartmentIds: ['dept-2'],
      subDepartmentId: undefined,
      reportingTo: undefined,
      avatar: undefined,
      userId: 'EMP001',
      status: 'resigned',
      resignationDate: '2026-07-15',
      remarks: 'Resigned on 2026-07-15: Personal',
    },
  },
  {
    name: 'leave request (LeavesPanel.tsx)',
    schema: leaveRequestCreateSchema,
    payload: {
      startDate: '2026-07-10',
      endDate: '2026-07-11',
      departmentId: '',
      type: 'casual',
      isHalfDay: false,
      attachmentUrl: '',
      reason: 'Family function',
    },
  },
  {
    name: 'leave approval (LeavesPanel.tsx / api.ts)',
    schema: actionRemarksSchema,
    payload: { action: 'approve', remarks: 'Approved by HR' },
  },
  {
    name: 'payroll run (PayrollPanel.tsx)',
    schema: payrollMonthSchema,
    payload: { month: '2026-07' },
  },
  {
    name: 'payroll update (PayrollPanel.tsx)',
    schema: payrollUpdateSchema,
    payload: {
      basicSalary: 20000,
      allowances: [{ name: 'HRA', amount: 5000 }],
      deductions: [{ name: 'LOP', amount: 1613 }],
      bonus: '',
      overtime: '',
      arrears: 0,
      professionalTax: 200,
      labourWelfareFund: 0,
      tds: 0,
      remarks: 'Updated',
      status: 'draft',
    },
  },
  {
    name: 'payroll batch reject (PayrollBatchesPanel.tsx)',
    schema: payrollBatchRejectSchema,
    payload: { rejectionReason: 'Mismatch in LOP', remarks: '' },
  },
  {
    name: 'wallet top-up multipart (StudyCenterWalletPanel.tsx)',
    schema: walletTopUpSchema,
    payload: {
      amount: '50000',
      paymentMethod: 'bank_transfer',
      referenceNumber: 'UTR123456789',
    },
  },
  {
    name: 'university wallet tx (FinanceUniversityWalletPanel.tsx)',
    schema: universityWalletTransactionSchema,
    payload: {
      type: 'credit',
      amount: '25000',
      transactionId: 'TXN-99',
      remarks: 'Advance',
      date: '2026-07-05',
    },
  },
  {
    name: 'student enrollment (EnrollStudentPanel.tsx)',
    schema: enrollmentCreateSchema,
    payload: {
      studentName: 'Aarav Nair',
      studentEmail: 'aarav@example.edu',
      studentPhone: '9876543210',
      studentAddress: 'Kochi, Kerala',
      programId: 'prog-1',
      sessionId: 'sess-1',
      specialisation: '',
      abcId: '',
      debId: '',
      aadhaarNumber: '123456789012',
      dob: '2002-05-10',
      gender: 'Male',
      religion: '',
      caste: '',
      fatherName: 'Suresh',
      motherName: 'Meera',
      parentMobile: '9876543211',
      studentPhoto: '',
      admissionDate: '2026-07-01',
      pincode: '682001',
      alternativePhone: '',
      maritalStatus: 'Single',
      currentlyWorking: false,
      documents: [],
      educationalDetails: [],
      paymentMethod: 'wallet',
      totalFee: 35000,
    },
  },
  {
    name: 'student enrollment draft (EnrollStudentPanel.tsx)',
    schema: enrollmentDraftSchema,
    payload: {
      id: '',
      form: { studentName: 'Aarav Nair' },
      selectedUniversityId: 'uni-1',
      selectedProgramId: 'prog-1',
      selectedSessionId: '',
      educationList: [],
      academicDetails: {},
      documentList: [],
      paymentMethod: 'wallet',
      activeStep: 1,
      programName: 'MBA',
    },
  },
  {
    name: 'student create (StudentsPanel.tsx)',
    schema: studentCreateSchema,
    payload: {
      name: 'Aarav Nair',
      email: 'aarav@example.edu',
      phone: '9876543210',
      alternativePhone: '',
      religion: '',
      caste: '',
      maritalStatus: 'Single',
      currentlyWorking: false,
      parentMobile: '',
      pincode: '682001',
      uniEnrollmentNumber: '',
      centerId: '',
      programId: 'prog-1',
    },
  },
  {
    name: 'attendance create (AttendancePanel.tsx)',
    schema: attendanceCreateSchema,
    payload: {
      employeeId: 'emp-1',
      date: '2026-07-05',
      checkIn: '2026-07-05T03:30:00.000Z',
      checkOut: null,
      status: 'present',
      isHalfDay: false,
      isWFH: false,
      notes: '',
    },
  },
  {
    name: 'attendance update (AttendancePanel.tsx)',
    schema: attendanceUpdateSchema,
    payload: {
      userId: 'emp-1',
      employeeId: 'emp-1',
      date: '2026-07-05',
      checkIn: '2026-07-05T03:30:00.000Z',
      checkOut: '2026-07-05T12:00:00.000Z',
      status: 'present',
      notes: 'Manual correction',
    },
  },
  {
    name: 'attendance punch-in (AttendanceCalendarPanel.tsx)',
    schema: punchInSchema,
    payload: { isWFH: false, latitude: 9.9312, longitude: 76.2673, address: 'Kochi' },
  },
  {
    name: 'hiring request create (ManagerHiringPanel.tsx)',
    schema: hiringRequestCreateSchema,
    payload: {
      departmentId: 'dept-1',
      designationId: 'desig-1',
      parentDesignationId: '',
      branchId: '',
      description: 'Need 2 counselors',
      count: 2,
    },
  },
  {
    name: 'hiring request status (HiringPanel.tsx)',
    schema: hiringRequestStatusSchema,
    payload: { status: 'approved', hrRemarks: 'Proceeding' },
  },
  {
    name: 'hiring candidate add (HiringPanel.tsx)',
    schema: candidateAddSchema,
    payload: {
      hiringRequestId: 'hr-1',
      name: 'Neha R',
      email: 'neha@example.com',
      phone: '9876500000',
      offerLetterUrl: '',
      hireImmediately: false,
    },
  },
  {
    name: 'hiring candidate status (HiringPanel.tsx)',
    schema: candidateStatusSchema,
    payload: {
      status: 'hired',
      appointmentLetterUrl: '/uploads/appt.pdf',
      joinDate: '2026-07-15',
      role: 'employee',
    },
  },
];

test('Client payload contract: all 20 real client form payloads pass their strict Zod schemas', () => {
  for (const { name, schema, payload } of CLIENT_CASES) {
    const res = schema.safeParse(payload);
    assert.equal(
      res.success,
      true,
      `Schema rejected real client payload for ${name}: ${JSON.stringify(res.success ? null : res.error.issues)}`
    );
  }
});

test('Client payload contract: .strict() still rejects unknown fields and bad money/auth values', () => {
  for (const { name, schema, payload } of CLIENT_CASES) {
    const res = schema.safeParse({ ...payload, __unexpectedField: true });
    assert.equal(res.success, false, `Schema for ${name} must reject unknown fields`);
  }
  assert.equal(walletTopUpSchema.safeParse({ amount: -100 }).success, false);
  assert.equal(authLoginSchema.safeParse({ email: 'not an email', password: 'x' }).success, false);
  assert.equal(authLoginSchema.safeParse({ email: 'bad<>id', password: 'x' }).success, false);
  assert.equal(authLoginSchema.safeParse({ email: 'IITSRPS0141', password: 'x' }).success, true);
});
