import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parsePagination, buildPaginationMeta } from '../dist/utils/pagination.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

test('Pagination: parsePagination defaults to page 1, limit 50 and caps limit at 200', () => {
  assert.deepEqual(parsePagination({}), { page: 1, limit: 50, skip: 0, take: 50 });
  assert.deepEqual(parsePagination({ page: '3', limit: '25' }), { page: 3, limit: 25, skip: 50, take: 25 });
  assert.deepEqual(parsePagination({ page: '2', limit: '9999' }), { page: 2, limit: 200, skip: 200, take: 200 });
  assert.deepEqual(parsePagination({ page: '-5', limit: '0' }), { page: 1, limit: 50, skip: 0, take: 50 });
  assert.deepEqual(parsePagination({ page: 'abc', limit: 'xyz' }), { page: 1, limit: 50, skip: 0, take: 50 });
});

test('Pagination: buildPaginationMeta computes totalPages accurately', () => {
  assert.deepEqual(buildPaginationMeta(0, 1, 50), { total: 0, page: 1, limit: 50, totalPages: 1 });
  assert.deepEqual(buildPaginationMeta(125, 2, 50), { total: 125, page: 2, limit: 50, totalPages: 3 });
  assert.deepEqual(buildPaginationMeta(200, 1, 200), { total: 200, page: 1, limit: 200, totalPages: 1 });
});

test('deploy.sh: enforces strict error handling, pg_dump backup, DROP/TRUNCATE guard, and migrate deploy only', () => {
  const script = fs.readFileSync(path.join(ROOT_DIR, 'deploy.sh'), 'utf8');
  assert.match(script, /set -euo pipefail/, 'Must fail fast with set -euo pipefail');
  assert.ok(!script.includes('--accept-data-loss'), 'Must not contain --accept-data-loss');
  assert.ok(!script.includes('migrate reset'), 'Must not contain migrate reset');
  assert.ok(!script.includes('--force-reset'), 'Must not contain --force-reset');
  assert.ok(!script.includes('prisma db push'), 'Must not use prisma db push');
  assert.match(script, /pg_dump/, 'Must take a pg_dump backup before migrations');
  assert.match(script, /prisma migrate deploy/, 'Must run prisma migrate deploy');
  assert.ok(
    script.indexOf('pg_dump') < script.indexOf('prisma migrate deploy'),
    'pg_dump backup must run before prisma migrate deploy'
  );
  assert.match(script, /DROP\|TRUNCATE/, 'Must abort if pending migrations contain DROP or TRUNCATE');
});

test('Migrations: baseline and additive index migrations contain zero DROP, TRUNCATE, or DELETE', () => {
  const baselineSql = fs.readFileSync(
    path.join(ROOT_DIR, 'server/prisma/migrations/00000000000000_baseline/migration.sql'),
    'utf8'
  );
  assert.ok(baselineSql.length > 1000, 'Baseline migration SQL must be non-empty');
  assert.ok(!/\b(DROP|TRUNCATE)\b/i.test(baselineSql), 'Baseline migration must not contain DROP or TRUNCATE');

  const indexSql = fs.readFileSync(
    path.join(ROOT_DIR, 'server/prisma/migrations/20261205000000_add_filter_join_indexes/migration.sql'),
    'utf8'
  );
  assert.match(indexSql, /CREATE INDEX IF NOT EXISTS/, 'Index migration must use CREATE INDEX IF NOT EXISTS');
  assert.ok(!/\b(DROP|TRUNCATE|DELETE)\b/i.test(indexSql), 'Index migration must be strictly additive');
});
