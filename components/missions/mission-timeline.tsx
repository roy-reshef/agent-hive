'use client'

/**
 * The Missions timeline: a Gantt above the mission cards.
 *
 * WHAT: one lane per mission with work in the span, in card order. A dot
 * marks your prompt and a diamond a cron, /loop or job notice; the bar after
 * it is the agent's work. A thin bar under it is a background job. Hover a
 * bar for its time and text; a click on a lane opens the mission like its card.
 * The span (2 h, 8 h, 24 h) is remembered in this browser.
 * WHY: the cards say where each mission stands now; the timeline shows when
 * you and the agents worked, and what ran while you were away.
 * WHY remembered: the page unmounts when you open a session, and the idle
 * return opens it again.
 */

import Link from 'next/link'
import type { CSSProperties } from 'react'
import { storedSetting } from '@/lib/stored-setting'
import {
  DEFAULT_TIMELINE_SPAN, parseTimelineSpan, TIMELINE_SPANS, timelineLanes, timelineSpan, timelineTicks, type TimelineBar,
} from '@/lib/hive/mission-timeline'
import { missionKey, missionName, type MissionRow } from '@/lib/hive/missions'
import { cn } from '@/lib/utils'

export const TIMELINE_SPAN_STORAGE_KEY = 'agenthive:missions-timeline-span'

const useTimelineSpan = storedSetting(TIMELINE_SPAN_STORAGE_KEY, DEFAULT_TIMELINE_SPAN, parseTimelineSpan)

/** The place of a bar or tick, as CSS variables (the one inline style the rules allow). */
function placeStyle(left: number, width = 0): CSSProperties {
  return { '--x': `${left}%`, '--w': `${width}%` } as CSSProperties
}

/** One bar: a turn (with its start mark) or a job. */
function Bar({ bar, className, mark }: { bar: TimelineBar; className: string; mark?: 'you' | 'self' }) {
  return (
    <span className={cn(className, bar.running && 'is-running')} style={placeStyle(bar.left, bar.width)} title={bar.title}>
      {mark && bar.startShown && <span className={cn('timeline-dot', `is-${mark}`)} />}
    </span>
  )
}

/**
 * The Gantt.
 *
 * @param rows   - The mission rows, in card order
 * @param nowMs  - The time now: the right edge
 * @param hrefOf - Where a click on a lane goes (the card's link)
 */
export function MissionTimeline({ rows, nowMs, hrefOf }: { rows: readonly MissionRow[]; nowMs: number; hrefOf: (row: MissionRow) => string }) {
  const [spanId, setSpanId] = useTimelineSpan()
  const lanes = timelineLanes(rows, timelineSpan(spanId).ms, nowMs)
  const ticks = timelineTicks(spanId, nowMs)

  return (
    <section className="card mission-timeline" aria-label="Timeline">
      <div className="timeline-head">
        <h2 className="timeline-title">Timeline</h2>
        <span className="timeline-legend" aria-hidden="true">
          <span><span className="timeline-dot is-you" /> your prompt</span>
          <span><span className="timeline-dot is-self" /> cron, /loop or job notice</span>
          <span><span className="timeline-key is-turn" /> agent works</span>
          <span><span className="timeline-key is-job" /> background job</span>
        </span>
        <div role="group" aria-label="Time span" className="seg is-small">
          {TIMELINE_SPANS.map((span) => (
            <button
              key={span.id}
              type="button"
              aria-pressed={spanId === span.id}
              onClick={() => setSpanId(span.id)}
              className={spanId === span.id ? 'seg-option is-active' : 'seg-option'}
            >
              {span.id}
            </button>
          ))}
        </div>
      </div>
      {lanes.length > 0 ? (
        <div className="timeline-lanes">
          <div className="timeline-axis" aria-hidden="true">
            <span />
            <span className="timeline-track">
              {ticks.map((tick) => <span key={tick.label} className="timeline-tick" style={placeStyle(tick.left)}>{tick.label}</span>)}
            </span>
          </div>
          {lanes.map((lane) => (
            <Link key={missionKey(lane.row.mission)} href={hrefOf(lane.row)} className="timeline-lane">
              <span className="timeline-name">{missionName(lane.row.mission)}</span>
              <span className="timeline-track">
                {ticks.map((tick) => <span key={tick.label} className="timeline-grid" style={placeStyle(tick.left)} />)}
                {lane.turns.map((bar, i) => <Bar key={`t${i}`} bar={bar} className="timeline-turn" mark={bar.byYou ? 'you' : 'self'} />)}
                {lane.jobs.map((bar, i) => <Bar key={`j${i}`} bar={bar} className="timeline-job" />)}
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="timeline-empty">No work in the last {spanId}.</p>
      )}
    </section>
  )
}
