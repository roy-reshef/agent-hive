/**
 * Missions timeline rules: bars cut to the span, the open turn and the
 * running job reach now, empty lanes go, and the ticks fall on whole local
 * hours.
 */

import { describe, expect, it } from 'vitest'
import { formatClock } from '@/components/shell/header-clock'
import type { LiveAgent } from '@/types/hive'
import type { Mission, MissionTimeline } from '@/types/missions'
import {
  barPlace, jobTitle, parseTimelineSpan, timelineLanes, timelineSpan, timelineTicks, turnTitle, type TimelineLane,
} from './mission-timeline'
import type { MissionRow } from './missions'

const NOW = Date.parse('2026-11-22T12:00:00.000Z')
const MIN = 60_000
const HOUR = 60 * MIN
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString()
const clock = (minutes: number) => formatClock(new Date(NOW - minutes * MIN))

/** A row with only the fields the rules read. */
const row = (name: string, timeline: MissionTimeline, fields: Partial<MissionRow> = {}): MissionRow => ({
  mission: { name, timeline } as Mission, agent: null, state: 'idle', waitMs: null,
  news: { prompts: 0, files: 0, seenAtMs: null }, promptsAfterRecap: null, muted: false, ...fields,
})

/** The bars of a lane, rounded, without the tooltips. */
const shape = (lane: TimelineLane) => ({
  turns: lane.turns.map((bar) => [Math.round(bar.left), Math.round(bar.width), bar.byYou, bar.running, bar.startShown]),
  jobs: lane.jobs.map((bar) => [Math.round(bar.left), Math.round(bar.width), bar.running]),
})

describe('barPlace', () => {
  it('places a range in % of the span and cuts it to the span', () => {
    const since = NOW - 100 * MIN
    expect(barPlace(NOW - 50 * MIN, NOW - 25 * MIN, since, NOW)).toEqual({ left: 50, width: 25 })
    expect(barPlace(NOW - 200 * MIN, NOW - 90 * MIN, since, NOW)).toEqual({ left: 0, width: 10 })
    expect(barPlace(NOW - 300 * MIN, NOW - 200 * MIN, since, NOW)).toBeNull()
    expect(barPlace(NaN, NOW, since, NOW)).toBeNull()
  })
})

describe('timelineLanes', () => {
  const turn = (start: number, end: number, byYou = true, text = 'go') => ({ start: ago(start), end: ago(end), byYou, text })

  it('keeps the card order and leaves out a mission with no work in the span', () => {
    const lanes = timelineLanes([
      row('b', { turns: [turn(30, 15)], jobs: [] }),
      row('quiet', { turns: [turn(600, 590)], jobs: [] }),
      row('a', { turns: [turn(120, 60, false, '')], jobs: [] }),
    ], 2 * HOUR, NOW)
    expect(lanes.map((lane) => lane.row.mission.name)).toEqual(['b', 'a'])
    expect(shape(lanes[0]).turns).toEqual([[75, 13, true, false, true]])
    expect(shape(lanes[1]).turns).toEqual([[0, 50, false, false, true]])
  })

  it('runs the newest turn to now while the mission works, and hides the start mark of a cut turn', () => {
    const [lane] = timelineLanes([
      row('w', { turns: [turn(150, 100), turn(30, 29)], jobs: [] }, { state: 'working' }),
    ], 2 * HOUR, NOW)
    expect(shape(lane).turns).toEqual([[0, 17, true, false, false], [75, 25, true, true, true]])
  })

  it('runs a job to now while the feed lists it, and shows a job with no end as a mark', () => {
    const job = (key: string, start: number, end: number | null) =>
      ({ key, kind: 'bash' as const, label: 'Watch CI', start: ago(start), end: end === null ? null : ago(end) })
    const [lane] = timelineLanes([
      row('j', { turns: [], jobs: [job('done', 60, 30), job('live', 30, null), job('dead', 90, null)] },
        { agent: { jobs: [{ key: 'live' }] } as unknown as LiveAgent }),
    ], 2 * HOUR, NOW)
    expect(shape(lane).jobs).toEqual([[50, 25, false], [75, 25, true], [25, 0, false]])
  })
})

describe('tooltips', () => {
  it('says who started a turn, and when it ran', () => {
    expect(turnTitle({ start: ago(30), end: ago(20), byYou: true, text: 'fix it' }, false)).toBe(`${clock(30)}-${clock(20)} · You: fix it`)
    expect(turnTitle({ start: ago(30), end: ago(20), byYou: false, text: 'check' }, true)).toBe(`${clock(30)}-now · Cron or /loop: check`)
    expect(turnTitle({ start: ago(30), end: ago(20), byYou: false, text: '' }, false))
      .toBe(`${clock(30)}-${clock(20)} · A background job ended and woke the agent`)
  })

  it('says what a job did, and when it ran', () => {
    const job = { key: 'k', kind: 'bash' as const, label: 'Watch CI', start: ago(30), end: null }
    expect(jobTitle({ ...job, end: ago(10) }, false)).toBe(`bash: Watch CI · ${clock(30)}-${clock(10)}`)
    expect(jobTitle(job, true)).toBe(`bash: Watch CI · ${clock(30)}-now`)
    expect(jobTitle(job, false)).toBe(`bash: Watch CI · ${clock(30)}, no end notice`)
  })
})

describe('spans and ticks', () => {
  it('reads a saved span, and falls back to 8 h', () => {
    expect(parseTimelineSpan('24h')).toBe('24h')
    expect(parseTimelineSpan('3h')).toBeNull()
    expect(timelineSpan('3h').id).toBe('8h')
  })

  it('puts a tick on each whole local hour (8 h) or each third hour (24 h)', () => {
    const now = new Date(2026, 10, 22, 12, 20).getTime()
    const eight = timelineTicks('8h', now)
    expect(eight.map((tick) => tick.label)).toEqual(['05:00', '06:00', '07:00', '08:00', '09:00', '10:00', '11:00', '12:00'])
    expect(eight[0].left).toBeCloseTo((40 / 480) * 100)
    expect(timelineTicks('24h', now).map((tick) => tick.label)).toEqual(['15:00', '18:00', '21:00', '00:00', '03:00', '06:00', '09:00', '12:00'])
    expect(timelineTicks('2h', now).map((tick) => tick.label)).toEqual(['10:30', '11:00', '11:30', '12:00'])
  })
})
