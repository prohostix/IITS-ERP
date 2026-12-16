import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-meeting-room-booking-32chars';

const { default: prisma } = await import('../dist/lib/prisma.js');
const { default: frontOfficeRoutes } = await import('../dist/routes/frontOfficeRoutes.js');
const { BLOCKING_BOOKING_STATUSES, findRoomBookingConflict } = await import('../dist/controllers/frontOfficeController.js');

const ORG_A = 'org-a-rooms';
const ORG_B = 'org-b-rooms';

const USERS = {
  frontOfficeA: { id: 'u-fo-a', name: 'Front Desk A', email: 'fo@orga.test', role: 'front_office_admin', status: 'active', organizationId: ORG_A },
  orgAdminA: { id: 'u-org-a', name: 'Org Admin A', email: 'admin@orga.test', role: 'org_admin', status: 'active', organizationId: ORG_A },
  ceoA: { id: 'u-ceo-a', name: 'CEO A', email: 'ceo@orga.test', role: 'ceo', status: 'active', organizationId: ORG_A },
  hrAdminA: { id: 'u-hr-a', name: 'HR Admin A', email: 'hr@orga.test', role: 'hr_admin', status: 'active', organizationId: ORG_A },
  staffOneA: { id: 'u-staff-1', name: 'Staff One', email: 's1@orga.test', role: 'employee', status: 'active', organizationId: ORG_A },
  staffTwoA: { id: 'u-staff-2', name: 'Staff Two', email: 's2@orga.test', role: 'sales', status: 'active', organizationId: ORG_A },
  centerA: { id: 'u-center-a', name: 'Center Login', email: 'center@orga.test', role: 'center_admin', status: 'active', organizationId: ORG_A },
  univA: { id: 'u-univ-a', name: 'University Partner', email: 'univ@orga.test', role: 'university_admin', status: 'active', organizationId: ORG_A },
  frontOfficeB: { id: 'u-fo-b', name: 'Front Desk B', email: 'fo@orgb.test', role: 'front_office_admin', status: 'active', organizationId: ORG_B },
};

const allUsers = Object.values(USERS);

function isoOffsetDays(days) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function tokenFor(user) {
  return jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

test('Meeting room self-service: availability, request rules, clash re-check, decline reason, role guards, org isolation', async () => {
  const rooms = [
    { id: 'room-a1', organizationId: ORG_A, name: 'Boardroom Alpha', code: 'BR-1', floor: '2nd', capacity: 12, amenities: ['TV'], status: 'active', description: null },
    { id: 'room-a2', organizationId: ORG_A, name: 'Huddle Maint', code: 'HM-2', floor: '2nd', capacity: 4, amenities: [], status: 'maintenance', description: null },
    { id: 'room-b1', organizationId: ORG_B, name: 'Org B Room', code: 'OB-1', floor: '1st', capacity: 8, amenities: [], status: 'active', description: null },
  ];
  const bookings = [];
  const notifications = [];
  let seq = 1;

  const hydrate = (b) => ({
    ...b,
    room: rooms.find((r) => r.id === b.roomId) || null,
    user: allUsers.find((u) => u.id === b.userId) || null,
    bookedBy: b.bookedById ? allUsers.find((u) => u.id === b.bookedById) || null : null,
    decidedBy: b.decidedById ? allUsers.find((u) => u.id === b.decidedById) || null : null,
  });

  const orig = {
    userFindUnique: prisma.user.findUnique,
    userFindMany: prisma.user.findMany,
    roomFindMany: prisma.meetingRoom.findMany,
    roomFindFirst: prisma.meetingRoom.findFirst,
    bookingFindMany: prisma.roomBooking.findMany,
    bookingFindFirst: prisma.roomBooking.findFirst,
    bookingCreate: prisma.roomBooking.create,
    bookingUpdate: prisma.roomBooking.update,
    notifCreate: prisma.notification.create,
  };

  prisma.user.findUnique = async ({ where }) => allUsers.find((u) => u.id === where.id) || null;
  prisma.user.findMany = async ({ where }) =>
    allUsers.filter((u) => {
      if (where?.organizationId && u.organizationId !== where.organizationId) return false;
      if (where?.status && u.status !== where.status) return false;
      if (where?.role?.in && !where.role.in.includes(u.role)) return false;
      return true;
    });
  prisma.meetingRoom.findMany = async ({ where }) =>
    rooms.filter((r) => (!where?.organizationId || r.organizationId === where.organizationId));
  prisma.meetingRoom.findFirst = async ({ where }) =>
    rooms.find((r) => r.id === where.id && (!where.organizationId || r.organizationId === where.organizationId)) || null;
  prisma.roomBooking.findMany = async ({ where }) =>
    bookings
      .filter((b) => {
        if (where?.organizationId && b.organizationId !== where.organizationId) return false;
        if (where?.roomId && b.roomId !== where.roomId) return false;
        if (where?.userId && b.userId !== where.userId) return false;
        if (where?.id?.not && b.id === where.id.not) return false;
        if (typeof where?.status === 'string' && b.status !== where.status) return false;
        if (where?.status?.in && !where.status.in.includes(b.status)) return false;
        if (where?.status?.not && b.status === where.status.not) return false;
        if (where?.date?.gte && new Date(b.date) < new Date(where.date.gte)) return false;
        if (where?.date?.lte && new Date(b.date) > new Date(where.date.lte)) return false;
        return true;
      })
      .map(hydrate);
  prisma.roomBooking.findFirst = async ({ where }) => {
    const found = bookings.find(
      (b) => b.id === where.id && (!where.organizationId || b.organizationId === where.organizationId)
    );
    return found ? hydrate(found) : null;
  };
  prisma.roomBooking.create = async ({ data }) => {
    const row = { id: `bk-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...data };
    bookings.push(row);
    return hydrate(row);
  };
  prisma.roomBooking.update = async ({ where, data }) => {
    const target = bookings.find((b) => b.id === where.id);
    assert.ok(target);
    Object.assign(target, data, { updatedAt: new Date() });
    return hydrate(target);
  };
  prisma.notification.create = async ({ data }) => {
    notifications.push(data);
    return data;
  };
  const origTx = prisma.$transaction;
  prisma.$transaction = async (fn) =>
    fn({
      roomBooking: prisma.roomBooking,
      meetingRoom: prisma.meetingRoom,
    });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/front-office', frontOfficeRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/front-office`;

  const req = async (method, urlPath, user, body) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: { Authorization: `Bearer ${tokenFor(user)}`, 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  };

  try {
    const tomorrow = isoOffsetDays(1);
    const day31 = isoOffsetDays(31);
    const yesterday = isoOffsetDays(-1);

    // 1. Staff request ignores spoofed hostId/userId/status and forces pending + own userId
    const created = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-a1',
      title: 'Admissions Sync',
      date: tomorrow,
      startTime: '10:00',
      endTime: '11:00',
      attendeesCount: 5,
      hostId: USERS.ceoA.id,
      userId: USERS.ceoA.id,
      status: 'confirmed',
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.userId, USERS.staffOneA.id);
    assert.equal(created.json.data.status, 'pending');
    assert.equal(created.json.data.decidedById, null);
    assert.equal(created.json.data.decisionNote, null);
    const bk1Id = created.json.data.id;

    // 2. Overlapping request while first is still pending IS ALLOWED (201) — pending never blocks a room
    const overlapPending = await req('POST', '/bookings/request', USERS.staffTwoA, {
      roomId: 'room-a1',
      title: 'Overlapping Call',
      date: tomorrow,
      startTime: '10:30',
      endTime: '11:30',
    });
    assert.equal(overlapPending.status, 201);
    assert.equal(overlapPending.json.data.status, 'pending');

    // 3. Out-of-hours, < 30 min, past date, 31 days ahead, and maintenance room rejected (400)
    const earlyReq = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-a1', title: 'Early', date: tomorrow, startTime: '08:00', endTime: '09:30',
    });
    assert.equal(earlyReq.status, 400);

    const lateReq = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-a1', title: 'Late', date: tomorrow, startTime: '17:30', endTime: '18:30',
    });
    assert.equal(lateReq.status, 400);

    const shortReq = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-a1', title: 'Short', date: tomorrow, startTime: '14:00', endTime: '14:15',
    });
    assert.equal(shortReq.status, 400);

    const pastReq = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-a1', title: 'Past', date: yesterday, startTime: '14:00', endTime: '15:00',
    });
    assert.equal(pastReq.status, 400);

    const farReq = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-a1', title: 'Too Far', date: day31, startTime: '14:00', endTime: '15:00',
    });
    assert.equal(farReq.status, 400);

    const maintReq = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-a2', title: 'Maint', date: tomorrow, startTime: '14:00', endTime: '15:00',
    });
    assert.equal(maintReq.status, 400);

    // 4. Centre & university partner logins excluded (403)
    for (const ext of [USERS.centerA, USERS.univA]) {
      const extReq = await req('POST', '/bookings/request', ext, {
        roomId: 'room-a1', title: 'Ext', date: tomorrow, startTime: '14:00', endTime: '15:00',
      });
      assert.equal(extReq.status, 403);
      const extAvail = await req('GET', `/rooms/availability?from=${tomorrow}&to=${tomorrow}`, ext);
      assert.equal(extAvail.status, 403);
    }

    // 5. HR admin reads queue (200) — both overlapping pending requests are in queue — but cannot approve or decline (403)
    const hrQueue = await req('GET', '/bookings?status=pending', USERS.hrAdminA);
    assert.equal(hrQueue.status, 200);
    assert.equal(hrQueue.json.data.length, 2);

    const hrApprove = await req('PATCH', `/bookings/${bk1Id}/approve`, USERS.hrAdminA, {});
    assert.equal(hrApprove.status, 403);
    const hrDecline = await req('PATCH', `/bookings/${bk1Id}/decline`, USERS.hrAdminA, { reason: 'Not allowed' });
    assert.equal(hrDecline.status, 403);

    // 6. Decline without reason (< 5 chars) rejected (400), valid decline succeeds
    const shortDecline = await req('PATCH', `/bookings/${bk1Id}/decline`, USERS.frontOfficeA, { reason: 'No' });
    assert.equal(shortDecline.status, 400);

    const validDecline = await req('PATCH', `/bookings/${bk1Id}/decline`, USERS.frontOfficeA, {
      reason: 'Reserved for external audit team',
    });
    assert.equal(validDecline.status, 200);
    assert.equal(validDecline.json.data.status, 'rejected');
    assert.equal(validDecline.json.data.decidedById, USERS.frontOfficeA.id);
    assert.equal(validDecline.json.data.decisionNote, 'Reserved for external audit team');

    // 7. Approval re-checks a clash against confirmed booking
    const req2 = await req('POST', '/bookings/request', USERS.staffTwoA, {
      roomId: 'room-a1', title: 'Review Meeting', date: tomorrow, startTime: '15:00', endTime: '16:00',
    });
    assert.equal(req2.status, 201);
    const bk2Id = req2.json.data.id;

    // Simulate a confirmed booking inserted in the same slot
    bookings.push({
      id: 'bk-direct-confirmed',
      organizationId: ORG_A,
      roomId: 'room-a1',
      userId: USERS.ceoA.id,
      bookedById: USERS.frontOfficeA.id,
      title: 'Executive Briefing',
      date: new Date(`${tomorrow}T00:00:00`),
      startTime: '15:30',
      endTime: '16:30',
      status: 'confirmed',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const clashApprove = await req('PATCH', `/bookings/${bk2Id}/approve`, USERS.frontOfficeA, {});
    assert.equal(clashApprove.status, 409);
    assert.match(clashApprove.json.message, /Cannot approve:.*Executive Briefing/i);

    // 8. Org isolation: Org A availability only shows Org A rooms, cannot request Org B room or approve Org B booking
    const availA = await req('GET', `/rooms/availability?from=${tomorrow}&to=${tomorrow}`, USERS.staffOneA);
    assert.equal(availA.status, 200);
    assert.ok(availA.json.data.rooms.every((r) => r.id !== 'room-b1'));
    // Availability endpoint must only return blocking (confirmed / in_progress) bookings, never pending/rejected
    assert.ok(availA.json.data.bookings.every((b) => BLOCKING_BOOKING_STATUSES.includes(b.status)));

    const crossRoomReq = await req('POST', '/bookings/request', USERS.staffOneA, {
      roomId: 'room-b1', title: 'Cross Org', date: tomorrow, startTime: '11:00', endTime: '12:00',
    });
    assert.equal(crossRoomReq.status, 404);

    const crossApprove = await req('PATCH', `/bookings/${bk2Id}/approve`, USERS.frontOfficeB, {});
    assert.equal(crossApprove.status, 404);

    // 9. Cancel: staff cannot cancel another's booking (403); can cancel own (200)
    const cancelOther = await req('PATCH', `/bookings/${bk2Id}/cancel`, USERS.staffOneA, {});
    assert.equal(cancelOther.status, 403);

    const cancelOwn = await req('PATCH', `/bookings/${bk2Id}/cancel`, USERS.staffTwoA, {});
    assert.equal(cancelOwn.status, 200);
    assert.equal(cancelOwn.json.data.status, 'cancelled');
  } finally {
    server.close();
    prisma.user.findUnique = orig.userFindUnique;
    prisma.user.findMany = orig.userFindMany;
    prisma.meetingRoom.findMany = orig.roomFindMany;
    prisma.meetingRoom.findFirst = orig.roomFindFirst;
    prisma.roomBooking.findMany = orig.bookingFindMany;
    prisma.roomBooking.findFirst = orig.bookingFindFirst;
    prisma.roomBooking.create = orig.bookingCreate;
    prisma.roomBooking.update = orig.bookingUpdate;
    prisma.notification.create = orig.notifCreate;
    prisma.$transaction = origTx;
  }
});

test('findRoomBookingConflict: only confirmed and in_progress block (pending, declined/rejected, completed, cancelled, and self-exclusion never conflict)', async () => {
  assert.deepEqual(BLOCKING_BOOKING_STATUSES, ['confirmed', 'in_progress']);

  const day = isoOffsetDays(2);
  const stored = [
    { id: 'b-pending', organizationId: ORG_A, roomId: 'r-1', date: new Date(`${day}T00:00:00`), startTime: '10:00', endTime: '11:00', status: 'pending', title: 'Pending Req', user: { name: 'A' } },
    { id: 'b-declined', organizationId: ORG_A, roomId: 'r-1', date: new Date(`${day}T00:00:00`), startTime: '11:00', endTime: '12:00', status: 'rejected', title: 'Declined Req', user: { name: 'B' } },
    { id: 'b-completed', organizationId: ORG_A, roomId: 'r-1', date: new Date(`${day}T00:00:00`), startTime: '12:00', endTime: '13:00', status: 'completed', title: 'Done Meeting', user: { name: 'C' } },
    { id: 'b-confirmed', organizationId: ORG_A, roomId: 'r-1', date: new Date(`${day}T00:00:00`), startTime: '14:00', endTime: '15:00', status: 'confirmed', title: 'Confirmed Meeting', user: { name: 'D' } },
  ];

  const fakeDb = {
    roomBooking: {
      findMany: async ({ where }) =>
        stored.filter((b) => {
          if (where.organizationId && b.organizationId !== where.organizationId) return false;
          if (where.roomId && b.roomId !== where.roomId) return false;
          if (where.status?.in && !where.status.in.includes(b.status)) return false;
          if (where.id?.not && b.id === where.id.not) return false;
          return true;
        }),
    },
  };

  // Pending slot -> NO conflict
  assert.equal(
    await findRoomBookingConflict({ organizationId: ORG_A, roomId: 'r-1', date: day, startMinutes: 10 * 60, endMinutes: 11 * 60, db: fakeDb }),
    null
  );
  // Declined (rejected) slot -> NO conflict
  assert.equal(
    await findRoomBookingConflict({ organizationId: ORG_A, roomId: 'r-1', date: day, startMinutes: 11 * 60, endMinutes: 12 * 60, db: fakeDb }),
    null
  );
  // Completed slot -> NO conflict
  assert.equal(
    await findRoomBookingConflict({ organizationId: ORG_A, roomId: 'r-1', date: day, startMinutes: 12 * 60, endMinutes: 13 * 60, db: fakeDb }),
    null
  );
  // Confirmed slot -> CONFLICT
  const hit = await findRoomBookingConflict({ organizationId: ORG_A, roomId: 'r-1', date: day, startMinutes: 14 * 60 + 30, endMinutes: 15 * 60 + 30, db: fakeDb });
  assert.equal(hit?.id, 'b-confirmed');
  // Self-exclusion on confirmed slot -> NO conflict
  assert.equal(
    await findRoomBookingConflict({ organizationId: ORG_A, roomId: 'r-1', date: day, startMinutes: 14 * 60, endMinutes: 15 * 60, excludeBookingId: 'b-confirmed', db: fakeDb }),
    null
  );
});

test('Migration 20261215100000_add_room_booking_approval_fields is strictly additive', () => {
  const sql = fs.readFileSync(
    path.resolve('prisma/migrations/20261215100000_add_room_booking_approval_fields/migration.sql'),
    'utf8'
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "decidedById"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "decidedAt"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "decisionNote"/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "RoomBooking_roomId_date_status_idx"/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|INSERT|UPDATE\s+"|DELETE\s+FROM)\b/i);
});
