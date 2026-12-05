import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';

const WEAK_SECRETS = new Set([
  'secret',
  'refresh-secret',
  'changeme',
  'password',
  'jwt-secret',
  'your-secret-key',
  'your_jwt_secret',
  'default',
  '123456',
]);

function validateSecret(value: string | undefined, name: string): string {
  const trimmed = (value || '').trim();
  const isProd = process.env.NODE_ENV === 'production';
  const minLen = isProd ? 32 : 16;

  if (!trimmed) {
    throw new Error(`${name} environment variable is required and cannot be empty.`);
  }
  if (WEAK_SECRETS.has(trimmed.toLowerCase())) {
    throw new Error(`${name} uses a weak/default placeholder value. Set a strong random secret.`);
  }
  if (trimmed.length < minLen) {
    throw new Error(`${name} must be at least ${minLen} characters long${isProd ? ' in production' : ''}.`);
  }
  return trimmed;
}

export function getJwtSecret(): string {
  return validateSecret(process.env.JWT_SECRET, 'JWT_SECRET');
}

export function assertJwtConfig(): void {
  getJwtSecret();
  if (process.env.NODE_ENV === 'production' && process.env.JWT_REFRESH_SECRET) {
    validateSecret(process.env.JWT_REFRESH_SECRET, 'JWT_REFRESH_SECRET');
  }
}

export const ACCESS_TOKEN_EXPIRE = process.env.JWT_EXPIRE || '1h';
export const REFRESH_TOKEN_TTL_DAYS = Number(process.env.JWT_REFRESH_TTL_DAYS || '30') || 30;

export const generateToken = (id: string): string => {
  const secret = getJwtSecret();
  const options: SignOptions = {
    expiresIn: (process.env.JWT_EXPIRE || '1h') as SignOptions['expiresIn'],
  };
  return jwt.sign({ id }, secret, options);
};

export const verifyToken = (token: string): { id: string; iat?: number; exp?: number } => {
  const secret = getJwtSecret();
  return jwt.verify(token, secret) as { id: string; iat?: number; exp?: number };
};

export const generateOpaqueRefreshToken = (): string => {
  return crypto.randomBytes(48).toString('base64url');
};

export const hashRefreshToken = (rawToken: string): string => {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
};

export const generateCsrfToken = (): string => {
  return crypto.randomBytes(32).toString('hex');
};
