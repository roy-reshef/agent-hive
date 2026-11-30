/**
 * Attention metrics: how long the agents waited for you, from the metrics log.
 *
 * WHAT: the phase rows (agent_phases) become spans, a span that waits for you
 * becomes a wait, and the waits of a period give the numbers of the Metrics
 * tab (types/overview AttentionMetrics).
 * WHY a finished turn ends at your look, not at your next prompt: an agent
 * waits for your next prompt most of the time. A look at its session page is
 * when you stop missing it. A turn ended with no look (you answered in a
 * terminal tab, or claude went on by itself) has no known end.
 * WHY a question or a permission prompt ends at your answer: the agent does
 * nothing until then.
 * WHY the median: one turn that waits over a night would be most of an average.
 * WHY a restart does not split a wait: ingest writes a 'gone' row when it
 * stops, and after the start the agent has the same phase with the same start.
 * The phase row after a 'gone' row starts at that row, so the time while
 * ingest was off counts in the wait, also as time live.
 * Known limits: a permission prompt that is open during a restart is two
 * waits; a muted session waits like any other (mute is in the browser only).
 *
 * @module ingest/metrics/attention-metrics
 */

import type { AgentPhase, PhaseRow } from '../db/metrics-log.js';
import { METRICS_LATE_MS, type AttentionMetrics, type AttentionMetricsResponse, type TimeWindow, type WaitStats } from '../../types/overview.js';

/** One phase of one session; the phases of a session follow each other. */
export interface PhaseSpan {
  sessionId: string;
  phase: AgentPhase;
  /** The agent's stateSince at the first row */
  since: string | null;
  startMs: number;
  /** Null while it goes on */
  endMs: number | null;
  /** The phase that ended it; null while it goes on */
  endedBy: AgentPhase | null;
}

/** A time an agent waited for you. */
export interface Wait {
  kind: 'seen' | 'answered';
  startMs: number;
  /** When you looked (seen) or answered (answered); null when that is not known */
  doneMs: number | null;
  /** When it stopped being open: the look, the answer, or the end of the phase (now when it goes on) */
  untilMs: number;
}

/**
 * The phase spans of the rows.
 *
 * @param rows - The rows, in time order for each session, one session after the other
 */
export function phaseSpans(rows: readonly PhaseRow[]): PhaseSpan[] {
  const spans: PhaseSpan[] = [];
  rows.forEach((row, i) => {
    const before = rows[i - 1]?.sessionId === row.sessionId ? rows[i - 1] : undefined;
    const last = spans.at(-1);
    const open = last?.sessionId === row.sessionId ? last : undefined;
    const at = Date.parse(row.at);
    if (open && open.endMs === null) {
      open.endMs = at;
      open.endedBy = row.phase;
    }
    if (row.phase === 'gone') return;
    const goesOn = before?.phase === 'gone' && open?.phase === row.phase && row.since !== null && open.since === row.since;
    if (goesOn) {
      open!.endMs = null;
      open!.endedBy = null;
      return;
    }
    spans.push({ sessionId: row.sessionId, phase: row.phase, since: row.since, startMs: at, endMs: null, endedBy: null });
  });
  return spans;
}

/**
 * The waits of the spans.
 *
 * @param spans - The spans (phaseSpans)
 * @param looks - Session id -> when you looked at its page, ms, oldest first
 * @param nowMs - The time now: the end of a wait that goes on
 */
export function waitsOf(spans: readonly PhaseSpan[], looks: ReadonlyMap<string, readonly number[]>, nowMs: number): Wait[] {
  return spans.flatMap((span): Wait[] => {
    const endMs = span.endMs ?? nowMs;
    switch (span.phase) {
      case 'turn_done': {
        const look = (looks.get(span.sessionId) ?? []).find((at) => at >= span.startMs && at <= endMs) ?? null;
        return [{ kind: 'seen', startMs: span.startMs, doneMs: look, untilMs: look ?? endMs }];
      }
      case 'question':
      case 'permission': {
        // A 'gone' ends it with no answer: the agent or ingest stopped.
        const answer = span.endedBy && span.endedBy !== 'gone' ? span.endMs : null;
        return [{ kind: 'answered', startMs: span.startMs, doneMs: answer, untilMs: answer ?? endMs }];
      }
      default:
        return [];
    }
  });
}

/**
 * The numbers of the waits of one kind.
 *
 * @param waits - The waits of one kind
 */
export function waitStats(waits: readonly Wait[]): WaitStats {
  const lengths = waits
    .flatMap((wait) => (wait.doneMs === null ? [] : [Math.max(0, wait.doneMs - wait.startMs)]))
    .sort((a, b) => a - b);
  const mid = lengths.length >> 1;
  return {
    count: lengths.length,
    unfinished: waits.length - lengths.length,
    medianMs: lengths.length === 0 ? null
      : lengths.length % 2 === 1 ? lengths[mid]
        : Math.round((lengths[mid - 1] + lengths[mid]) / 2),
    longestMs: lengths.at(-1) ?? null,
    late: lengths.filter((ms) => ms >= METRICS_LATE_MS).length,
  };
}

/**
 * The most intervals open at one moment of a time range.
 *
 * WHY an end before a start at the same time: a session whose interval ends
 * when the next one starts is one, not two.
 *
 * @param intervals - The intervals
 * @param fromMs    - Start of the range
 * @param toMs      - End of the range
 */
export function mostAtOnce(intervals: ReadonlyArray<{ startMs: number; untilMs: number }>, fromMs: number, toMs: number): number {
  const edges = intervals.flatMap(({ startMs, untilMs }) => {
    const start = Math.max(startMs, fromMs);
    const end = Math.min(untilMs, toMs);
    return start < end ? [[start, 1], [end, -1]] : [];
  });
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return edges.reduce(
    ({ now, most }, [, step]) => ({ now: now + step, most: Math.max(most, now + step) }),
    { now: 0, most: 0 },
  ).most;
}

/**
 * The numbers of one time range. A wait is in the range of its start; the
 * most-at-once numbers look at every moment of the range.
 *
 * @param waits  - All waits
 * @param live   - When each agent was live
 * @param fromMs - Start of the range
 * @param toMs   - End of the range
 */
function metricsOf(waits: readonly Wait[], live: ReadonlyArray<{ startMs: number; untilMs: number }>, fromMs: number, toMs: number): AttentionMetrics {
  const inRange = (kind: Wait['kind']) =>
    waits.filter((wait) => wait.kind === kind && wait.startMs >= fromMs && wait.startMs < toMs);
  return {
    seen: waitStats(inRange('seen')),
    answered: waitStats(inRange('answered')),
    mostUnseen: mostAtOnce(waits.filter((wait) => wait.kind === 'seen'), fromMs, toMs),
    mostLive: mostAtOnce(live, fromMs, toMs),
  };
}

/** The days of each window. */
const WINDOW_DAYS: Record<TimeWindow, number> = { today: 1, '7d': 7, '30d': 30 };

/**
 * The local midnights of the window, oldest first, with the next midnight last.
 *
 * @param window - The window
 * @param nowMs  - The time now
 */
export function windowMidnights(window: TimeWindow, nowMs: number): Date[] {
  const days = WINDOW_DAYS[window];
  return Array.from({ length: days + 1 }, (_, i) => {
    const day = new Date(nowMs);
    day.setHours(0, 0, 0, 0);
    // WHY setDate: it steps over a day of 23 or 25 h (DST) right.
    day.setDate(day.getDate() - (days - 1) + i);
    return day;
  });
}

/** A local day as YYYY-MM-DD. */
function dayKey(day: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/**
 * The numbers of the Metrics tab.
 *
 * @param rows   - Every phase row of the scope (readPhases)
 * @param looks  - Every look of the scope (readLooks)
 * @param window - The window
 * @param nowMs  - The time now
 */
export function attentionMetrics(
  rows: readonly PhaseRow[],
  looks: ReadonlyMap<string, readonly number[]>,
  window: TimeWindow,
  nowMs: number,
): AttentionMetricsResponse {
  const spans = phaseSpans(rows);
  const waits = waitsOf(spans, looks, nowMs);
  const live = spans.map((span) => ({ startMs: span.startMs, untilMs: span.endMs ?? nowMs }));
  const midnights = windowMidnights(window, nowMs).map((day) => day.getTime());
  const at = (i: number) => [midnights[i], midnights[i + 1]] as const;
  const since = rows.reduce<number | null>((first, row) => Math.min(first ?? Infinity, Date.parse(row.at)), null);
  return {
    since: since === null ? null : new Date(since).toISOString(),
    totals: metricsOf(waits, live, midnights[0], midnights[midnights.length - 1]),
    days: midnights.slice(0, -1).map((from, i) => ({ date: dayKey(new Date(from)), ...metricsOf(waits, live, ...at(i)) })),
  };
}
