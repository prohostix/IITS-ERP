import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  MapPin,
  Plus,
  RefreshCw,
  Users,
  XCircle,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import { toast } from 'sonner';
import {
  formatRoomName,
  formatRoomLocation,
  formatTime12h,
  formatDateDDMMYYYY,
} from '@/lib/roomFormat';

interface RoomItem {
  id: string;
  name: string;
  code?: string | null;
  floor?: string | null;
  capacity: number;
  amenities?: string[];
  status: 'active' | 'maintenance' | 'inactive' | string;
  description?: string | null;
}

interface AvailabilityBooking {
  id: string;
  roomId: string;
  date: string;
  startTime: string;
  endTime: string;
  status: string;
  title: string;
  hostName: string;
  isMine?: boolean;
}

interface MyRoomBooking {
  id: string;
  roomId: string;
  title: string;
  description?: string | null;
  date: string;
  startTime: string;
  endTime: string;
  attendeesCount?: number | null;
  status: string;
  remarks?: string | null;
  decisionNote?: string | null;
  decidedAt?: string | null;
  room?: RoomItem | null;
  decidedBy?: { id: string; name: string; role: string } | null;
}

// 18 half-hour slots from 09:00 to 18:00
const TIMELINE_SLOTS = Array.from({ length: 18 }, (_, i) => {
  const startMin = 9 * 60 + i * 30;
  const endMin = startMin + 30;
  return {
    index: i,
    startMin,
    endMin,
    startLabel: formatMinutes24(startMin),
    endLabel: formatMinutes24(endMin),
    hourLabel: startMin % 60 === 0 ? formatHourShort(startMin) : '',
  };
});

const TIME_OPTIONS = Array.from({ length: 19 }, (_, i) => formatMinutes24(9 * 60 + i * 30));

function formatMinutes24(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatHourShort(mins: number): string {
  const h = Math.floor(mins / 60);
  if (h === 12) return '12p';
  return h > 12 ? `${h - 12}p` : `${h}a`;
}

function parseTimeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const clean = timeStr.trim().toUpperCase();
  const isPM = clean.includes('PM');
  const isAM = clean.includes('AM');
  const parts = clean.replace(/[APM\s]/g, '').split(':');
  let h = parseInt(parts[0], 10) || 0;
  const m = parseInt(parts[1], 10) || 0;
  if (isPM && h < 12) h += 12;
  if (isAM && h === 12) h = 0;
  return h * 60 + m;
}

function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(isoDate: string, delta: number): string {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return toISODate(d);
}

function formatDisplayDate(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function StaffMeetingRoomsPanel() {
  const todayISO = useMemo(() => toISODate(new Date()), []);
  const maxISO = useMemo(() => addDays(todayISO, 30), [todayISO]);

  const [selectedDate, setSelectedDate] = useState<string>(todayISO);
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [dayBookings, setDayBookings] = useState<AvailabilityBooking[]>([]);
  const [todayConfirmed, setTodayConfirmed] = useState<AvailabilityBooking[]>([]);
  const [myRequests, setMyRequests] = useState<MyRoomBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [myTab, setMyTab] = useState<'pending' | 'approved' | 'declined'>('pending');

  // Request dialog state
  const [requestOpen, setRequestOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    roomId: '',
    date: todayISO,
    startTime: '10:00',
    endTime: '11:00',
    title: '',
    attendeesCount: 4,
    remarks: '',
  });

  const loadAll = useCallback(async (dateISO: string) => {
    setLoading(true);
    try {
      const [availRes, todayRes, mineRes] = await Promise.all([
        api.get('/front-office/rooms/availability', { params: { from: dateISO, to: dateISO } }),
        dateISO === todayISO
          ? Promise.resolve(null)
          : api.get('/front-office/rooms/availability', { params: { from: todayISO, to: todayISO } }),
        api.get('/front-office/my-bookings', { params: { includeHistory: 'true' } }),
      ]);

      const availData = availRes.data?.data || { rooms: [], bookings: [] };
      setRooms(availData.rooms || []);
      setDayBookings(availData.bookings || []);

      const todayData = todayRes ? todayRes.data?.data : availData;
      setTodayConfirmed(
        (todayData?.bookings || []).filter((b: AvailabilityBooking) =>
          ['confirmed', 'in_progress'].includes(b.status)
        )
      );
      setMyRequests(mineRes.data?.data || []);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to load meeting rooms');
    } finally {
      setLoading(false);
    }
  }, [todayISO]);

  useEffect(() => {
    loadAll(selectedDate);
  }, [selectedDate, loadAll]);

  const openRequestModal = (roomId?: string, startLabel?: string) => {
    setFormError(null);
    const activeRooms = rooms.filter((r) => r.status === 'active');
    const chosenRoom = roomId || activeRooms[0]?.id || '';
    const start = startLabel || '10:00';
    const startMin = parseTimeToMinutes(start);
    const endMin = Math.min(startMin + 60, 18 * 60);
    setFormData({
      roomId: chosenRoom,
      date: selectedDate,
      startTime: formatMinutes24(startMin),
      endTime: formatMinutes24(Math.max(endMin, startMin + 30)),
      title: '',
      attendeesCount: 4,
      remarks: '',
    });
    setRequestOpen(true);
  };

  const handleSubmitRequest = async () => {
    if (!formData.roomId) {
      setFormError('Please select an active meeting room.');
      return;
    }
    if (!formData.title.trim()) {
      setFormError('Please enter a meeting title or agenda.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.post('/front-office/bookings/request', {
        roomId: formData.roomId,
        date: formData.date,
        startTime: formData.startTime,
        endTime: formData.endTime,
        title: formData.title.trim(),
        attendeesCount: Number(formData.attendeesCount) || 2,
        remarks: formData.remarks.trim() || undefined,
      });
      toast.success('Booking request sent to Front Office for approval.');
      setRequestOpen(false);
      setMyTab('pending');
      await loadAll(selectedDate);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Could not submit room request.';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelMyBooking = async (booking: MyRoomBooking) => {
    setCancellingId(booking.id);
    try {
      await api.patch(`/front-office/bookings/${booking.id}/cancel`, {});
      toast.success(`Cancelled "${booking.title}".`);
      await loadAll(selectedDate);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not cancel booking.');
    } finally {
      setCancellingId(null);
    }
  };

  const myPending = useMemo(() => myRequests.filter((b) => b.status === 'pending'), [myRequests]);
  const myApproved = useMemo(
    () => myRequests.filter((b) => ['confirmed', 'in_progress', 'completed'].includes(b.status)),
    [myRequests]
  );
  const myDeclined = useMemo(() => myRequests.filter((b) => b.status === 'rejected'), [myRequests]);

  const roomNameById = useMemo(() => {
    const map = new Map<string, RoomItem>();
    for (const r of rooms) map.set(r.id, r);
    return map;
  }, [rooms]);

  const getSlotBooking = (roomId: string, startMin: number, endMin: number) =>
    dayBookings.find((b) => {
      if (b.roomId !== roomId) return false;
      const bs = parseTimeToMinutes(b.startTime);
      const be = parseTimeToMinutes(b.endTime);
      return startMin < be && endMin > bs;
    });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2 text-foreground">
            <Building2 className="w-6 h-6 text-primary" />
            Meeting Rooms
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Tap any free green slot (09:00–18:00) to request a room. Front Office confirms or declines requests.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => loadAll(selectedDate)} disabled={loading}>
            <RefreshCw className={cn('w-4 h-4 mr-1.5', loading && 'animate-spin')} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => openRequestModal()}>
            <Plus className="w-4 h-4 mr-1.5" />
            Request Room
          </Button>
        </div>
      </div>

      {/* Day Navigation + Legend */}
      <Card className="bg-card border-border/80 shadow-sm">
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={() => setSelectedDate((d) => addDays(d, -1))}
              disabled={selectedDate <= todayISO}
              title="Previous day"
            >
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <Button
              variant={selectedDate === todayISO ? 'default' : 'outline'}
              size="sm"
              className="h-8"
              onClick={() => setSelectedDate(todayISO)}
            >
              Today
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={() => setSelectedDate((d) => addDays(d, 1))}
              disabled={selectedDate >= maxISO}
              title="Next day"
            >
              <ChevronRight className="w-4 h-4" />
            </Button>
            <Input
              type="date"
              value={selectedDate}
              min={todayISO}
              max={maxISO}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="h-8 w-40 text-xs"
            />
            <span className="text-sm font-medium text-foreground hidden sm:inline">
              {formatDateDDMMYYYY(selectedDate)} · {formatDisplayDate(selectedDate)}
            </span>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-emerald-500/20 border border-emerald-500/40" />
              Free
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-amber-500/25 border border-amber-500/50" />
              Awaiting Front Office
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-muted border border-border" />
              Booked
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm border border-border bg-[repeating-linear-gradient(45deg,hsl(var(--muted)),hsl(var(--muted))_3px,transparent_3px,transparent_6px)]" />
              Maintenance
            </span>
          </div>
        </CardContent>
      </Card>

      {/* 09:00 - 18:00 Room Timeline */}
      <Card className="bg-card border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" />
            Room Availability — {formatDisplayDate(selectedDate)}
          </CardTitle>
          <CardDescription className="text-xs">
            Office hours 09:00 to 18:00 · minimum 30 minutes · up to 30 days ahead
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="py-10 text-center text-sm text-muted-foreground">Loading rooms...</div>
          ) : rooms.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              No meeting rooms configured for your organization yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className="min-w-[780px] space-y-2">
                {/* Hour ticks */}
                <div className="grid grid-cols-[200px_1fr] items-center gap-3 px-1">
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Room
                  </div>
                  <div className="grid grid-cols-[repeat(18,minmax(0,1fr))] gap-0.5 text-[10px] text-muted-foreground">
                    {TIMELINE_SLOTS.map((slot) => (
                      <div key={slot.index} className="text-left font-medium truncate">
                        {slot.hourLabel}
                      </div>
                    ))}
                  </div>
                </div>

                {/* One row per room */}
                {rooms.map((room) => {
                  const isUnavailable = room.status !== 'active';
                  return (
                    <div
                      key={room.id}
                      className="grid grid-cols-[200px_1fr] items-center gap-3 rounded-lg border border-border/70 bg-background/40 p-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-sm text-foreground truncate">
                            {formatRoomName(room.name)}
                          </span>
                          {isUnavailable && (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 capitalize">
                              {room.status}
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-0.5">
                          <span className="inline-flex items-center gap-0.5">
                            <Users className="w-3 h-3" /> {room.capacity}
                          </span>
                          {room.floor && (
                            <span className="inline-flex items-center gap-0.5 truncate">
                              <MapPin className="w-3 h-3" /> {formatRoomLocation(room.floor)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-[repeat(18,minmax(0,1fr))] gap-0.5">
                        {TIMELINE_SLOTS.map((slot) => {
                          if (isUnavailable) {
                            return (
                              <div
                                key={slot.index}
                                title={`${formatRoomName(room.name)} (${room.status})`}
                                className="h-9 rounded-sm border border-border/70 bg-[repeating-linear-gradient(45deg,hsl(var(--muted)),hsl(var(--muted))_4px,transparent_4px,transparent_8px)] cursor-not-allowed"
                              />
                            );
                          }

                          const match = getSlotBooking(room.id, slot.startMin, slot.endMin);
                          if (!match) {
                            return (
                              <button
                                key={slot.index}
                                type="button"
                                onClick={() => openRequestModal(room.id, slot.startLabel)}
                                title={`Free: ${formatTime12h(slot.startLabel)}–${formatTime12h(slot.endLabel)} — click to request`}
                                className="h-9 rounded-sm border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/30 transition-colors cursor-pointer"
                              />
                            );
                          }

                          const isPending = match.status === 'pending';
                          return (
                            <div
                              key={slot.index}
                              title={`${isPending ? 'Awaiting Front Office' : 'Booked'}: ${match.title} (${formatTime12h(match.startTime)}–${formatTime12h(match.endTime)}) · Host: ${match.hostName}`}
                              className={cn(
                                'h-9 rounded-sm border flex items-center justify-center px-0.5 text-[9px] font-medium truncate',
                                isPending
                                  ? 'border-amber-500/50 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                                  : 'border-border bg-muted text-muted-foreground'
                              )}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bottom 2-column grid: My Requests + Confirmed Today */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* My Requests */}
        <Card className="lg:col-span-2 bg-card border-border/80 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">My Requests</CardTitle>
            <CardDescription className="text-xs">
              Track your pending, approved, and declined room requests.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs value={myTab} onValueChange={(v) => setMyTab(v as any)}>
              <TabsList className="mb-4">
                <TabsTrigger value="pending" className="gap-1.5">
                  Pending
                  <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                    {myPending.length}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value="approved" className="gap-1.5">
                  Approved
                  <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                    {myApproved.length}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value="declined" className="gap-1.5">
                  Declined
                  <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                    {myDeclined.length}
                  </Badge>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="pending" className="space-y-3">
                {myPending.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">
                    No pending room requests.
                  </p>
                ) : (
                  myPending.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-lg border border-amber-500/35 bg-amber-500/5 p-3 flex flex-wrap items-start justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-foreground">{b.title}</span>
                          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px]">
                            Awaiting Front Office
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-3">
                          <span>{formatRoomName(b.room?.name)}</span>
                          <span>{formatDateDDMMYYYY(String(b.date).slice(0, 10))}</span>
                          <span>
                            {formatTime12h(b.startTime)} – {formatTime12h(b.endTime)}
                          </span>
                          <span>{b.attendeesCount || 2} people</span>
                        </div>
                        {b.remarks && (
                          <p className="text-xs text-muted-foreground">Note: {b.remarks}</p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive border-destructive/30 hover:bg-destructive/10 h-8 text-xs"
                        disabled={cancellingId === b.id}
                        onClick={() => handleCancelMyBooking(b)}
                      >
                        <XCircle className="w-3.5 h-3.5 mr-1" />
                        {cancellingId === b.id ? 'Cancelling...' : 'Cancel'}
                      </Button>
                    </div>
                  ))
                )}
              </TabsContent>

              <TabsContent value="approved" className="space-y-3">
                {myApproved.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">
                    No approved bookings yet.
                  </p>
                ) : (
                  myApproved.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 flex flex-wrap items-start justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-foreground">{b.title}</span>
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px]">
                            <CheckCircle2 className="w-3 h-3 mr-1" />
                            {b.status === 'confirmed' ? 'Approved' : b.status}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-3">
                          <span>{formatRoomName(b.room?.name)}</span>
                          <span>{formatDateDDMMYYYY(String(b.date).slice(0, 10))}</span>
                          <span>
                            {formatTime12h(b.startTime)} – {formatTime12h(b.endTime)}
                          </span>
                        </div>
                        {b.decisionNote && (
                          <p className="text-xs text-muted-foreground">
                            Front Office note: {b.decisionNote}
                          </p>
                        )}
                      </div>
                      {b.status === 'confirmed' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive border-destructive/30 hover:bg-destructive/10 h-8 text-xs"
                          disabled={cancellingId === b.id}
                          onClick={() => handleCancelMyBooking(b)}
                        >
                          <XCircle className="w-3.5 h-3.5 mr-1" />
                          Cancel
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </TabsContent>

              <TabsContent value="declined" className="space-y-3">
                {myDeclined.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">
                    No declined requests.
                  </p>
                ) : (
                  myDeclined.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-foreground">{b.title}</span>
                        <Badge variant="outline" className="text-destructive border-destructive/40 text-[11px]">
                          Declined
                        </Badge>
                      </div>
                      <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-3">
                        <span>{b.room?.name || 'Meeting Room'}</span>
                        <span>{formatDisplayDate(String(b.date).slice(0, 10))}</span>
                        <span>
                          {b.startTime} – {b.endTime}
                        </span>
                      </div>
                      {b.decisionNote && (
                        <div className="rounded-md bg-background/80 border border-destructive/20 px-2.5 py-1.5 text-xs text-foreground">
                          <span className="font-semibold text-destructive">Reason: </span>
                          {b.decisionNote}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        {/* Confirmed Today */}
        <Card className="bg-card border-border/80 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarIcon className="w-4 h-4 text-primary" />
              Confirmed Today
            </CardTitle>
            <CardDescription className="text-xs">
              {formatDisplayDate(todayISO)}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {todayConfirmed.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No confirmed meetings today.
              </p>
            ) : (
              todayConfirmed.map((b) => {
                const room = roomNameById.get(b.roomId);
                return (
                  <div
                    key={b.id}
                    className="rounded-lg border border-border/70 bg-muted/30 p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {b.title}
                      </span>
                      <span className="text-[11px] font-medium text-primary whitespace-nowrap">
                        {formatTime12h(b.startTime)} – {formatTime12h(b.endTime)}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground flex items-center justify-between gap-2">
                      <span className="truncate">{formatRoomName(room?.name)}</span>
                      <span className="truncate">Host: {b.hostName}</span>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Tap-to-request Dialog */}
      <Dialog open={requestOpen} onOpenChange={setRequestOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request Meeting Room</DialogTitle>
            <DialogDescription>
              Submit a request for Front Office approval (09:00–18:00, min 30 min).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {formError && (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Meeting Room</Label>
              <Select
                value={formData.roomId}
                onValueChange={(v) => setFormData((p) => ({ ...p, roomId: v }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select an active room" />
                </SelectTrigger>
                <SelectContent>
                  {rooms
                    .filter((r) => r.status === 'active')
                    .map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {formatRoomName(r.name)} ({r.capacity} seats{r.floor ? ` · ${formatRoomLocation(r.floor)}` : ''})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label>Date</Label>
                <Input
                  type="date"
                  min={todayISO}
                  max={maxISO}
                  value={formData.date}
                  onChange={(e) => setFormData((p) => ({ ...p, date: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Start</Label>
                <Select
                  value={formData.startTime}
                  onValueChange={(v) => setFormData((p) => ({ ...p, startTime: v }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIME_OPTIONS.slice(0, -1).map((t) => (
                      <SelectItem key={t} value={t}>
                        {formatTime12h(t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>End</Label>
                <Select
                  value={formData.endTime}
                  onValueChange={(v) => setFormData((p) => ({ ...p, endTime: v }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIME_OPTIONS.slice(1).map((t) => (
                      <SelectItem key={t} value={t}>
                        {formatTime12h(t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Meeting Title / Agenda *</Label>
              <Input
                value={formData.title}
                onChange={(e) => setFormData((p) => ({ ...p, title: e.target.value }))}
                placeholder="e.g. Weekly Admissions Review"
                maxLength={120}
              />
            </div>

            <div className="space-y-1.5">
              <Label>People Attending</Label>
              <Input
                type="number"
                min={1}
                max={100}
                value={formData.attendeesCount}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, attendeesCount: Number(e.target.value) || 1 }))
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label>Notes (optional)</Label>
              <Input
                value={formData.remarks}
                onChange={(e) => setFormData((p) => ({ ...p, remarks: e.target.value }))}
                placeholder="Projector, tea/coffee, guest details..."
                maxLength={300}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setRequestOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmitRequest} disabled={submitting}>
              {submitting ? 'Submitting...' : 'Send Request'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
