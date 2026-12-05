import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { logger } from '../utils/logger.js';

export interface ErrorResponse extends Error {
  statusCode?: number;
  status?: number;
  code?: string | number;
  type?: string;
  expose?: boolean;
  errors?: Array<{ field: string; message: string }>;
}

const SENSITIVE_PATTERNS = [
  /SELECT\s+.+\s+FROM/i,
  /INSERT\s+INTO/i,
  /UPDATE\s+.+\s+SET/i,
  /DELETE\s+FROM/i,
  /Invalid `prisma\./i,
  /PrismaClient/i,
  /\/Users\/|\/home\/|\/var\/|\/app\/|\/src\/|\/dist\/|[A-Z]:\\/i,
  /\bat\s+\S+\s+\(.*:\d+:\d+\)/,
  /postgres(ql)?:\/\//i,
];

function containsSensitiveDetail(msg: string): boolean {
  return SENSITIVE_PATTERNS.some((re) => re.test(msg));
}

export class AppError extends Error {
  statusCode: number;
  expose: boolean;
  errors?: Array<{ field: string; message: string }>;

  constructor(
    message: string,
    statusCode: number = 500,
    errors?: Array<{ field: string; message: string }>
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.expose = statusCode < 500;
    this.errors = errors;
  }
}

export const errorHandler = (
  err: ErrorResponse,
  req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const errorId = crypto.randomUUID();
  const isProd = process.env.NODE_ENV === 'production';

  let statusCode = err.statusCode || err.status || 500;
  let clientMessage = 'An unexpected error occurred';
  let validationErrors: Array<{ field: string; message: string }> | undefined;

  if (err instanceof ZodError) {
    statusCode = 400;
    clientMessage = 'Validation failed';
    validationErrors = err.issues.map((issue) => ({
      field: issue.path.join('.') || '_root',
      message: issue.message,
    }));
  } else if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && statusCode === 400)) {
    statusCode = 400;
    clientMessage = 'Invalid JSON payload';
  } else if (err.name === 'MulterError') {
    statusCode = 400;
    clientMessage =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds maximum allowed size'
        : 'File upload failed';
  } else if (err.code === 'P2002') {
    statusCode = 409;
    clientMessage = 'A record with these unique details already exists';
  } else if (err.code === 'P2025') {
    statusCode = 404;
    clientMessage = 'Requested resource was not found';
  } else if (err.code === 'P2003') {
    statusCode = 400;
    clientMessage = 'Invalid reference provided';
  } else if (err.name === 'PrismaClientValidationError') {
    statusCode = 400;
    clientMessage = 'Invalid request data';
  } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    statusCode = 401;
    clientMessage = 'Invalid or expired authentication token';
  } else if (statusCode >= 400 && statusCode < 500) {
    const rawMsg = typeof err.message === 'string' ? err.message : '';
    if (err.expose !== false && rawMsg && !containsSensitiveDetail(rawMsg)) {
      clientMessage = rawMsg;
    } else if (statusCode === 404) {
      clientMessage = 'Resource not found';
    } else if (statusCode === 401) {
      clientMessage = 'Authentication required';
    } else if (statusCode === 403) {
      clientMessage = 'Not authorized to perform this action';
    } else {
      clientMessage = 'Bad request';
    }
    if (Array.isArray(err.errors)) {
      validationErrors = err.errors;
    }
  } else {
    statusCode = 500;
    clientMessage = 'An unexpected error occurred';
  }

  // Always log full error details server-side via structured JSON logger
  logger.error('request_error', {
    errorId,
    requestId: (req as any).requestId,
    method: req.method,
    path: (req.originalUrl || req.url || '').split('?')[0],
    statusCode,
    name: err.name,
    code: err.code,
    message: err.message,
    stack: err.stack,
  });

  const payload: Record<string, unknown> = {
    success: false,
    message: isProd && statusCode >= 500 ? 'An unexpected error occurred' : clientMessage,
    errorId,
  };

  if (validationErrors && validationErrors.length > 0) {
    payload.errors = validationErrors;
  }

  res.status(statusCode).json(payload);
};

export const notFound = (req: Request, _res: Response, next: NextFunction): void => {
  const err = new AppError(`Route not found: ${req.method} ${req.path}`, 404);
  next(err);
};
