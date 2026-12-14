import { AttendanceEventType } from '@prisma/client';

import { parseAttendanceDate } from './attendance-day.util';
import { PairablePunch, pairAttendancePunches, replayDay } from './attendance-pairing.util';

const { OFFICE_IN, OFFICE_OUT, FIELD_IN, FIELD_OUT, OFFICE_ACCESS } = AttendanceEventType;

/** A punch at a Manila wall-clock time, e.g. `punch('a', OFFICE_IN, '2026-06-25T08:00')`. */
function punch(id: string, eventType: AttendanceEventType, manilaTime: string): PairablePunch {
  return { id, eventType, timestamp: new Date(`${manilaTime}:00+08:00`) };
}

const JUNE_25 = parseAttendanceDate('2026-06-25');
const JUNE_26 = parseAttendanceDate('2026-06-26');

describe('pairAttendancePunches', () => {
  it('keeps a day shift on its own date', () => {
    const { assignments, days } = pairAttendancePunches([
      punch('in', OFFICE_IN, '2026-06-25T08:00'),
      punch('out', OFFICE_OUT, '2026-06-25T17:00'),
    ]);

    expect(assignments.get('in')).toEqual({ dayKey: JUNE_25, isOrphanOut: false });
    expect(assignments.get('out')).toEqual({ dayKey: JUNE_25, isOrphanOut: false });
    expect(days).toEqual([
      {
        dayKey: JUNE_25,
        firstInAt: new Date('2026-06-25T08:00:00+08:00'),
        openSessionStartAt: null,
        lastOutAt: new Date('2026-06-25T17:00:00+08:00'),
      },
    ]);
  });

  it('puts an overnight clock-out on the day of its clock-in', () => {
    const { assignments, days } = pairAttendancePunches([
      punch('in', FIELD_IN, '2026-06-25T22:00'),
      punch('tap', OFFICE_ACCESS, '2026-06-26T01:30'),
      punch('out', FIELD_OUT, '2026-06-26T06:00'),
    ]);

    expect(assignments.get('tap')?.dayKey).toEqual(JUNE_25);
    expect(assignments.get('out')).toEqual({ dayKey: JUNE_25, isOrphanOut: false });
    expect(days).toHaveLength(1);
    expect(days[0].lastOutAt).toEqual(new Date('2026-06-26T06:00:00+08:00'));
  });

  it('starts a new day for the next shift after an overnight one', () => {
    const { assignments } = pairAttendancePunches([
      punch('in-1', FIELD_IN, '2026-06-25T22:00'),
      punch('out-1', FIELD_OUT, '2026-06-26T06:00'),
      punch('in-2', FIELD_IN, '2026-06-26T22:00'),
    ]);

    expect(assignments.get('in-2')?.dayKey).toEqual(JUNE_26);
  });

  it('never reopens a closed day on a door tap', () => {
    const { assignments, days } = pairAttendancePunches([
      punch('in', OFFICE_IN, '2026-06-25T08:00'),
      punch('out', OFFICE_OUT, '2026-06-25T17:00'),
      punch('tap', OFFICE_ACCESS, '2026-06-25T18:30'),
    ]);

    expect(assignments.get('tap')?.dayKey).toEqual(JUNE_25);
    expect(days[0].openSessionStartAt).toBeNull();
    expect(days[0].lastOutAt).toEqual(new Date('2026-06-25T17:00:00+08:00'));
  });

  it('reopens a day on an app clock-in and closes it on the later clock-out', () => {
    const { days } = pairAttendancePunches([
      punch('in-1', OFFICE_IN, '2026-06-25T08:00'),
      punch('out-1', OFFICE_OUT, '2026-06-25T12:00'),
      punch('in-2', FIELD_IN, '2026-06-25T13:00'),
      punch('out-2', FIELD_OUT, '2026-06-25T17:30'),
    ]);

    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({
      firstInAt: new Date('2026-06-25T08:00:00+08:00'),
      openSessionStartAt: null,
      lastOutAt: new Date('2026-06-25T17:30:00+08:00'),
    });
  });

  it('starts a new day for an app clock-in after an overnight day closed', () => {
    const { assignments } = pairAttendancePunches([
      punch('in-1', FIELD_IN, '2026-06-25T22:00'),
      punch('out-1', FIELD_OUT, '2026-06-26T02:00'),
      punch('in-2', OFFICE_IN, '2026-06-26T07:00'),
    ]);

    expect(assignments.get('in-2')?.dayKey).toEqual(JUNE_26);
  });

  it('lets a same-day clock-in replace a session left open for over 16 hours', () => {
    const { assignments, days } = pairAttendancePunches([
      punch('in-1', OFFICE_IN, '2026-06-25T01:00'),
      punch('in-2', FIELD_IN, '2026-06-25T19:00'),
      punch('out', FIELD_OUT, '2026-06-25T22:00'),
    ]);

    expect(assignments.get('in-2')?.dayKey).toEqual(JUNE_25);
    expect(assignments.get('out')).toEqual({ dayKey: JUNE_25, isOrphanOut: false });
    expect(days).toHaveLength(1);
    expect(days[0].openSessionStartAt).toBeNull();
  });

  it('marks a clock-out with no clock-in as an orphan on its own date', () => {
    const { assignments, days } = pairAttendancePunches([punch('out', OFFICE_OUT, '2026-06-25T17:00')]);

    expect(assignments.get('out')).toEqual({ dayKey: JUNE_25, isOrphanOut: true });
    expect(days).toEqual([]);
  });

  it('marks a clock-out more than 16 hours after the clock-in as an orphan', () => {
    const { assignments, days } = pairAttendancePunches([
      punch('in', OFFICE_IN, '2026-06-25T08:00'),
      punch('out', OFFICE_OUT, '2026-06-26T00:30'),
    ]);

    expect(assignments.get('out')).toEqual({ dayKey: JUNE_26, isOrphanOut: true });
    expect(days[0].openSessionStartAt).toEqual(new Date('2026-06-25T08:00:00+08:00'));
  });

  it('accepts a clock-out exactly 16 hours after the clock-in', () => {
    const { assignments } = pairAttendancePunches([
      punch('in', OFFICE_IN, '2026-06-25T08:00'),
      punch('out', OFFICE_OUT, '2026-06-26T00:00'),
    ]);

    expect(assignments.get('out')).toEqual({ dayKey: JUNE_25, isOrphanOut: false });
  });

  it('closes a seed day still in progress before the re-paired punches', () => {
    const seed = replayDay(JUNE_25, [punch('in', FIELD_IN, '2026-06-25T21:00')]);

    const { assignments, days } = pairAttendancePunches([punch('out', FIELD_OUT, '2026-06-26T05:00')], [seed!]);

    expect(assignments.get('out')).toEqual({ dayKey: JUNE_25, isOrphanOut: false });
    expect(days[0].lastOutAt).toEqual(new Date('2026-06-26T05:00:00+08:00'));
  });

  it('orders punches by time before pairing them', () => {
    const { assignments } = pairAttendancePunches([
      punch('out', FIELD_OUT, '2026-06-26T06:00'),
      punch('in', FIELD_IN, '2026-06-25T22:00'),
    ]);

    expect(assignments.get('out')).toEqual({ dayKey: JUNE_25, isOrphanOut: false });
  });
});

describe('replayDay', () => {
  it('returns null for a day holding only clock-outs', () => {
    expect(replayDay(JUNE_25, [punch('out', OFFICE_OUT, '2026-06-25T17:00')])).toBeNull();
  });

  it('rebuilds an open day from a door tap', () => {
    expect(replayDay(JUNE_25, [punch('tap', OFFICE_ACCESS, '2026-06-25T08:05')])).toEqual({
      dayKey: JUNE_25,
      firstInAt: new Date('2026-06-25T08:05:00+08:00'),
      openSessionStartAt: new Date('2026-06-25T08:05:00+08:00'),
      lastOutAt: null,
    });
  });
});
