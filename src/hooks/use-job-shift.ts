import { useEffect, useState } from 'react';

import { listRequestShifts } from '@/services/guard-shifts';
import type { GuardJob } from '@/types/job';
import type { GuardShift } from '@/types/shift';

const DAY_MS = 24 * 60 * 60 * 1000;

/** "2026-11-29": a day before `date` on the phone's calendar, so a site in another timezone can't fall outside it. */
function dayBefore(date: Date) {
  const day = new Date(date.getTime() - DAY_MS);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

const startMs = (shift: GuardShift) => shift.start?.getTime() ?? 0;

/**
 * The shift a job is carried out in. A one-off job or a shift replacement has the shift that starts when the
 * job does; a job on a schedule has many, so this is the one running now or next, or the last once all are over.
 */
function pickShift(job: GuardJob, shifts: GuardShift[]): GuardShift | null {
  if (shifts.length === 0) return null;
  const scheduled = job.scope === 'request' && job.hasSchedule;
  if (!scheduled && job.start) {
    const target = job.start.getTime();
    return shifts.reduce((best, shift) => (Math.abs(startMs(shift) - target) < Math.abs(startMs(best) - target) ? shift : best));
  }
  const now = Date.now();
  return shifts.find((shift) => (shift.end?.getTime() ?? startMs(shift)) >= now) ?? shifts[shifts.length - 1];
}

/** The id of the job's shift, for a "View shift details" link. Null until loaded, or when the job has none. */
export function useJobShift(job: GuardJob | null, enabled: boolean): string | null {
  const [found, setFound] = useState<{ jobId: string; shiftId: string } | null>(null);
  const requestId = enabled ? job?.requestId : undefined;

  useEffect(() => {
    if (!job || !requestId) return;
    let active = true;
    const scheduled = job.scope === 'request' && job.hasSchedule;
    // A schedule's past shifts don't matter, so start from today; otherwise from the job's own start.
    const from = new Date(Math.max(job.start?.getTime() ?? Date.now(), scheduled ? Date.now() : 0));
    listRequestShifts(requestId, dayBefore(from))
      .then((shifts) => {
        const shift = active ? pickShift(job, shifts) : null;
        if (active) setFound(shift ? { jobId: job.id, shiftId: shift.id } : null);
      })
      .catch(() => active && setFound(null));
    return () => {
      active = false;
    };
  }, [job, requestId]);

  return found && found.jobId === job?.id ? found.shiftId : null;
}
