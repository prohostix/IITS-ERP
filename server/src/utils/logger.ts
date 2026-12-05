import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';

const SENSITIVE_KEY_RE =
  /^(authorization|cookie|set-cookie|password|passwd|newpassword|currentpassword|secret|jwt[_-]?secret|token|accesstoken|refreshtoken|csrftoken|x-csrf-token|api[_-]?key|card|cardnumber|cvv|cvc|pan|pannumber|bank|bankname|bankaccount|accountnumber|ifsc|ifsccode|iban|routingnumber|aadhaar|aadhaarnumber)$/i;

const SENSITIVE_SUBSTR_RE = /(password|secret|token|cookie|authorization|card|cvv|accountnumber|ifsc)/i;

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    if (/^Bearer\s+\S+/i.test(value)) return 'Bearer [REDACTED]';
    if (/postgres(ql)?:\/\/\S+/i.test(value)) return '[REDACTED_DB_URL]';
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k) || SENSITIVE_SUBSTR_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }

  return value;
}

type LogLevel = 'info' | 'warn' | 'error';

function emit(level: LogLevel, msg: string, meta?: Record<string, unknown>): void {
  const entry = {
    level,
    time: new Date().toISOString(),
    msg,
    ...(meta ? (redactValue(meta) as Record<string, unknown>) : {}),
  };
  const line = `${JSON.stringify(entry)}\n`;
  if (level === 'error') {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

export const logger = {
  info: (msg: string, meta?: Record<string, unknown>) => emit('info', msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => emit('warn', msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => emit('error', msg, meta),
};

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' && incomingId.trim().length > 0 && incomingId.length <= 128
      ? incomingId.trim()
      : crypto.randomUUID();

  (req as any).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startNs = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const pathOnly = (req.originalUrl || req.url || '').split('?')[0];
    logger.info('http_request', {
      requestId,
      method: req.method,
      path: pathOnly,
      status: res.statusCode,
      durationMs: Number(durationMs.toFixed(2)),
    });
  });

  next();
}
