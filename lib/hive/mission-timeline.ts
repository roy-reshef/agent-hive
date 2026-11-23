/**
 * Missions timeline rules: the time spans, where each bar sits, the time
 * ticks and the tooltips of the Gantt above the mission cards.
 *
 * WHAT: one lane per mission, in card order. A turn bar runs from the prompt
 * (or job notice) that started it to its last message, or to now while the
 * mission works. A job bar runs from the job's start to its end, or to now
 * while the live feed still lists it. Positions are in % of the track, with
 * now at the right edge.
 * WHY the live feed for running jobs: the transcript has no end for a job
 * that runs; the feed tells it from one that died with its session.
 */

import { formatClock } from '@/components/shell/header-clock'
import type { MissionJob, MissionTurn } from '@/types/missions'
import type { MissionRow } from './missions'

const MIN = 60_000
const HOUR = 60 * MIN

/** The spans you can pick, with the minutes between two time ticks. */
export const TIMELINE_SPANS = [
  { id: '2h', ms: 2 * HOUR, tickMin: 30 },
  { id: '8h', ms: 8 * HOUR, tickMin: 60 },
  { id: '24h', ms: 24 * HOUR, tickMin: 180 },
] as const

export type TimelineSpanId = (typeof TIMELINE_SPANS)[number]['id']

/** The span on the first visit: about one work day. */
export const DEFAULT_TIMELINE_SPAN: TimelineSpanId = '8h'

/** One bar on a lane. */
export interface TimelineBar {
  /** Start, in % of the track */
  left: number
  /** Length, in % of the track */
  width: number
  /** The tooltip */
  title: string
  /** It goes on now */
  running: boolean
  /** The start is in the span, so the bar shows its start mark */
  startShown: boolean
}

/** A turn bar: who started it. */
export interface TimelineTurnBar extends TimelineBar {
  byYou: boolean
}

/** The bars of one mission. */
export interface TimelineLane {
  row: MissionRow
  turns: TimelineTurnBar[]
  jobs: TimelineBar[]
}

/**
 * The span of an id; the default span for an unknown id.
 *
 * @param id - A span id, such as a saved one
 */
export function timelineSpan(id: string) {
  return TIMELINE_SPANS.find((span) => span.id === id) ?? TIMELINE_SPANS[1]
}

/**
 * A saved span id, or null when the text is not one (see storedSetting).
 *
 * @param raw - The saved text
 */
export function parseTimelineSpan(raw: string): TimelineSpanId | null {
  return TIMELINE_SPANS.some((span) => span.id === raw) ? (raw as TimelineSpanId) : null
}

/**
 * Where a time range sits on the track, cut to the span; null when it is out of the span.
 *
 * @param startMs - Its start
 * @param endMs   - Its end
 * @param sinceMs - The left edge of the track
 * @param nowMs   - The right edge of the track
 */
export function barPlace(startMs: number, endMs: number, sinceMs: number, nowMs: number): { left: number; width: number } | null {
  const from = Math.max(startMs, sinceMs)
  const to = Math.min(endMs, nowMs)
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return null
  const spanMs = nowMs - sinceMs
  return { left: ((from - sinceMs) / spanMs) * 100, width: ((to - from) / spanMs) * 100 }
}

/** "12:02-12:20", or "12:02-now". */
function rangeText(startMs: number, endMs: number | null): string {
  return `${formatClock(new Date(startMs))}-${endMs === null ? 'now' : formatClock(new Date(endMs))}`
}

/**
 * The tooltip of a turn bar.
 *
 * @param turn    - The turn
 * @param running - The mission works on it now
 */
export function turnTitle(turn: MissionTurn, running: boolean): string {
  const range = rangeText(Date.parse(turn.start), running ? null : Date.parse(turn.end))
  if (turn.byYou) return `${range} · You: ${turn.text}`
  return turn.text ? `${range} · Cron or /loop: ${turn.text}` : `${range} · A background job ended and woke the agent`
}

/**
 * The tooltip of a job bar.
 *
 * @param job     - The job
 * @param running - The live feed lists it
 */
export function jobTitle(job: MissionJob, running: boolean): string {
  const startMs = Date.parse(job.start)
  const when = job.end ? rangeText(startMs, Date.parse(job.end))
    : running ? rangeText(startMs, null) : `${formatClock(new Date(startMs))}, no end notice`
  return `${job.kind}: ${job.label} · ${when}`
}

/**
 * The lanes of the missions with work in the span, in card order.
 *
 * WHY no empty lanes: a mission with no work in the span adds a blank line;
 * its card is still below.
 *
 * @param rows   - The mission rows, in card order (see missionRows)
 * @param spanMs - The span length
 * @param nowMs  - The time now: the right edge
 */
export function timelineLanes(rows: readonly MissionRow[], spanMs: number, nowMs: number): TimelineLane[] {
  const sinceMs = nowMs - spanMs
  return rows.flatMap((row) => {
    const { turns, jobs } = row.mission.timeline
    const runningJobs = new Set(row.agent?.jobs.map((job) => job.key) ?? [])
    const latest = turns.at(-1)
    const turnBars = turns.flatMap((turn): TimelineTurnBar[] => {
      const running = turn === latest && row.state === 'working'
      const startMs = Date.parse(turn.start)
      const place = barPlace(startMs, running ? nowMs : Date.parse(turn.end), sinceMs, nowMs)
      return place ? [{ ...place, title: turnTitle(turn, running), running, startShown: startMs >= sinceMs, byYou: turn.byYou }] : []
    })
    const jobBars = jobs.flatMap((job): TimelineBar[] => {
      const running = job.end === null && runningJobs.has(job.key)
      const startMs = Date.parse(job.start)
      const endMs = job.end ? Date.parse(job.end) : running ? nowMs : startMs
      const place = barPlace(startMs, endMs, sinceMs, nowMs)
      return place ? [{ ...place, title: jobTitle(job, running), running, startShown: startMs >= sinceMs }] : []
    })
    return turnBars.length > 0 || jobBars.length > 0 ? [{ row, turns: turnBars, jobs: jobBars }] : []
  })
}

/**
 * The time ticks of the span: whole hours or half hours of local time, in % of the track.
 *
 * @param spanId - The span
 * @param nowMs  - The time now: the right edge
 */
export function timelineTicks(spanId: TimelineSpanId, nowMs: number): Array<{ left: number; label: string }> {
  const span = timelineSpan(spanId)
  const sinceMs = nowMs - span.ms
  const first = new Date(sinceMs)
  first.setMinutes(0, 0, 0)
  const ticks: Array<{ left: number; label: string }> = []
  for (let t = first.getTime(); t <= nowMs; t += 30 * MIN) {
    const date = new Date(t)
    if (t < sinceMs || (date.getHours() * 60 + date.getMinutes()) % span.tickMin !== 0) continue
    ticks.push({ left: ((t - sinceMs) / span.ms) * 100, label: formatClock(date) })
  }
  return ticks
}
