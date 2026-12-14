import express from 'express';
import { protect, authorize } from '../middleware/auth.js';
import {
  getVisitors,
  createVisitor,
  updateVisitor,
  checkOutVisitor,
  deleteVisitor,
  getMeetingRooms,
  getRoomsAvailability,
  createMeetingRoom,
  updateMeetingRoom,
  deleteMeetingRoom,
  getRoomBookings,
  getMyRoomBookings,
  createRoomBooking,
  requestRoomBooking,
  approveRoomBooking,
  declineRoomBooking,
  cancelRoomBooking,
  updateRoomBooking,
  updateBookingStatus,
  deleteRoomBooking,
  getOfficeHosts,
  requireRoomApproverRole,
  requireInternalStaffForRooms,
} from '../controllers/frontOfficeController.js';

import { validateBody } from '../middleware/validate.js';
import {
  visitorCreateSchema,
  visitorUpdateSchema,
  meetingRoomCreateSchema,
  meetingRoomUpdateSchema,
  roomBookingCreateSchema,
  roomBookingUpdateSchema,
  roomBookingRequestSchema,
  roomBookingApproveSchema,
  roomBookingDeclineSchema,
  roomBookingCancelSchema,
  bookingStatusSchema,
} from '../validation/moduleSchemas.js';
const router = express.Router();

// Apply authentication to all routes
router.use(protect);

// 1. Visitors Routes
router.route('/visitors')
  .get(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin', 'general_manager', 'project_manager'), getVisitors)
  .post(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'), validateBody(visitorCreateSchema), createVisitor);

router.route('/visitors/:id')
  .put(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'), validateBody(visitorUpdateSchema), updateVisitor)
  .delete(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'), deleteVisitor);

router.patch(
  '/visitors/:id/checkout',
  authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'),
  checkOutVisitor
);

// 2. Meeting Rooms Routes
router.get('/rooms/availability', requireInternalStaffForRooms, getRoomsAvailability);

router.route('/rooms')
  .get(getMeetingRooms)
  .post(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin'), validateBody(meetingRoomCreateSchema), createMeetingRoom);

router.route('/rooms/:id')
  .put(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin'), validateBody(meetingRoomUpdateSchema), updateMeetingRoom)
  .delete(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin'), deleteMeetingRoom);

// 3. Room Bookings Routes
router.get('/my-bookings', getMyRoomBookings);

router.post(
  '/bookings/request',
  requireInternalStaffForRooms,
  validateBody(roomBookingRequestSchema),
  requestRoomBooking
);

router.patch(
  '/bookings/:id/approve',
  requireRoomApproverRole,
  validateBody(roomBookingApproveSchema),
  approveRoomBooking
);

router.patch(
  '/bookings/:id/decline',
  requireRoomApproverRole,
  validateBody(roomBookingDeclineSchema),
  declineRoomBooking
);

router.patch(
  '/bookings/:id/cancel',
  requireInternalStaffForRooms,
  validateBody(roomBookingCancelSchema),
  cancelRoomBooking
);

router.route('/bookings')
  .get(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin', 'general_manager', 'project_manager', 'branch_manager'), getRoomBookings)
  .post(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'), validateBody(roomBookingCreateSchema), createRoomBooking);

router.route('/bookings/:id')
  .put(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'), validateBody(roomBookingUpdateSchema), updateRoomBooking)
  .delete(authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'), deleteRoomBooking);

router.patch(
  '/bookings/:id/status',
  authorize('superadmin', 'org_admin', 'ceo', 'front_office_admin', 'hr_admin'),
  validateBody(bookingStatusSchema), updateBookingStatus
);

// 4. Hosts / Users List
router.get('/hosts', getOfficeHosts);

export default router;

