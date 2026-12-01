// @ts-nocheck
import cron from 'node-cron';
import prisma from '../lib/prisma.js';
import { startEscalationCron } from './escalationService.js';

export const startAllCronJobs = () => {
  startInviteExpiryCron();
  startEscalationCron();
  startAutoPunchOutCron();
  console.log('✅ All cron jobs started');
};

const startInviteExpiryCron = () => {
  cron.schedule('0 1 * * *', async () => {
    console.log('🔄 Running invite token expiry check...');
    try {
      const result = await prisma.studyCenterInvite.updateMany({
        where: {
          status: 'pending' as any,
          expiresAt: { lt: new Date() }
        },
        data: { status: 'expired' as any }
      });
      console.log(`✅ Expired ${result.count} invite tokens`);
    } catch (error) {
      console.error('❌ Invite expiry cron error:', error);
    }
  });
};

const startAutoPunchOutCron = () => {
  // Run at 00:01 AM IST (18:31 UTC) every day
  cron.schedule('31 18 * * *', async () => {
    console.log('🔄 Running auto punch out check for previous IST day...');
    try {
      const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
      const todayIstUtcMidnight = new Date(
        Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), 0, 0, 0, 0)
      );

      const activeAttendances = await prisma.attendance.findMany({
        where: {
          checkOut: null,
          checkIn: { not: null },
          // Only auto punch out records strictly before today (IST)
          date: { lt: todayIstUtcMidnight },
        },
      });

      console.log(`Found ${activeAttendances.length} users needing auto punch out.`);

      for (const record of activeAttendances) {
        if (!record.checkIn) continue;

        // Resolve IST calendar date of record.date, then set checkOut to 23:59:00 IST (18:29:00 UTC) of that same day
        const d = new Date(record.date);
        const adj =
          d.getUTCHours() === 18 && d.getUTCMinutes() === 30
            ? new Date(d.getTime() + 5.5 * 60 * 60 * 1000)
            : d;
        const checkOutTime = new Date(
          Date.UTC(adj.getUTCFullYear(), adj.getUTCMonth(), adj.getUTCDate(), 18, 29, 0, 0)
        );

        const start = record.checkIn.getTime();
        const end = checkOutTime.getTime();
        const workingHours = Math.max(0, (end - start) / (1000 * 60 * 60));

        await prisma.attendance.update({
          where: { id: record.id },
          data: {
            checkOut: checkOutTime,
            workingHours: Number(workingHours.toFixed(2)),
            checkOutLocation: { systemAutoPunchOut: true, time: new Date() },
            ...(record.notes ? {} : { notes: 'Auto punch-out at 23:59 IST (missed punch-out)' }),
          },
        });
      }
      if (activeAttendances.length > 0) {
        console.log(`✅ Auto punched out ${activeAttendances.length} users at 23:59 IST`);
      }
    } catch (error) {
      console.error('❌ Auto punch out cron error:', error);
    }
  });
};
