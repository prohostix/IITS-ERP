import prisma from '../lib/prisma.js';

const HR_ROLES = ['hr_admin', 'hr_sub_admin'];
// Roles that should never receive HR operational notifications even if
// their user record is assigned to a department whose type is 'hr'
// (for example, Reception placed under HR because Department Type has
// no front office option).
const NON_HR_ROLES_IN_HR_DEPT = ['front_office_admin', 'student', 'center_admin'];

export async function resolveHrRecipientIds(organizationId: string): Promise<string[]> {
  const hrUsers = await prisma.user.findMany({
    where: {
      organizationId,
      status: 'active',
      OR: [
        { role: { in: HR_ROLES } },
        {
          department: { type: 'hr' },
          role: { notIn: NON_HR_ROLES_IN_HR_DEPT },
        },
      ],
    },
    select: { id: true },
  });
  return hrUsers.map((u) => u.id);
}
