/**
 * Read-only report: counts active non-global staff per role who have NO resolvable
 * branch (direct branchId, managedBranch, designationRef.branchId, or department->branch)
 * and isMainOffice = false.
 *
 * Outputs ONLY role names and counts — never names, emails, IDs, or personal data.
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf8');
    const line = raw.split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
    if (line) {
      return line.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
    }
  }
  throw new Error('DATABASE_URL not set in environment or .env');
}

async function main() {
  const dbUrl = loadDatabaseUrl();
  const pool = new pg.Pool({ connectionString: dbUrl });
  const client = await pool.connect();

  try {
    await client.query('BEGIN TRANSACTION READ ONLY');

    const colCheck = await client.query(`
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'User'
        AND column_name = 'isMainOffice'
    `);
    const hasMarkerColumn = colCheck.rowCount > 0;
    const markerFilter = hasMarkerColumn ? 'AND u."isMainOffice" = false' : '';

    const { rows } = await client.query(`
      SELECT
        u.role::text AS role,
        COUNT(*)::int AS candidate_count
      FROM "User" u
      LEFT JOIN "Designation" d ON d.id = u."designationId"
      LEFT JOIN "SubDepartment" sd ON sd.id = u."subDepartmentId"
      WHERE u.status = 'active'
        AND u.role::text NOT IN (
          'superadmin',
          'org_admin',
          'ceo',
          'general_manager',
          'project_manager',
          'student',
          'center_admin',
          'branch_manager'
        )
        ${markerFilter}
        AND u."branchId" IS NULL
        AND d."branchId" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "Branch" b WHERE b."branchManagerId" = u.id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM "Branch" b
          WHERE b."organizationId" = u."organizationId"
            AND (
              b."salesDeptId" = COALESCE(u."departmentId", sd."parentDeptId", d."departmentId")
              OR b."operationsDeptId" = COALESCE(u."departmentId", sd."parentDeptId", d."departmentId")
              OR EXISTS (
                SELECT 1
                FROM "_BranchAdditionalDepts" bad
                WHERE bad."A" = b.id
                  AND bad."B" = COALESCE(u."departmentId", sd."parentDeptId", d."departmentId")
              )
            )
        )
      GROUP BY u.role::text
      ORDER BY candidate_count DESC, u.role::text ASC
    `);

    await client.query('COMMIT');

    const total = rows.reduce((sum, r) => sum + Number(r.candidate_count), 0);
    console.log(JSON.stringify({
      hasIsMainOfficeColumn: hasMarkerColumn,
      totalCandidates: total,
      byRole: rows,
    }, null, 2));
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Report failed:', err.message);
  process.exit(1);
});
