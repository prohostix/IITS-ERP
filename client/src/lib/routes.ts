/**
 * Canonical kebab-case URL slugs and redirects from legacy snake_case / alias slugs.
 */
export const LEGACY_SLUG_REDIRECTS: Record<string, string> = {
  pay_slips: 'pay-slips',
  my_payslips: 'pay-slips',
  payslips: 'pay-slips',
  wallet_topups: 'wallet-topups',
  sub_departments: 'sub-departments',
  subdepartments: 'sub-departments',
  center_admissions: 'center-admissions',
  leave_requests: 'leave-requests',
  leave_approvals: 'leave-approvals',
  my_leaves: 'my-leaves',
  my_attendance: 'my-attendance',
  my_documents: 'my-documents',
  my_tada: 'my-tada',
  resigned_staff: 'resigned-staff',
  attendance_calendar: 'attendance-calendar',
  tada_management: 'tada-management',
  tada_approvals: 'tada-approvals',
  payroll_batches: 'payroll-batches',
  salary_config: 'salary-config',
  salary_approvals: 'salary-approvals',
  auth_fees: 'auth-fees',
  pending_payment: 'pending-payment',
  program_fees: 'program-fees',
  enrollments_finance: 'enrollments-finance',
  student_ledger: 'student-ledger',
  center_ledger: 'center-ledger',
  commission_university_report: 'commission-university-report',
  university_fee_report: 'university-fee-report',
  rereg_payment_report: 'rereg-payment-report',
  rereg_report: 'rereg-report',
  total_report: 'total-report',
  study_centers: 'study-centers',
  associated_centers: 'associated-centers',
  admission_sessions: 'admission-sessions',
  internal_marks: 'internal-marks',
  pending_verification: 'pending-verification',
  activity_report: 'activity-report',
  employee_performance: 'employee-performance',
  program_allocations: 'program-allocations',
  enrollment_drafts: 'enrollment-drafts',
  enrollment_review: 'enrollment-review',
  invite_links: 'invite-links',
  center_onboarding: 'center-onboarding',
  center_wallet: 'center-wallet',
  enroll_student: 'enroll-student',
  center_enrollments: 'center-enrollments',
  center_programs: 'center-programs',
  meeting_rooms: 'meeting-rooms',
  office_expenses: 'office-expenses',
  university_fees: 'university-fees',
  university_accounts_assignment: 'university-accounts-assignment',
  fee_structures: 'fee-structures',
  manager_hiring: 'manager-hiring',
  my_subdept: 'my-subdept',
  sales_admission_report: 'sales-admission-report',
  student_payment_log: 'student-payment-log',
  document_requirements: 'document-requirements',
  documents_pending: 'documents-pending',
  academic_details_missing: 'academic-details-missing',
};

export function toCanonicalSlug(rawSlug: string): string {
  const cleaned = (rawSlug || '').replace(/^\/+|\/+$/g, '').trim();
  if (!cleaned) return 'dashboard';
  if (LEGACY_SLUG_REDIRECTS[cleaned]) {
    return LEGACY_SLUG_REDIRECTS[cleaned];
  }
  return cleaned.includes('_') ? cleaned.replace(/_/g, '-') : cleaned;
}
