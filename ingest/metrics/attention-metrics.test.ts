/**
 * Attention metrics tests
 *
 * WHY: the Metrics tab says if AgentHive meets its goal. A wait counted
 * twice after a restart, a look from before the turn ended, or a night in
 * an average would make the numbers say the wrong thing.
 */

import { describe, expect, it } from 'vitest';
import type { PhaseRow } from '../db/metrics-log.js';
import { METRICS_LATE_MS } from '../../types/overview.js';
import { MISSION_LATE_MS } from '../../lib/hive/missions.js';
import { attentionMetrics, mostAtOnce, phaseSpans, waitsOf, waitStats, windowMidnights, type Wait } from './attention-metrics.js';

/** A local time on 2026-11-29, as ms. */
const ms = (hour: number, minute = 0, second = 0) => new Date(2026, 10, 29, hour, minute, second).getTime();
const iso = (t: number) => new Date(t).toISOString();
const row = (sessionId: string, phase: PhaseRow['phase'], at: number, since: number | null = at): PhaseRow => ({ sessionId, phase, at: iso(at), since: since === null ? null : iso(since) });

describe('METRICS_LATE_MS', () => {
  it('is the late limit of the Missions cards', () => {
    expect(METRICS_LATE_MS).toBe(MISSION_LATE_MS);
  });
});

describe('phaseSpans', () => {
  it('ends each phase at the next row of its session, and leaves the last one open', () => {
    expect(phaseSpans([row('a', 'working', ms(10)), row('a', 'turn_done', ms(11)), row('b', 'working', ms(10, 30))])).toEqual([
      { sessionId: 'a', phase: 'working', since: iso(ms(10)), startMs: ms(10), endMs: ms(11), endedBy: 'turn_done' },
      { sessionId: 'a', phase: 'turn_done', since: iso(ms(11)), startMs: ms(11), endMs: null, endedBy: null },
      { sessionId: 'b', phase: 'working', since: iso(ms(10, 30)), startMs: ms(10, 30), endMs: null, endedBy: null },
    ]);
  });

  it('goes on after a restart when the same phase has the same start, and ends at the next row', () => {
    const spans = phaseSpans([
      row('a', 'turn_done', ms(11)), row('a', 'gone', ms(12), null), row('a', 'turn_done', ms(12), ms(11)), row('a', 'working', ms(13)),
    ]);
    expect(spans.map((span) => [span.phase, span.startMs, span.endMs, span.endedBy])).toEqual([
      ['turn_done', ms(11), ms(13), 'working'], ['working', ms(13), null, null],
    ]);
  });

  it('starts a new phase after a restart when the turn is another one', () => {
    const spans = phaseSpans([row('a', 'turn_done', ms(11)), row('a', 'gone', ms(12), null), row('a', 'turn_done', ms(14))]);
    expect(spans.map((span) => [span.startMs, span.endMs, span.endedBy])).toEqual([
      [ms(11), ms(12), 'gone'], [ms(14), null, null],
    ]);
  });

  it('gives no span for a gone row', () => {
    expect(phaseSpans([row('a', 'gone', ms(11), null)])).toEqual([]);
  });
});

describe('waitsOf', () => {
  const now = ms(20);

  it('ends a finished turn at your first look after it, not at a look before it', () => {
    const spans = phaseSpans([row('a', 'turn_done', ms(11)), row('a', 'working', ms(15))]);
    const looks = new Map([['a', [ms(10), ms(12), ms(13)]]]);
    expect(waitsOf(spans, looks, now)).toEqual([{ kind: 'seen', startMs: ms(11), doneMs: ms(12), untilMs: ms(12) }]);
  });

  it('gives a finished turn with no look no known end: ended by a new turn, or still open', () => {
    const ended = phaseSpans([row('a', 'turn_done', ms(11)), row('a', 'working', ms(12))]);
    expect(waitsOf(ended, new Map(), now)).toEqual([{ kind: 'seen', startMs: ms(11), doneMs: null, untilMs: ms(12) }]);
    const open = phaseSpans([row('a', 'turn_done', ms(11))]);
    expect(waitsOf(open, new Map(), now)).toEqual([{ kind: 'seen', startMs: ms(11), doneMs: null, untilMs: now }]);
  });

  it('ends a question and a permission prompt at the next phase; a gone is no answer', () => {
    const answered = phaseSpans([row('a', 'permission', ms(11)), row('a', 'working', ms(11, 5)), row('b', 'question', ms(12)), row('b', 'gone', ms(13), null)]);
    expect(waitsOf(answered, new Map(), now)).toEqual([
      { kind: 'answered', startMs: ms(11), doneMs: ms(11, 5), untilMs: ms(11, 5) },
      { kind: 'answered', startMs: ms(12), doneMs: null, untilMs: ms(13) },
    ]);
  });

  it('is no wait while the agent works, is new, or was stopped by you', () => {
    const spans = phaseSpans([row('a', 'working', ms(11)), row('b', 'new_session', ms(11)), row('c', 'interrupted', ms(11))]);
    expect(waitsOf(spans, new Map(), now)).toEqual([]);
  });
});

describe('waitStats', () => {
  const wait = (minutes: number | null): Wait => ({ kind: 'seen', startMs: 0, doneMs: minutes === null ? null : minutes * 60_000, untilMs: 0 });

  it('gives the median, the longest, the late ones, and the ones with no known end', () => {
    expect(waitStats([wait(1), wait(30), wait(5), wait(4), wait(null)])).toEqual({
      count: 4, unfinished: 1, medianMs: 4.5 * 60_000, longestMs: 30 * 60_000, late: 2,
    });
    expect(waitStats([wait(3), wait(1), wait(2)]).medianMs).toBe(2 * 60_000);
  });

  it('is empty with no wait', () => {
    expect(waitStats([])).toEqual({ count: 0, unfinished: 0, medianMs: null, longestMs: null, late: 0 });
  });
});

describe('mostAtOnce', () => {
  const at = (startMs: number, untilMs: number) => ({ startMs, untilMs });

  it('counts the intervals open at the same moment, only inside the range', () => {
    const intervals = [at(0, 10), at(5, 20), at(8, 9), at(30, 40)];
    expect(mostAtOnce(intervals, 0, 100)).toBe(3);
    expect(mostAtOnce(intervals, 10, 30)).toBe(1);
    expect(mostAtOnce(intervals, 30, 100)).toBe(1);
    expect(mostAtOnce([], 0, 100)).toBe(0);
  });

  it('counts an interval that starts when another ends as one at a time', () => {
    expect(mostAtOnce([at(0, 10), at(10, 20)], 0, 100)).toBe(1);
  });
});

describe('windowMidnights', () => {
  it('gives one day for today, 7 for 7d and 30 for 30d, each from local midnight to the next one', () => {
    const now = ms(15);
    expect(windowMidnights('today', now).map((day) => day.getTime())).toEqual([ms(0), new Date(2026, 10, 30).getTime()]);
    const week = windowMidnights('7d', now);
    expect(week).toHaveLength(8);
    expect(week.at(-1)!.getTime()).toBe(new Date(2026, 10, 30).getTime());
    expect(week[0].getTime()).toBe(new Date(2026, 10, 23).getTime());
    expect(windowMidnights('30d', now)).toHaveLength(31);
  });
});

describe('attentionMetrics', () => {
  it('gives the totals of the window and one entry for each local day', () => {
    const before = (hour: number, minute = 0) => new Date(2026, 10, 28, hour, minute).getTime();
    const rows = [
      row('a', 'turn_done', before(22)), row('a', 'working', before(22, 30)),
      row('a', 'turn_done', ms(10)), row('a', 'working', ms(10, 30)),
      row('b', 'permission', ms(9)), row('b', 'working', ms(9, 2)), row('b', 'turn_done', ms(10)),
    ];
    const looks = new Map([['a', [before(22, 10), ms(10, 20)]], ['b', [ms(11)]]]);
    const { since, totals, days } = attentionMetrics(rows, looks, '7d', ms(15));
    expect(since).toBe(iso(before(22)));
    expect(days.map((day) => day.date)).toEqual([
      '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29',
    ]);
    // 28 Nov: one look after 10 min. 29 Nov: 20 min and 60 min, and a 2 min prompt.
    expect(days[5]).toMatchObject({ seen: { count: 1, medianMs: 10 * 60_000, late: 1 }, mostUnseen: 1, mostLive: 1 });
    expect(days[6]).toMatchObject({ seen: { count: 2, medianMs: 40 * 60_000 }, answered: { count: 1, medianMs: 2 * 60_000 }, mostUnseen: 2, mostLive: 2 });
    expect(totals.seen).toMatchObject({ count: 3, longestMs: 60 * 60_000 });
    expect(totals).toMatchObject({ mostUnseen: 2, mostLive: 2, answered: { late: 0 } });
    // A wait counts on the day it starts.
    expect(days[4].seen.count).toBe(0);
  });

  it('is empty with no rows', () => {
    const { since, totals, days } = attentionMetrics([], new Map(), 'today', ms(15));
    expect(since).toBeNull();
    expect(days).toHaveLength(1);
    expect(totals).toMatchObject({ mostUnseen: 0, mostLive: 0, seen: { count: 0 }, answered: { medianMs: null } });
  });
});
