import { ENDPOINTS } from '@/constants/endpoints';
import { lower, toNumber } from '@/services/dashboard-data';
import { api } from '@/services/api';
import type { Raw } from '@/types/api';
import type { GuardShift, GuardShiftDetail, ShiftSlot, ShiftTone, SlotActivity, SlotActivityTone, SlotStep } from '@/types/shift';
import type { MonthCursor } from '@/types/time';
import { monthRange } from '@/utils/calendar';
import { parseServerTimestamp, parseWallClock } from '@/utils/dates';
import { stamp } from '@/utils/job-status';
import { deviceTimezone } from '@/utils/request-form';

/** More than a guard will ever work in a month, so one page holds the whole month. */
const MONTH_ROWS = 300;

type RawPage = { items?: Raw[] };

const coordinate = (value: unknown) => (value == null || value === '' ? '' : String(value));

function parseShift(raw: Raw): GuardShift {
  return {
    id: String(raw.id ?? ''),
    requestId: String(raw.request_id ?? ''),
    title: raw.request_title || 'Shift',
    siteName: raw.site_name || 'Site unavailable',
    status: lower(raw.instance_status),
    dateLocal: String(raw.shift_date_local ?? ''),
    start: parseWallClock(raw.shift_start_at_utc),
    end: parseWallClock(raw.shift_end_at_utc),
    staffed: toNumber(raw.slots_staffed),
    required: toNumber(raw.slots_required),
    clientActionRequired: !!raw.client_action_required,
    siteLatitude: coordinate(raw.site_location?.latitude),
    siteLongitude: coordinate(raw.site_location?.longitude),
  };
}

/** The shifts of one month that the signed-in guard can see, earliest first. */
export async function listGuardShifts(cursor: MonthCursor): Promise<GuardShift[]> {
  const { from, to } = monthRange(cursor);
  const page = await api.get<RawPage>(ENDPOINTS.dashboard.shifts, {
    query: { page: 1, rows: MONTH_ROWS, date_from: from, date_to: to },
  });
  return (page.items ?? [])
    .filter((item) => item.id)
    .map(parseShift)
    .sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
}

/** More upcoming shifts than a roster is ever copied to at once; the web lists the same number. */
const REQUEST_SHIFT_ROWS = 100;

/** One request's shifts from `fromDate` ("2026-03-12", at the site) on, earliest first. */
export async function listRequestShifts(requestId: string, fromDate: string): Promise<GuardShift[]> {
  const page = await api.get<RawPage>(ENDPOINTS.dashboard.shifts, {
    query: { page: 1, rows: REQUEST_SHIFT_ROWS, request_id: requestId, date_from: fromDate },
  });
  return (page.items ?? [])
    .filter((item) => item.id)
    .map(parseShift)
    .sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
}

export function shiftTone(shift: GuardShift): ShiftTone {
  switch (shift.status) {
    case 'in_progress':
      return 'success';
    case 'completed':
      return 'neutral';
    case 'cancelled':
    case 'expired':
      return 'danger';
    default:
      return shift.clientActionRequired || shift.status === 'partially_staffed' ? 'warning' : 'primary';
  }
}

export const SHIFT_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  partially_staffed: 'Needs guards',
  staffed: 'Staffed',
  in_progress: 'Live',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

/** Hours between a shift's start and end, 0 when either is missing. */
export function shiftHours(shift: GuardShift) {
  if (!shift.start || !shift.end) return 0;
  return Math.max(0, (shift.end.getTime() - shift.start.getTime()) / 3_600_000);
}

export const isOpenShift = (shift: GuardShift) => !['completed', 'cancelled', 'expired'].includes(shift.status);

export const SLOT_STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  reserved: 'Reserved',
  rostered: 'Guard assigned',
  unavailable: 'Guard unavailable',
  late_risk: 'Running late',
  arrival_pending: 'Arrival pending',
  client_confirmation_pending: 'Waiting for client',
  in_progress: 'In progress',
  completed: 'Completed',
  no_show_suspected: 'No-show suspected',
  no_show_confirmed: 'No-show',
  replacement_required: 'Needs replacement',
  cancelled: 'Cancelled',
};

function parseSlot(raw: Raw): ShiftSlot {
  return {
    id: String(raw.id ?? ''),
    number: toNumber(raw.slot_number),
    status: lower(raw.slot_status),
    guardName: String(raw.assigned_guard_name ?? ''),
    guardId: String(raw.assigned_guard_tenant_id ?? ''),
    coverageType: lower(raw.coverage_source_type),
    assignmentId: String(raw.parent_assignment_id ?? ''),
    coverageIndex: toNumber(raw.coverage_slot_index),
    rosterDueAt: parseServerTimestamp(raw.roster_due_at),
    rosteredAt: parseServerTimestamp(raw.rostered_at),
    arrivedAt: parseServerTimestamp(raw.arrived_at),
    confirmedAt: parseServerTimestamp(raw.client_confirmed_at),
    startedAt: parseServerTimestamp(raw.started_at),
    completedAt: parseServerTimestamp(raw.completed_at),
    unavailableAt: parseServerTimestamp(raw.guard_unavailable_reported_at),
    noShowAt: parseServerTimestamp(raw.no_show_confirmed_at),
    isReplacement: Boolean(raw.replacement_of_slot_id),
  };
}

/** The same sentence told to the guard on the position, with the next thing they can do. */
function ownSlotSummary(slot: ShiftSlot): string {
  switch (slot.status) {
    case 'no_show_confirmed':
      return 'You did not make it to the site. This shift is marked as a no-show.';
    case 'late_risk':
      return 'You did not check in within the grace period, so check-in is closed for this shift.';
    case 'unavailable':
      return 'You reported leave or being unavailable for this shift.';
    case 'replacement_required':
      return 'Another guard is being found to cover this position.';
    case 'cancelled':
      return 'This position was cancelled.';
  }
  if (slot.completedAt || slot.status === 'completed') return 'You checked out. Shift complete.';
  if (slot.startedAt || slot.status === 'in_progress') return 'You are on duty. Check out when the shift ends.';
  if (slot.confirmedAt) return 'The client confirmed your arrival. You can start the shift.';
  if (slot.arrivedAt) return 'You are checked in. You can start once the client confirms your arrival.';
  return 'Check in when you reach the site. Your location is checked against the site.';
}

/** The sentence about what has happened on a position, as the web's slot card words it. */
function slotSummary(slot: ShiftSlot): string {
  switch (slot.status) {
    case 'no_show_confirmed':
      return 'Guard did not make it to the site. This position is marked as a confirmed no-show.';
    case 'late_risk':
      return 'Guard did not make it to the site within the grace period. Normal check-in is no longer allowed.';
    case 'unavailable':
      return 'Guard reported leave or being unavailable for this shift before it started.';
    case 'replacement_required':
      return 'This position needs replacement cover because the original guard could not continue.';
  }
  if (slot.completedAt || slot.status === 'completed') return 'Guard checked out and completed this shift.';
  if (slot.startedAt || slot.status === 'in_progress') return 'Guard started the shift and is on duty now.';
  if (slot.confirmedAt) return 'Guard checked in and the client confirmed the arrival. Ready to start.';
  if (slot.arrivedAt) return 'Guard checked in at the site and is waiting for the client to confirm the arrival.';
  switch (slot.status) {
    case 'rostered':
      return 'A named guard is on this position. No check-in yet.';
    case 'reserved':
      return slot.guardId ? 'A guard is linked to this position. No check-in yet.' : 'Cover is reserved for this position. No guard named yet.';
    case 'open':
      return 'This position is still waiting for a guard.';
    case 'cancelled':
      return 'This position was cancelled.';
  }
  return 'No guard activity on this position yet.';
}

/** When the latest thing on a position happened, e.g. "Checked in 30 Nov 2026, 12:28". Empty when unknown. */
function slotDetail(slot: ShiftSlot, own: boolean): string {
  const at = (label: string, date: Date | null) => (date ? `${label} ${stamp(date)}` : '');
  // The guard's own note only carries the times of things that went wrong; the steps list the rest.
  if (own) {
    if (slot.noShowAt) return at('No-show confirmed', slot.noShowAt);
    return slot.status === 'unavailable' || slot.status === 'late_risk' ? at('Reported', slot.unavailableAt) : '';
  }
  if (slot.noShowAt || slot.status === 'no_show_confirmed') return at('No-show confirmed', slot.noShowAt);
  if (slot.unavailableAt || slot.status === 'unavailable' || slot.status === 'late_risk') return at('Reported', slot.unavailableAt);
  if (slot.completedAt || slot.status === 'completed') return at('Checked out', slot.completedAt);
  if (slot.startedAt || slot.status === 'in_progress') return at('Started', slot.startedAt);
  if (slot.confirmedAt) return at('Client confirmed', slot.confirmedAt);
  if (slot.arrivedAt) return at('Checked in', slot.arrivedAt);
  if (slot.rosteredAt) return at('Guard assigned', slot.rosteredAt);
  if (!slot.guardId) return at('Assign a guard by', slot.rosterDueAt);
  return '';
}

function slotActivityTone(slot: ShiftSlot): SlotActivityTone {
  if (slot.status === 'no_show_confirmed' || slot.status === 'replacement_required') return 'danger';
  if (slot.status === 'late_risk' || slot.status === 'unavailable') return 'warning';
  if (slot.completedAt || slot.status === 'completed') return 'neutral';
  if (slot.startedAt || slot.confirmedAt || slot.arrivedAt || slot.status === 'in_progress') return 'active';
  return 'neutral';
}

/**
 * What has happened on a position, for its note: missed check-in, no-show, checked in, on duty, done.
 * `own` words it for the guard on the position ("You checked in") instead of the client ("Guard checked in").
 */
export function slotActivity(slot: ShiftSlot, own = false): SlotActivity {
  return { summary: own ? ownSlotSummary(slot) : slotSummary(slot), detail: slotDetail(slot, own), tone: slotActivityTone(slot) };
}

/** One shift with the positions the signed-in guard can see on it. */
export async function getGuardShift(shiftId: string): Promise<GuardShiftDetail> {
  const response = await api.get<{ shift?: Raw; slots?: Raw[] }>(`${ENDPOINTS.dashboard.shifts}/${shiftId}`);
  return { shift: parseShift(response.shift ?? {}), slots: (response.slots ?? []).filter((slot) => slot.id).map(parseSlot) };
}

const BEFORE_START = ['reserved', 'rostered', 'client_confirmation_pending'];

export function slotStep(slot: ShiftSlot): SlotStep {
  if (slot.status === 'in_progress') return 'check_out';
  if (!BEFORE_START.includes(slot.status) || slot.startedAt) return 'none';
  if (!slot.arrivedAt) return 'check_in';
  return slot.confirmedAt ? 'start' : 'wait_for_client';
}

const slotUrl = (slotId: string, action: string) => `/api/shift-slots/${slotId}/${action}`;

/** The guard arrives: sends the phone's position, which the server checks against the site's geofence. */
export async function checkInToSlot(slotId: string, position: { latitude: number; longitude: number }) {
  await api.post(slotUrl(slotId, 'check-in'), { ...position, timezone: deviceTimezone() });
}

export async function startSlot(slotId: string) {
  await api.post(slotUrl(slotId, 'start'), { timezone: deviceTimezone() });
}

export async function checkOutOfSlot(slotId: string) {
  await api.post(slotUrl(slotId, 'check-out'), {});
}

/** A position a service provider can still put a named guard on: it covers the position and has not started. */
export const isRosterable = (slot: ShiftSlot) => slot.coverageType === 'service_provider' && ['reserved', 'rostered'].includes(slot.status);

/** Names one of the provider's guards for each position of a shift (`slotId` to guard tenant id). */
export async function rosterShift(shiftId: string, assignments: { slotId: string; guardId: string }[]) {
  await api.post(`${ENDPOINTS.dashboard.shifts}/${shiftId}/roster`, {
    assignments: assignments.map((item) => ({ slot_id: item.slotId, guard_tenant_id: item.guardId })),
  });
}
