import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';

const MIN_JWT_SECRET_LENGTH = 16;

const WEAK_JWT_SECRETS = new Set([
  'secret',
  'refresh-secret',
  'changeme',
  'change-me',
  'password',
  'password123',
  'jwt_secret',
  'jwt-secret',
  'jwt_refresh_secret',
  'jwt-refresh-secret',
  'your-secret',
  'your-secret-key',
  'your_jwt_secret',
  'your-jwt-secret',
  'your-super-secret-jwt-key-change-this-in-production',
  'replace-with-a-strong-random-secret',
  'replace-with-a-strong-random-refresh-secret',
  'default',
  'default-secret',
  'supersecret',
  'supersecretkey',
  '1234567890123456',
  '0000000000000000',
  'test-secret-key!',
  'placeholder-secret',
]);

export const assertValidJwtSecret = (
  value: string | undefined,
  envName: string
): string => {
  const trimmed = (value ?? '').trim();
  if (!trimmed) {
    throw new Error(`${envName} environment variable is required and cannot be empty.`);
  }
  if (trimmed.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `${envName} must be at least ${MIN_JWT_SECRET_LENGTH} characters long.`
    );
  }
  if (
    WEAK_JWT_SECRETS.has(trimmed.toLowerCase()) ||
    new Set(trimmed).size < 4
  ) {
    throw new Error(
      `${envName} is too weak or uses a disallowed placeholder value. Provide a strong random secret.`
    );
  }
  return trimmed;
};

export const validateAuthSecrets = (): void => {
  assertValidJwtSecret(process.env.JWT_SECRET, 'JWT_SECRET');
  if (process.env.JWT_REFRESH_SECRET !== undefined && process.env.JWT_REFRESH_SECRET.trim() !== '') {
    assertValidJwtSecret(process.env.JWT_REFRESH_SECRET, 'JWT_REFRESH_SECRET');
  }
};

export const getJwtSecret = (): string => {
  return assertValidJwtSecret(process.env.JWT_SECRET, 'JWT_SECRET');
};

export const getJwtRefreshSecret = (): string => {
  if (process.env.JWT_REFRESH_SECRET !== undefined && process.env.JWT_REFRESH_SECRET.trim() !== '') {
    return assertValidJwtSecret(process.env.JWT_REFRESH_SECRET, 'JWT_REFRESH_SECRET');
  }
  // Domain-separated key derived from validated JWT_SECRET when JWT_REFRESH_SECRET is not set separately
  return crypto
    .createHmac('sha256', getJwtSecret())
    .update('jwt-refresh-token')
    .digest('hex');
};

export const generateToken = (id: string): string => {
  const secret = getJwtSecret();
  const options: SignOptions = {
    expiresIn: (process.env.JWT_EXPIRE || '7d') as SignOptions['expiresIn'],
  };
  return jwt.sign({ id }, secret, options);
};

export const generateRefreshToken = (id: string): string => {
  const secret = getJwtRefreshSecret();
  const options: SignOptions = {
    expiresIn: (process.env.JWT_REFRESH_EXPIRE || '30d') as SignOptions['expiresIn'],
  };
  return jwt.sign({ id }, secret, options);
};

export const verifyToken = (token: string): any => {
  const secret = getJwtSecret();
  return jwt.verify(token, secret);
};

export const verifyRefreshToken = (token: string): any => {
  const secret = getJwtRefreshSecret();
  return jwt.verify(token, secret);
};
