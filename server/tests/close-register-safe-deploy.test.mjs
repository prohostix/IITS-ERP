import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

import authRoutes from '../dist/routes/authRoutes.js';
import { notFound } from '../dist/middleware/errorHandler.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('POST /api/v1/auth/register returns 404 (unauthenticated open registration removed)', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', authRoutes);
  app.use(notFound);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Fake Admin',
        email: 'attacker@example.com',
        password: 'Password123!',
        role: 'superadmin',
      }),
    });
    assert.equal(res.status, 404, 'Unauthenticated POST /api/v1/auth/register must return 404');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('publicRoutes.ts (invite-link registration), userRoutes.ts (createUser), and safe deploy.sh remain intact', () => {
  const publicRoutes = fs.readFileSync(path.join(ROOT_DIR, 'server/src/routes/publicRoutes.ts'), 'utf8');
  assert.ok(publicRoutes.includes('publicRegister'), 'publicRoutes.ts must preserve invite-link publicRegister');

  const userRoutes = fs.readFileSync(path.join(ROOT_DIR, 'server/src/routes/userRoutes.ts'), 'utf8');
  assert.ok(userRoutes.includes('createUser'), 'userRoutes.ts must preserve admin createUser');

  const deploySh = fs.readFileSync(path.join(ROOT_DIR, 'deploy.sh'), 'utf8');
  assert.ok(deploySh.includes('set -euo pipefail'), 'deploy.sh must fail immediately on error');
  assert.ok(deploySh.includes('npx prisma migrate deploy'), 'deploy.sh must use npx prisma migrate deploy');
  assert.ok(!deploySh.includes('--accept-data-loss'), 'deploy.sh must not use --accept-data-loss');
  assert.ok(!deploySh.includes('prisma db push'), 'deploy.sh must not use prisma db push');
});
