import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// Strict role checks for meeting room self-service & approvals
export const ROOM_APPROVER_ROLES = new Set(['front_office_admin', 'org_admin', 'ceo']);
export const EXCLUDED_ROOM_REQUEST_ROLES = new Set(['center_admin', 'university_admin', 'student']);

export const requireRoomApproverRole = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const role = String(req.user?.role || '');
  if (!ROOM_APPROVER_ROLES.has(role)) {
    res.status(403).json({
      success: false,
      message: 'Only Front Office Admin, Org Admin, or CEO can approve or decline room bookings',
    });
    return;
  }
  next();
};

export const requireInternalStaffForRooms = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const role = String(req.user?.role || '');
  if (!role || EXCLUDED_ROOM_REQUEST_ROLES.has(role)) {
    res.status(403).json({
      success: false,
      message: 'Meeting room requests are restricted to internal staff members',
    });
    return;
  }
  next();
};

const BUSINESS_START_MINUTES = 9 * 60; // 09:00
const BUSINESS_END_MINUTES = 18 * 60; // 18:00
const MIN_BOOKING_DURATION_MINUTES = 30;
const MAX_ADVANCE_BOOKING_DAYS = 30;
export const BLOCKING_BOOKING_STATUSES = ['confirmed', 'in_progress'];

function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = String(hhmm || '').split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
}

function getDayBounds(dateInput: Date | string): { startOfDay: Date; endOfDay: Date; targetDate: Date } {
  const targetDate = typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())
    ? new Date(`${dateInput.trim()}T00:00:00`)
    : new Date(dateInput);
  const startOfDay = new Date(targetDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(targetDate);
  endOfDay.setHours(23, 59, 59, 999);
  return { startOfDay, endOfDay, targetDate };
}

export async function findRoomBookingConflict(params: {
  organizationId: string;
  roomId: string;
  date: Date | string;
  startMinutes: number;
  endMinutes: number;
  excludeBookingId?: string;
  statuses?: string[];
  db?: any;
}) {
  const client = params.db || prisma;
  const { startOfDay, endOfDay } = getDayBounds(params.date);
  const where: any = {
    organizationId: params.organizationId,
    roomId: params.roomId,
    status: { in: params.statuses || BLOCKING_BOOKING_STATUSES },
    date: { gte: startOfDay, lte: endOfDay },
  };
  if (params.excludeBookingId) {
    where.id = { not: params.excludeBookingId };
  }

  const existingBookings = await client.roomBooking.findMany({
    where,
    include: {
      user: { select: { name: true } },
    },
  });

  for (const b of existingBookings) {
    const existingStart = timeToMinutes(b.startTime);
    const existingEnd = timeToMinutes(b.endTime);
    if (params.startMinutes < existingEnd && params.endMinutes > existingStart) {
      return b;
    }
  }
  return null;
}

const BOOKING_FULL_INCLUDE = {
  room: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      designation: true,
      avatar: true,
      department: { select: { id: true, name: true } },
    },
  },
  bookedBy: {
    select: { id: true, name: true, email: true, role: true },
  },
  decidedBy: {
    select: { id: true, name: true, role: true },
  },
} as const;

// Roles that can never be a visitor host or an office host picker entry:
// students and superadmins never host visitors, and a study-centre login
// (center_admin) is a centre's account, not a person sitting in the office.
const INVALID_HOST_ROLES = ['student', 'superadmin', 'center_admin'];

// Same rule as the office-hosts picker, applied to a host id coming from a request.
const isValidOfficeHost = async (userId: string, organizationId: string | null) => {
  if (!organizationId) return false;
  const host = await prisma.user.findFirst({
    where: {
      id: userId,
      organizationId,
      status: 'active',
      role: { notIn: INVALID_HOST_ROLES },
    },
    select: { id: true },
  });
  return !!host;
};

// Helper to parse time strings like "10:30", "10:30 AM", "14:00" into minutes from midnight
function timeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const clean = timeStr.trim().toUpperCase();
  const isPM = clean.includes('PM');
  const isAM = clean.includes('AM');
  const numbersOnly = clean.replace(/[APM\s]/g, '');
  const parts = numbersOnly.split(':');
  let hours = parseInt(parts[0], 10) || 0;
  const minutes = parseInt(parts[1], 10) || 0;

  if (isPM && hours < 12) hours += 12;
  if (isAM && hours === 12) hours = 0;

  return hours * 60 + minutes;
}

// Format Date object to "YYYY-MM-DD"
function toDateString(d: Date | string): string {
  const dateObj = typeof d === 'string' ? new Date(d) : d;
  return dateObj.toISOString().split('T')[0];
}

// Booking dates are stored as UTC midnight of the IST calendar date and
// startTime/endTime are IST wall-clock strings, so "now" must be read in IST.
// India has no DST, so a fixed +5:30 offset is exact.
const IST_OFFSET_MS = 330 * 60 * 1000;
function nowInIST(base: Date = new Date()) {
  const ist = new Date(base.getTime() + IST_OFFSET_MS);
  return {
    dateStr: ist.toISOString().split('T')[0],
    minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

// Format current time into "hh:mm AM/PM"
function getCurrentFormattedTime(): string {
  const now = new Date();
  return now.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

// ----------------------------------------------------
// 1. VISITORS CONTROLLERS
// ----------------------------------------------------

export const getVisitors = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const { search, status, date, hostUserId, from, to } = req.query as Record<string, string>;

  const where: any = { organizationId: orgId };

  if (status && status !== 'all') {
    where.status = status;
  }

  if (hostUserId && hostUserId !== 'all') {
    where.hostUserId = hostUserId;
  }

  if (date) {
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);
    where.visitDate = { gte: startOfDay, lte: endOfDay };
  } else if (from || to) {
    where.visitDate = {};
    if (from) {
      const f = new Date(from);
      f.setHours(0, 0, 0, 0);
      where.visitDate.gte = f;
    }
    if (to) {
      const t = new Date(to);
      t.setHours(23, 59, 59, 999);
      where.visitDate.lte = t;
    }
  }

  if (search && search.trim()) {
    const q = search.trim();
    where.OR = [
      { name: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q, mode: 'insensitive' } },
      { email: { contains: q, mode: 'insensitive' } },
      { company: { contains: q, mode: 'insensitive' } },
      { purpose: { contains: q, mode: 'insensitive' } },
      { passNumber: { contains: q, mode: 'insensitive' } },
      { hostUser: { name: { contains: q, mode: 'insensitive' } } },
    ];
  }

  const visitors = await prisma.visitor.findMany({
    where,
    include: {
      hostUser: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true,
          avatar: true,
          department: { select: { id: true, name: true, type: true } },
        },
      },
      createdBy: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      },
    },
    orderBy: [
      { visitDate: 'desc' },
      { createdAt: 'desc' },
    ],
  });

  // Calculate live summary statistics
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const [totalToday, activeNow, checkedOutToday, totalAll] = await Promise.all([
    prisma.visitor.count({
      where: {
        organizationId: orgId,
        visitDate: { gte: todayStart, lte: todayEnd },
      },
    }),
    prisma.visitor.count({
      where: {
        organizationId: orgId,
        status: 'checked_in',
      },
    }),
    prisma.visitor.count({
      where: {
        organizationId: orgId,
        status: 'checked_out',
        visitDate: { gte: todayStart, lte: todayEnd },
      },
    }),
    prisma.visitor.count({
      where: { organizationId: orgId },
    }),
  ]);

  res.status(200).json({
    success: true,
    data: visitors,
    stats: {
      totalToday,
      activeNow,
      checkedOutToday,
      totalAll,
    },
  });
});

export const createVisitor = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const {
    name,
    phone,
    email,
    company,
    visitDate,
    checkInTime,
    checkOutTime,
    purpose,
    hostUserId,
    idProofType,
    idProofNumber,
    passNumber,
    remarks,
  } = req.body;

  if (!name || !name.trim()) {
    res.status(400).json({ success: false, message: 'Visitor name is required' });
    return;
  }

  if (!purpose || !purpose.trim()) {
    res.status(400).json({ success: false, message: 'Purpose of visit is required' });
    return;
  }

  if (hostUserId && !(await isValidOfficeHost(hostUserId, orgId))) {
    res.status(400).json({ success: false, message: 'The selected host is not a valid staff member' });
    return;
  }

  const vDate = visitDate ? new Date(visitDate) : new Date();
  const cInTime = checkInTime?.trim() || getCurrentFormattedTime();

  const visitor = await prisma.visitor.create({
    data: {
      organizationId: orgId,
      name: name.trim(),
      phone: phone?.trim() || null,
      email: email?.trim() || null,
      company: company?.trim() || null,
      visitDate: vDate,
      checkInTime: cInTime,
      checkOutTime: checkOutTime?.trim() || null,
      checkInAt: new Date(),
      purpose: purpose.trim(),
      hostUserId: hostUserId || null,
      idProofType: idProofType?.trim() || null,
      idProofNumber: idProofNumber?.trim() || null,
      passNumber: passNumber?.trim() || null,
      remarks: remarks?.trim() || null,
      status: 'checked_in',
      createdById: req.user.id,
    },
    include: {
      hostUser: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true,
        },
      },
      createdBy: {
        select: { id: true, name: true, role: true },
      },
    },
  });

  // Notify host user if assigned
  if (hostUserId) {
    try {
      await prisma.notification.create({
        data: {
          organizationId: orgId,
          userId: hostUserId,
          title: `Visitor Arrived: ${name}`,
          message: `${name} ${company ? `from ${company}` : ''} has checked in at the front desk to meet you. Reason: ${purpose}.`,
          type: 'general',
          priority: 'high',
        },
      });
    } catch (e) {
      console.warn('Failed to send visitor notification to host:', e);
    }
  }

  res.status(201).json({
    success: true,
    data: visitor,
    message: 'Visitor checked in successfully',
  });
});

export const updateVisitor = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const orgId = req.user.organizationId;

  const existing = await prisma.visitor.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Visitor entry not found' });
    return;
  }

  const {
    name,
    phone,
    email,
    company,
    visitDate,
    checkInTime,
    checkOutTime,
    purpose,
    hostUserId,
    idProofType,
    idProofNumber,
    passNumber,
    remarks,
    status,
  } = req.body;

  if (hostUserId && hostUserId !== existing.hostUserId && !(await isValidOfficeHost(hostUserId, orgId))) {
    res.status(400).json({ success: false, message: 'The selected host is not a valid staff member' });
    return;
  }

  const data: any = {};
  if (name !== undefined) data.name = name.trim();
  if (phone !== undefined) data.phone = phone?.trim() || null;
  if (email !== undefined) data.email = email?.trim() || null;
  if (company !== undefined) data.company = company?.trim() || null;
  if (visitDate !== undefined) data.visitDate = new Date(visitDate);
  if (checkInTime !== undefined) data.checkInTime = checkInTime;
  if (checkOutTime !== undefined) data.checkOutTime = checkOutTime;
  if (purpose !== undefined) data.purpose = purpose.trim();
  if (hostUserId !== undefined) data.hostUserId = hostUserId || null;
  if (idProofType !== undefined) data.idProofType = idProofType || null;
  if (idProofNumber !== undefined) data.idProofNumber = idProofNumber || null;
  if (passNumber !== undefined) data.passNumber = passNumber || null;
  if (remarks !== undefined) data.remarks = remarks || null;
  if (status !== undefined) {
    data.status = status;
    if (status === 'checked_out' && !existing.checkOutAt) {
      data.checkOutAt = new Date();
      if (!data.checkOutTime) {
        data.checkOutTime = getCurrentFormattedTime();
      }
    }
  }

  const updated = await prisma.visitor.update({
    where: { id },
    data,
    include: {
      hostUser: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true,
        },
      },
    },
  });

  res.status(200).json({
    success: true,
    data: updated,
    message: 'Visitor record updated successfully',
  });
});

export const checkOutVisitor = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const orgId = req.user.organizationId;

  const existing = await prisma.visitor.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Visitor entry not found' });
    return;
  }

  const updated = await prisma.visitor.update({
    where: { id },
    data: {
      status: 'checked_out',
      checkOutAt: new Date(),
      checkOutTime: getCurrentFormattedTime(),
    },
    include: {
      hostUser: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  res.status(200).json({
    success: true,
    data: updated,
    message: `${existing.name} has been checked out successfully`,
  });
});

export const deleteVisitor = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const orgId = req.user.organizationId;

  const existing = await prisma.visitor.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Visitor entry not found' });
    return;
  }

  await prisma.visitor.delete({ where: { id } });

  res.status(200).json({
    success: true,
    message: 'Visitor record deleted successfully',
  });
});

// ----------------------------------------------------
// 2. MEETING ROOMS CONTROLLERS
// ----------------------------------------------------

export const getMeetingRooms = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const { status } = req.query as Record<string, string>;

  const where: any = { organizationId: orgId };
  if (status && status !== 'all') {
    where.status = status;
  }

  const rooms = await prisma.meetingRoom.findMany({
    where,
    include: {
      _count: {
        select: { bookings: true },
      },
    },
    orderBy: [
      { status: 'asc' },
      { name: 'asc' },
    ],
  });

  // Compute live availability for each room right now
  const { dateStr: todayStr, minutes: currentMinutes } = nowInIST();

  const todayBookings = await prisma.roomBooking.findMany({
    where: {
      organizationId: orgId,
      status: { in: BLOCKING_BOOKING_STATUSES },
      date: {
        gte: new Date(todayStr + 'T00:00:00.000Z'),
        lte: new Date(todayStr + 'T23:59:59.999Z'),
      },
    },
    include: {
      user: { select: { id: true, name: true } },
    },
  });

  const roomsWithAvailability = rooms.map(room => {
    const roomTodayBookings = todayBookings.filter(b => b.roomId === room.id);
    const activeBooking = roomTodayBookings.find(b => {
      const sMin = timeToMinutes(b.startTime);
      const eMin = timeToMinutes(b.endTime);
      return currentMinutes >= sMin && currentMinutes < eMin;
    });

    const nextBooking = roomTodayBookings
      .filter(b => timeToMinutes(b.startTime) > currentMinutes)
      .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))[0];

    return {
      ...room,
      todayBookingsCount: roomTodayBookings.length,
      isCurrentlyOccupied: Boolean(activeBooking),
      currentMeeting: activeBooking || null,
      nextMeeting: nextBooking || null,
    };
  });

  res.status(200).json({
    success: true,
    data: roomsWithAvailability,
  });
});

export const createMeetingRoom = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const { name, code, floor, capacity, amenities, status, description } = req.body;

  if (!name || !name.trim()) {
    res.status(400).json({ success: false, message: 'Room name is required' });
    return;
  }

  const room = await prisma.meetingRoom.create({
    data: {
      organizationId: orgId,
      name: name.trim(),
      code: code?.trim() || null,
      floor: floor?.trim() || null,
      capacity: Number(capacity) || 4,
      amenities: Array.isArray(amenities) ? amenities : [],
      status: status || 'active',
      description: description?.trim() || null,
    },
  });

  res.status(201).json({
    success: true,
    data: room,
    message: 'Meeting room created successfully',
  });
});

export const updateMeetingRoom = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const orgId = req.user.organizationId;

  const existing = await prisma.meetingRoom.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Meeting room not found' });
    return;
  }

  const { name, code, floor, capacity, amenities, status, description } = req.body;
  const data: any = {};
  if (name !== undefined) data.name = name.trim();
  if (code !== undefined) data.code = code?.trim() || null;
  if (floor !== undefined) data.floor = floor?.trim() || null;
  if (capacity !== undefined) data.capacity = Number(capacity) || 4;
  if (amenities !== undefined) data.amenities = Array.isArray(amenities) ? amenities : [];
  if (status !== undefined) data.status = status;
  if (description !== undefined) data.description = description?.trim() || null;

  const updated = await prisma.meetingRoom.update({
    where: { id },
    data,
  });

  res.status(200).json({
    success: true,
    data: updated,
    message: 'Meeting room updated successfully',
  });
});

export const deleteMeetingRoom = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const orgId = req.user.organizationId;

  const existing = await prisma.meetingRoom.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Meeting room not found' });
    return;
  }

  await prisma.meetingRoom.delete({ where: { id } });

  res.status(200).json({
    success: true,
    message: 'Meeting room deleted successfully',
  });
});

// ----------------------------------------------------
// 3. ROOM BOOKINGS CONTROLLERS
// ----------------------------------------------------

export const getRoomBookings = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const { roomId, userId, date, status, from, to } = req.query as Record<string, string>;

  const where: any = { organizationId: orgId };

  if (roomId && roomId !== 'all') {
    where.roomId = roomId;
  }

  if (userId && userId !== 'all') {
    where.userId = userId;
  }

  if (status && status !== 'all') {
    where.status = status;
  }

  if (date) {
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);
    where.date = { gte: startOfDay, lte: endOfDay };
  } else if (from || to) {
    where.date = {};
    if (from) {
      const f = new Date(from);
      f.setHours(0, 0, 0, 0);
      where.date.gte = f;
    }
    if (to) {
      const t = new Date(to);
      t.setHours(23, 59, 59, 999);
      where.date.lte = t;
    }
  }

  const bookings = await prisma.roomBooking.findMany({
    where,
    include: BOOKING_FULL_INCLUDE,
    orderBy: [
      { date: 'desc' },
      { startTime: 'asc' },
    ],
  });

  res.status(200).json({
    success: true,
    data: bookings,
  });
});

// Specifically for the logged-in user to see their bookings on their dashboard and My Requests
export const getMyRoomBookings = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const userId = req.user?.id;
  if (!orgId || !userId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }

  const includeHistory = String(req.query.includeHistory || '').toLowerCase() === 'true';
  const where: any = {
    organizationId: orgId,
    userId,
    status: { not: 'cancelled' },
  };

  if (!includeHistory) {
    const today = new Date(nowInIST().dateStr + 'T00:00:00.000Z');
    where.date = { gte: today };
  }

  const bookings = await prisma.roomBooking.findMany({
    where,
    include: {
      room: true,
      bookedBy: {
        select: {
          id: true,
          name: true,
          role: true,
        },
      },
      decidedBy: {
        select: {
          id: true,
          name: true,
          role: true,
        },
      },
    },
    orderBy: [
      { date: 'asc' },
      { startTime: 'asc' },
    ],
  });

  res.status(200).json({
    success: true,
    data: bookings,
  });
});

// GET /api/v1/front-office/rooms/availability?from=YYYY-MM-DD&to=YYYY-MM-DD
export const getRoomsAvailability = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }

  const todayStr = toDateString(new Date());
  const fromStr = typeof req.query.from === 'string' && req.query.from.trim() ? req.query.from.trim() : todayStr;
  const toStr = typeof req.query.to === 'string' && req.query.to.trim() ? req.query.to.trim() : fromStr;

  const { startOfDay: rangeStart } = getDayBounds(fromStr);
  const { endOfDay: rangeEnd } = getDayBounds(toStr);

  if (Number.isNaN(rangeStart.getTime()) || Number.isNaN(rangeEnd.getTime())) {
    res.status(400).json({ success: false, message: 'Invalid date range' });
    return;
  }
  if (rangeEnd < rangeStart) {
    res.status(400).json({ success: false, message: 'End date must be on or after start date' });
    return;
  }
  const daySpan = Math.ceil((rangeEnd.getTime() - rangeStart.getTime()) / (24 * 60 * 60 * 1000));
  if (daySpan > 35) {
    res.status(400).json({ success: false, message: 'Date range cannot exceed 35 days' });
    return;
  }

  const [rooms, bookings] = await Promise.all([
    prisma.meetingRoom.findMany({
      where: { organizationId: orgId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        code: true,
        floor: true,
        capacity: true,
        amenities: true,
        status: true,
        description: true,
      },
    }),
    prisma.roomBooking.findMany({
      where: {
        organizationId: orgId,
        status: { in: BLOCKING_BOOKING_STATUSES },
        date: { gte: rangeStart, lte: rangeEnd },
      },
      select: {
        id: true,
        roomId: true,
        userId: true,
        date: true,
        startTime: true,
        endTime: true,
        status: true,
        title: true,
        user: { select: { name: true } },
      },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    }),
  ]);

  res.status(200).json({
    success: true,
    data: {
      from: fromStr,
      to: toStr,
      rooms,
      bookings: bookings.map((b) => ({
        id: b.id,
        roomId: b.roomId,
        date: b.date,
        startTime: b.startTime,
        endTime: b.endTime,
        status: b.status,
        title: b.title,
        hostName: b.user?.name || 'Staff',
        isMine: b.userId === req.user.id,
      })),
    },
  });
});

// POST /api/v1/front-office/bookings/request (staff self-service request -> pending)
export const requestRoomBooking = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  const requesterId = req.user?.id;
  if (!orgId || !requesterId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }

  // Deliberately ignore hostId, userId, status, and decision fields from req.body
  const { roomId, title, description, date, startTime, endTime, attendeesCount, remarks } = req.body;

  const room = await prisma.meetingRoom.findFirst({
    where: { id: roomId, organizationId: orgId },
  });

  if (!room) {
    res.status(404).json({ success: false, message: 'Selected meeting room does not exist in your organization' });
    return;
  }

  if (room.status !== 'active') {
    res.status(400).json({
      success: false,
      message: `Meeting room is currently ${room.status} and cannot be requested.`,
    });
    return;
  }

  const { startOfDay, targetDate } = getDayBounds(date);
  if (Number.isNaN(targetDate.getTime())) {
    res.status(400).json({ success: false, message: 'Invalid booking date' });
    return;
  }

  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const maxDate = new Date(todayStart);
  maxDate.setDate(maxDate.getDate() + MAX_ADVANCE_BOOKING_DAYS);

  if (startOfDay < todayStart) {
    res.status(400).json({ success: false, message: 'Cannot request a meeting room for a past date' });
    return;
  }
  if (startOfDay > maxDate) {
    res.status(400).json({
      success: false,
      message: `Meeting rooms can only be requested up to ${MAX_ADVANCE_BOOKING_DAYS} days in advance`,
    });
    return;
  }

  const startMinutes = timeToMinutes(startTime);
  const endMinutes = timeToMinutes(endTime);

  if (startMinutes < BUSINESS_START_MINUTES || endMinutes > BUSINESS_END_MINUTES) {
    res.status(400).json({
      success: false,
      message: 'Meeting room bookings must be within office hours (09:00 to 18:00)',
    });
    return;
  }

  if (endMinutes - startMinutes < MIN_BOOKING_DURATION_MINUTES) {
    res.status(400).json({
      success: false,
      message: `Booking duration must be at least ${MIN_BOOKING_DURATION_MINUTES} minutes`,
    });
    return;
  }

  if (startOfDay.getTime() === todayStart.getTime()) {
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    if (startMinutes < currentMinutes) {
      res.status(400).json({ success: false, message: 'Cannot request a time slot in the past' });
      return;
    }
  }

  const conflict = await findRoomBookingConflict({
    organizationId: orgId,
    roomId,
    date: targetDate,
    startMinutes,
    endMinutes,
    statuses: BLOCKING_BOOKING_STATUSES,
  });

  if (conflict) {
    res.status(409).json({
      success: false,
      message: `Conflict detected! ${room.name} already has a ${conflict.status} booking from ${conflict.startTime} to ${conflict.endTime}. Please choose another slot.`,
    });
    return;
  }

  const booking = await prisma.roomBooking.create({
    data: {
      organizationId: orgId,
      roomId,
      userId: requesterId,
      bookedById: requesterId,
      title: title.trim(),
      description: description?.trim() || null,
      date: targetDate,
      startTime: startTime.trim(),
      endTime: endTime.trim(),
      attendeesCount: Number(attendeesCount) || 2,
      remarks: remarks?.trim() || null,
      status: 'pending',
      decidedById: null,
      decidedAt: null,
      decisionNote: null,
    },
    include: BOOKING_FULL_INCLUDE,
  });

  // Notify front office approvers in the same organization
  try {
    const approvers = await prisma.user.findMany({
      where: {
        organizationId: orgId,
        status: 'active',
        role: { in: Array.from(ROOM_APPROVER_ROLES) },
      },
      select: { id: true },
    });
    const formattedDate = targetDate.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const requesterName = booking.user?.name || req.user?.name || 'Staff';
    await Promise.all(
      approvers
        .filter((a) => a.id !== requesterId)
        .map((approver) =>
          prisma.notification.create({
            data: {
              organizationId: orgId,
              userId: approver.id,
              title: `Room Booking Request: ${room.name}`,
              message: `${requesterName} requested ${room.name} on ${formattedDate} (${startTime} – ${endTime}) for "${title.trim()}".`,
              type: 'general',
              priority: 'medium',
            },
          })
        )
    );
  } catch (e) {
    console.warn('Failed to send room booking request notifications:', e);
  }

  res.status(201).json({
    success: true,
    data: booking,
    message: `Booking request submitted for ${room.name} and awaiting Front Office approval`,
  });
});

// PATCH /api/v1/front-office/bookings/:id/approve (front_office_admin, org_admin, ceo only)
export const approveRoomBooking = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }

  const { id } = req.params;
  const note = (req.body?.note ?? req.body?.decisionNote)?.trim() || null;

  // Atomic check + lock + update inside one transaction so two simultaneous approvals cannot double-book
  const txResult = await prisma.$transaction(async (tx: any) => {
    const existing = await tx.roomBooking.findFirst({
      where: { id, organizationId: orgId },
      include: { room: true },
    });

    if (!existing) {
      return { errorStatus: 404, errorMessage: 'Room booking not found' };
    }

    if (existing.status !== 'pending') {
      return {
        errorStatus: 400,
        errorMessage: `Only pending requests can be approved (current status: ${existing.status})`,
      };
    }

    if (existing.room && existing.room.status !== 'active') {
      return {
        errorStatus: 400,
        errorMessage: `Cannot approve: ${existing.room.name} is currently ${existing.room.status}`,
      };
    }

    // Serialize concurrent approvals for the same room on PostgreSQL
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM "MeetingRoom" WHERE id = ${existing.roomId} FOR UPDATE`;
    }

    const conflict = await findRoomBookingConflict({
      organizationId: orgId,
      roomId: existing.roomId,
      date: existing.date,
      startMinutes: timeToMinutes(existing.startTime),
      endMinutes: timeToMinutes(existing.endTime),
      excludeBookingId: existing.id,
      statuses: BLOCKING_BOOKING_STATUSES,
      db: tx,
    });

    if (conflict) {
      const roomLabel = existing.room?.name || 'Meeting room';
      const hostLabel = conflict.user?.name || 'Staff';
      return {
        errorStatus: 409,
        errorMessage: `Cannot approve: ${roomLabel} is already booked ${formatTime12h(conflict.startTime)} - ${formatTime12h(conflict.endTime)} for "${conflict.title}" (Host: ${hostLabel}). Pick another slot or decline this request.`,
      };
    }

    const updated = await tx.roomBooking.update({
      where: { id: existing.id },
      data: {
        status: 'confirmed',
        decidedById: req.user.id,
        decidedAt: new Date(),
        decisionNote: note,
      },
      include: BOOKING_FULL_INCLUDE,
    });

    return { existing, updated };
  });

  if ('errorStatus' in txResult) {
    res.status(txResult.errorStatus).json({
      success: false,
      message: txResult.errorMessage,
    });
    return;
  }

  const { existing, updated } = txResult;

  try {
    const formattedDate = new Date(existing.date).toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    await prisma.notification.create({
      data: {
        organizationId: orgId,
        userId: existing.userId,
        title: `Room Booking Approved: ${existing.room?.name || 'Meeting Room'}`,
        message: `Your request for ${existing.room?.name || 'Meeting Room'} on ${formattedDate} (${existing.startTime} – ${existing.endTime}) for "${existing.title}" has been approved.`,
        type: 'general',
        priority: 'high',
      },
    });
  } catch (e) {
    console.warn('Failed to send room approval notification:', e);
  }

  res.status(200).json({
    success: true,
    data: updated,
    message: 'Room booking approved',
  });
});

// PATCH /api/v1/front-office/bookings/:id/decline (front_office_admin, org_admin, ceo only)
export const declineRoomBooking = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }

  const { id } = req.params;
  const reasonRaw = String(req.body?.reason ?? req.body?.decisionNote ?? '').trim();
  if (reasonRaw.length < 5) {
    res.status(400).json({
      success: false,
      message: 'Please provide a decline reason of at least 5 characters',
    });
    return;
  }

  const existing = await prisma.roomBooking.findFirst({
    where: { id, organizationId: orgId },
    include: { room: true },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Room booking not found' });
    return;
  }

  if (existing.status !== 'pending') {
    res.status(400).json({
      success: false,
      message: `Only pending requests can be declined (current status: ${existing.status})`,
    });
    return;
  }

  const updated = await prisma.roomBooking.update({
    where: { id: existing.id },
    data: {
      status: 'rejected',
      decidedById: req.user.id,
      decidedAt: new Date(),
      decisionNote: reasonRaw,
    },
    include: BOOKING_FULL_INCLUDE,
  });

  try {
    const formattedDate = new Date(existing.date).toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    await prisma.notification.create({
      data: {
        organizationId: orgId,
        userId: existing.userId,
        title: `Room Booking Declined: ${existing.room?.name || 'Meeting Room'}`,
        message: `Your request for ${existing.room?.name || 'Meeting Room'} on ${formattedDate} (${existing.startTime} – ${existing.endTime}) was declined. Reason: ${reasonRaw}`,
        type: 'general',
        priority: 'high',
      },
    });
  } catch (e) {
    console.warn('Failed to send room decline notification:', e);
  }

  res.status(200).json({
    success: true,
    data: updated,
    message: 'Room booking declined',
  });
});

// PATCH /api/v1/front-office/bookings/:id/cancel (staff own pending/confirmed; front office any with note)
export const cancelRoomBooking = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user?.organizationId;
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context required' });
    return;
  }

  const { id } = req.params;
  const existing = await prisma.roomBooking.findFirst({
    where: { id, organizationId: orgId },
    include: { room: true },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Room booking not found' });
    return;
  }

  const isApprover = ROOM_APPROVER_ROLES.has(String(req.user?.role || ''));
  const isOwner = existing.userId === req.user.id;

  if (!isApprover && !isOwner) {
    res.status(403).json({
      success: false,
      message: 'You can only cancel your own room bookings',
    });
    return;
  }

  if (!['pending', 'confirmed'].includes(existing.status)) {
    res.status(400).json({
      success: false,
      message: `Cannot cancel a booking with status "${existing.status}"`,
    });
    return;
  }

  const note = String(req.body?.note ?? req.body?.reason ?? req.body?.decisionNote ?? '').trim() || null;

  const updated = await prisma.roomBooking.update({
    where: { id: existing.id },
    data: {
      status: 'cancelled',
      decidedById: isApprover ? req.user.id : existing.decidedById,
      decidedAt: isApprover ? new Date() : existing.decidedAt,
      decisionNote: note ?? existing.decisionNote,
    },
    include: BOOKING_FULL_INCLUDE,
  });

  if (isApprover && !isOwner) {
    try {
      const formattedDate = new Date(existing.date).toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      await prisma.notification.create({
        data: {
          organizationId: orgId,
          userId: existing.userId,
          title: `Room Booking Cancelled: ${existing.room?.name || 'Meeting Room'}`,
          message: `Your booking for ${existing.room?.name || 'Meeting Room'} on ${formattedDate} (${existing.startTime} – ${existing.endTime}) was cancelled by Front Office.${note ? ` Note: ${note}` : ''}`,
          type: 'general',
          priority: 'high',
        },
      });
    } catch (e) {
      console.warn('Failed to send room cancellation notification:', e);
    }
  }

  res.status(200).json({
    success: true,
    data: updated,
    message: 'Room booking cancelled',
  });
});

export const createRoomBooking = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const {
    roomId,
    userId,
    title,
    description,
    date,
    startTime,
    endTime,
    attendeesCount,
    remarks,
  } = req.body;

  if (!roomId) {
    res.status(400).json({ success: false, message: 'Please select a meeting room' });
    return;
  }
  if (!userId) {
    res.status(400).json({ success: false, message: 'Please select a host / meeting owner user' });
    return;
  }
  if (!title || !title.trim()) {
    res.status(400).json({ success: false, message: 'Meeting title/agenda is required' });
    return;
  }
  if (!date) {
    res.status(400).json({ success: false, message: 'Meeting date is required' });
    return;
  }
  if (!startTime || !endTime) {
    res.status(400).json({ success: false, message: 'Start time and end time are required' });
    return;
  }

  const room = await prisma.meetingRoom.findFirst({
    where: { id: roomId, organizationId: orgId },
  });

  if (!room) {
    res.status(404).json({ success: false, message: 'Selected meeting room does not exist' });
    return;
  }

  if (room.status !== 'active') {
    res.status(400).json({ success: false, message: `Meeting room is currently ${room.status} and cannot be booked.` });
    return;
  }

  const targetDate = new Date(date);
  const startOfDay = new Date(targetDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(targetDate);
  endOfDay.setHours(23, 59, 59, 999);

  const newStartMinutes = timeToMinutes(startTime);
  const newEndMinutes = timeToMinutes(endTime);

  if (newEndMinutes <= newStartMinutes) {
    res.status(400).json({ success: false, message: 'End time must be after start time' });
    return;
  }

  // Conflict Checking: reuse shared conflict logic across pending, confirmed, and in_progress
  const conflict = await findRoomBookingConflict({
    organizationId: orgId,
    roomId,
    date: targetDate,
    startMinutes: newStartMinutes,
    endMinutes: newEndMinutes,
    statuses: BLOCKING_BOOKING_STATUSES,
  });

  if (conflict) {
    res.status(400).json({
      success: false,
      message: `Conflict detected! ${room.name} is already booked (${conflict.status}) from ${conflict.startTime} to ${conflict.endTime} for "${conflict.title}" (Host: ${conflict.user?.name || 'Staff'}). Please choose another time or room.`,
    });
    return;
  }

  const booking = await prisma.roomBooking.create({
    data: {
      organizationId: orgId,
      roomId,
      userId,
      bookedById: req.user.id,
      title: title.trim(),
      description: description?.trim() || null,
      date: targetDate,
      startTime: startTime.trim(),
      endTime: endTime.trim(),
      attendeesCount: Number(attendeesCount) || 2,
      remarks: remarks?.trim() || null,
      status: 'confirmed',
    },
    include: {
      room: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          designation: true,
        },
      },
      bookedBy: {
        select: { id: true, name: true, role: true },
      },
    },
  });

  // Notify the booked user so it reflects with an alert
  try {
    const formattedDate = targetDate.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    await prisma.notification.create({
      data: {
        organizationId: orgId,
        userId,
        title: `Meeting Room Reserved: ${room.name}`,
        message: `${room.name} (${room.floor || 'Office'}) has been reserved for you on ${formattedDate} from ${startTime} to ${endTime} for "${title}".`,
        type: 'general',
        priority: 'high',
      },
    });
  } catch (e) {
    console.warn('Failed to send room booking notification to user:', e);
  }

  res.status(201).json({
    success: true,
    data: booking,
    message: `Meeting room "${room.name}" booked successfully for ${booking.user?.name}`,
  });
});

export const updateRoomBooking = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const orgId = req.user.organizationId;

  const existing = await prisma.roomBooking.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Room booking not found' });
    return;
  }

  const {
    roomId,
    userId,
    title,
    description,
    date,
    startTime,
    endTime,
    attendeesCount,
    status,
    remarks,
  } = req.body;

  const targetRoomId = roomId || existing.roomId;
  const targetDate = date ? new Date(date) : existing.date;
  const targetStartTime = startTime || existing.startTime;
  const targetEndTime = endTime || existing.endTime;

  const newStartMinutes = timeToMinutes(targetStartTime);
  const newEndMinutes = timeToMinutes(targetEndTime);

  if (newEndMinutes <= newStartMinutes) {
    res.status(400).json({ success: false, message: 'End time must be after start time' });
    return;
  }

  // Conflict Checking against other bookings (excluding itself)
  const startOfDay = new Date(targetDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(targetDate);
  endOfDay.setHours(23, 59, 59, 999);

  if (status !== 'cancelled' && status !== 'rejected' && status !== 'declined') {
    const conflict = await findRoomBookingConflict({
      organizationId: orgId,
      roomId: targetRoomId,
      date: targetDate,
      startMinutes: newStartMinutes,
      endMinutes: newEndMinutes,
      excludeBookingId: id,
      statuses: BLOCKING_BOOKING_STATUSES,
    });

    if (conflict) {
      res.status(400).json({
        success: false,
        message: `Conflict detected! Room is already booked (${conflict.status}) from ${conflict.startTime} to ${conflict.endTime} for "${conflict.title}" (Host: ${conflict.user?.name || 'Staff'}).`,
      });
      return;
    }
  }

  const data: any = {};
  if (roomId !== undefined) data.roomId = roomId;
  if (userId !== undefined) data.userId = userId;
  if (title !== undefined) data.title = title.trim();
  if (description !== undefined) data.description = description?.trim() || null;
  if (date !== undefined) data.date = new Date(date);
  if (startTime !== undefined) data.startTime = startTime.trim();
  if (endTime !== undefined) data.endTime = endTime.trim();
  if (attendeesCount !== undefined) data.attendeesCount = Number(attendeesCount) || 2;
  if (status !== undefined) data.status = status;
  if (remarks !== undefined) data.remarks = remarks?.trim() || null;

  const updated = await prisma.roomBooking.update({
    where: { id },
    data,
    include: {
      room: true,
      user: {
        select: { id: true, name: true, email: true, role: true },
      },
    },
  });

  res.status(200).json({
    success: true,
    data: updated,
    message: 'Booking updated successfully',
  });
});

export const updateBookingStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { status } = req.body;
  const orgId = req.user.organizationId;

  const existing = await prisma.roomBooking.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Room booking not found' });
    return;
  }

  const updated = await prisma.roomBooking.update({
    where: { id },
    data: { status },
  });

  res.status(200).json({
    success: true,
    data: updated,
    message: `Booking status updated to ${status}`,
  });
});

export const deleteRoomBooking = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const orgId = req.user.organizationId;

  const existing = await prisma.roomBooking.findFirst({
    where: { id, organizationId: orgId },
  });

  if (!existing) {
    res.status(404).json({ success: false, message: 'Room booking not found' });
    return;
  }

  await prisma.roomBooking.delete({ where: { id } });

  res.status(200).json({
    success: true,
    message: 'Room booking cancelled and removed successfully',
  });
});

// ----------------------------------------------------
// 4. OFFICE HOSTS / USERS DROPDOWN LIST
// ----------------------------------------------------

export const getOfficeHosts = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;

  const users = await prisma.user.findMany({
    where: {
      organizationId: orgId,
      status: 'active',
      role: { notIn: INVALID_HOST_ROLES },
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      designation: true,
      avatar: true,
      department: {
        select: {
          id: true,
          name: true,
          type: true,
        },
      },
      branch: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
    },
    orderBy: { name: 'asc' },
  });

  res.status(200).json({
    success: true,
    data: users,
  });
});

