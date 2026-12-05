import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';

/**
 * Validates req.body against a Zod schema.
 * All schemas should use `.strict()` so unknown fields are rejected with HTTP 400.
 */
export function validateBody<T extends z.ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const input = req.body ?? {};
    const result = schema.safeParse(input);
    if (!result.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: result.error.issues.map((issue) => ({
          field: issue.path.join('.') || '_root',
          message: issue.message,
        })),
      });
      return;
    }
    req.body = result.data;
    next();
  };
}

export const emptyBodySchema = z.object({}).strict();
export const strictObj = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
