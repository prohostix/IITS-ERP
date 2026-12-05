import { z } from 'zod';

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

export const nonEmptyStr = z.string().trim().min(1);
export const optStr = z.string().trim().nullable().optional();
export const optNullableStr = z.string().nullable().optional();
export const optId = z.string().trim().nullable().optional();
export const idStr = z.string().trim().min(1);
export const emailStr = z.string().trim().email();
export const optEmailStr = z.union([z.string().trim().email(), z.literal('')]).nullable().optional();
export const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM format');
export const numField = z.coerce.number().finite();
export const nonNegNum = z.coerce.number().finite().min(0);
export const posNum = z.coerce.number().finite().positive();
export const optNum = z.preprocess(emptyToUndefined, z.coerce.number().finite().nullable().optional());
export const optNonNegNum = z.preprocess(
  emptyToUndefined,
  z.coerce.number().finite().min(0).nullable().optional()
);
export const optBool = z
  .union([
    z.boolean(),
    z.enum(['true', 'false', '']).transform((v) => (v === '' ? undefined : v === 'true')),
  ])
  .nullable()
  .optional();
export const dateVal = z.union([z.string(), z.date()]).nullable().optional();
export const jsonVal = z.unknown().optional();
export const strArray = z.array(z.string()).nullable().optional();
export const strictEmpty = z.object({}).strict();
