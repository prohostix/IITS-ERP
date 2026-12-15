import { z } from 'zod';

const ERP_TYPE_VALUES = [
  'wallet_topup',
  'student_receipt',
  'invoice_payment',
  'university_fee',
  'expense_reimbursement',
] as const;

export const importBodySchema = z
  .object({
    bankAccountLabel: z.string().trim().min(1, 'Bank account label is required').max(120),
    dryRun: z.enum(['true', 'false']).optional(),
    periodFrom: z.string().trim().max(40).optional(),
    periodTo: z.string().trim().max(40).optional(),
  })
  .strict();

export const matchBodySchema = z
  .object({
    erpType: z.enum(ERP_TYPE_VALUES),
    erpId: z.string().trim().min(1, 'ERP record ID is required').max(120),
    remarks: z.string().trim().max(500).optional(),
    confirmAmountMismatch: z.boolean().optional().default(false),
  })
  .strict();

export const remarksBodySchema = z
  .object({
    remarks: z.string().trim().max(500).optional(),
  })
  .strict();

export const allocationCreateSchema = z
  .object({
    erpType: z.enum(ERP_TYPE_VALUES),
    erpId: z.string().trim().min(1, 'ERP record ID is required').max(120),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const closeWithDifferenceSchema = z
  .object({
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
  })
  .strict();
