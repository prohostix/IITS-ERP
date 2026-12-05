/**
 * Dry-run script: lists existing empty / Rs 0 Loss-of-Pay payroll drafts
 * (especially for resigned staff or test accounts).
 * READ-ONLY: performs NO deletes or updates.
 *
 * Usage: npx tsx src/scripts/list-empty-payroll-drafts.ts [YYYY-MM]
 */
import dotenv from 'dotenv';
import { prisma } from '../config/database.js';
import { isTestAccount } from '../utils/testAccounts.js';

dotenv.config();

async function main() {
  const monthArg = process.argv[2];
  const where: Record<string, unknown> = {
    status: 'draft',
    OR: [
      { netSalary: { lte: 0 } },
      { remarks: { contains: 'No attendance recorded', mode: 'insensitive' } },
    ],
  };

  if (monthArg && /^\d{4}-\d{2}$/.test(monthArg)) {
    where.month = monthArg;
  }

  const drafts = await prisma.payroll.findMany({
    where,
    include: {
      user: {
        select: {
          id: true,
          userId: true,
          name: true,
          email: true,
          status: true,
          role: true,
        },
      },
    },
    orderBy: [{ month: 'desc' }, { createdAt: 'desc' }],
  });

  const summary = {
    dryRun: true,
    monthFilter: monthArg || 'ALL',
    totalEmptyDrafts: drafts.length,
    resignedStaffDrafts: 0,
    testAccountDrafts: 0,
    activeStaffDrafts: 0,
  };

  const rows = drafts.map((d) => {
    const isResigned = d.user?.status === 'resigned';
    const isTest = isTestAccount(d.user);
    if (isResigned) summary.resignedStaffDrafts += 1;
    else if (isTest) summary.testAccountDrafts += 1;
    else summary.activeStaffDrafts += 1;

    return {
      payrollId: d.id,
      month: d.month,
      employeeId: d.employeeId,
      employeeName: d.user?.name || 'Unknown',
      employeeEmail: d.user?.email || '',
      employeeStatus: d.user?.status || 'unknown',
      isTestAccount: isTest,
      grossSalary: d.grossSalary,
      netSalary: d.netSalary,
      remarks: d.remarks || '',
    };
  });

  console.log('=== Empty / Rs 0 LOP Payroll Drafts (DRY RUN — NO DELETES) ===');
  console.log(JSON.stringify(summary, null, 2));
  if (rows.length > 0) {
    console.table(
      rows.map((r) => ({
        payrollId: r.payrollId.slice(0, 8),
        month: r.month,
        name: r.employeeName,
        status: r.employeeStatus,
        isTest: r.isTestAccount,
        net: r.netSalary,
        remarks: r.remarks.slice(0, 50),
      }))
    );
  } else {
    console.log('No empty / Rs 0 LOP draft payrolls found.');
  }
}

main()
  .catch((err) => {
    console.error('Dry-run script failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
