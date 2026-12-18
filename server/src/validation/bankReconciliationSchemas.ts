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
    sideOverride: z.enum(['detected', 'credit', 'debit']).optional().default('detected'),
    periodFrom: z.string().trim().max(40).optional(),
    periodTo: z.string().trim().max(40).optional(),
  })
  .strict();

export const manualLineBodySchema = z
  .object({
    bankAccountLabel: z.string().trim().min(1, 'Bank account label is required').max(120),
    txnDate: z.string().trim().min(1, 'Transaction date is required').max(40),
    direction: z.enum(['credit', 'debit']),
    amount: z.coerce.number().positive('Amount must be greater than 0'),
    reference: z.string().trim().max(120).optional().nullable(),
    description: z.string().trim().min(1, 'Description is required').max(500),
    remarks: z.string().trim().max(500).optional().nullable(),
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
