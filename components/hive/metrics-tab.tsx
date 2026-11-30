'use client'

/**
 * Metrics tab of the bottom panel: how long agents waited for you.
 *
 * WHAT: the tab's own period on top, then four numbers of the period (left)
 * and a chart with one bar per day of the number you picked (right), for the
 * profile. The numbers come from ingest (ingest/metrics/attention-metrics.ts).
 * WHY: the goal of AgentHive is fewer context switches; these numbers say if
 * a wait of an agent costs you less time over the weeks.
 * WHY a bar per day, and no chart for Today: a day holds 5 to 20 waits, and
 * their median per hour would say nothing.
 */

import { useState } from 'react'
import { HelpTip } from '@/components/ui/help-tip'
import { TimeWindowSelector, storedPeriod } from '@/components/ui/time-window-selector'
import { useAttentionMetrics } from '@/lib/agent-tools/client-hooks'
import type { AgentToolId } from '@/lib/agent-tools/types'
import { DASH } from '@/lib/format'
import { cn } from '@/lib/utils'
import { METRICS_LATE_MS, type AttentionMetrics, type AttentionMetricsDay, type AttentionMetricsResponse, type TimeWindow } from '@/types/overview'
import { axisTicks, dayTick } from './token-usage'

export const METRICS_PERIOD_STORAGE_KEY = 'agenthive:metrics-period'

/** The Metrics tab's period; only this tab follows it. */
const useMetricsPeriod = storedPeriod(METRICS_PERIOD_STORAGE_KEY)

/** The numbers of the tab, in list order. */
export type MetricKey = 'seen' | 'answered' | 'mostUnseen' | 'mostLive'

const LATE_TEXT = `${Math.round(METRICS_LATE_MS / 60_000)} min`

/**
 * A wait in words: 45 s, 12 min, 1.5 h.
 *
 * @param ms - The wait
 */
export function waitLengthText(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 90) return `${seconds} s`
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`
  return `${(seconds / 3600).toFixed(1)} h`
}

const EMPTY_STATS = { count: 0, unfinished: 0, medianMs: null, longestMs: null, late: 0 }
const EMPTY: AttentionMetrics = { seen: EMPTY_STATS, answered: EMPTY_STATS, mostUnseen: 0, mostLive: 0 }

/** One number of the list. */
export interface MetricPart {
  key: MetricKey
  label: string
  value: string
  /** Short extra, such as "8 late"; '' when there is none */
  note: string
  /** Hover text: what the number means and its counts */
  title: string
}

/** What one wait metric counts, in words. */
function waitTitle(what: string, stats: AttentionMetrics['seen']): string {
  if (stats.count === 0 && stats.unfinished === 0) return `${what} None in this period.`
  const parts = [
    stats.count > 0 ? `${stats.count} with a known end: the middle one ${waitLengthText(stats.medianMs ?? 0)}, the longest ${waitLengthText(stats.longestMs ?? 0)}, ${stats.late} of ${LATE_TEXT} or more.` : '',
    stats.unfinished > 0 ? `${stats.unfinished} with no known end.` : '',
  ].filter(Boolean)
  return `${what} ${parts.join(' ')}`
}

/**
 * The four numbers of the list.
 *
 * @param totals - The numbers of the period; null when not known (dashes)
 */
export function metricParts(totals: AttentionMetrics | null): MetricPart[] {
  const { seen, answered, mostUnseen, mostLive } = totals ?? EMPTY
  const wait = (key: MetricKey, label: string, stats: AttentionMetrics['seen'], what: string): MetricPart => ({
    key,
    label,
    value: totals && stats.medianMs !== null ? waitLengthText(stats.medianMs) : DASH,
    note: totals && stats.late > 0 ? `${stats.late} late` : '',
    title: waitTitle(what, stats),
  })
  return [
    wait('seen', 'Turn done to seen', seen, 'A finished turn, until you first looked at its session page.'),
    wait('answered', 'Waited for your answer', answered, 'A question or a permission prompt, until you answered.'),
    { key: 'mostUnseen', label: 'Most not seen at once', value: totals ? String(mostUnseen) : DASH, note: '', title: 'The most finished turns you had not looked at yet, at one moment.' },
    { key: 'mostLive', label: 'Most agents live at once', value: totals ? String(mostLive) : DASH, note: '', title: 'The most agents that were live (working or waiting), at one moment.' },
  ]
}

/**
 * The value of one metric of a day; null when the log did not run yet that
 * day, so a day with no data is no bar and not a 0.
 *
 * @param day      - The day
 * @param key      - The metric
 * @param sinceDay - The local day the log starts, YYYY-MM-DD
 */
export function metricValue(day: AttentionMetricsDay, key: MetricKey, sinceDay: string): number | null {
  if (day.date < sinceDay) return null
  return key === 'mostUnseen' || key === 'mostLive' ? day[key] : day[key].medianMs
}

/** The text of one value: a length for the waits, a count for the others. */
export function metricText(value: number, key: MetricKey): string {
  return key === 'mostUnseen' || key === 'mostLive' ? String(value) : waitLengthText(value)
}

/** The local day of an ISO time, YYYY-MM-DD: the key of the days of the answer. */
function localDay(iso: string): string {
  const date = new Date(iso)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** The hover text of one bar. */
function barTitle(day: AttentionMetricsDay, key: MetricKey, value: number | null): string {
  const date = day.date.replace(/-/g, '/')
  if (value === null) return `${date}: no data`
  const waits = key === 'seen' ? day.seen : key === 'answered' ? day.answered : null
  const detail = waits ? ` (${waits.count} waits, ${waits.late} late)` : ''
  return `${date}: ${metricText(value, key)}${detail}`
}

/**
 * The bar chart of one metric, one bar per day.
 * WHY HTML bars: a bar is a box with a height, and the hover text per day
 * needs no drawing code.
 */
function MetricsChart({ days, metric, sinceDay, window }: {
  days: readonly AttentionMetricsDay[]
  metric: MetricKey
  sinceDay: string
  window: TimeWindow
}) {
  const part = metricParts(null).find((p) => p.key === metric)!
  const values = days.map((day) => metricValue(day, metric, sinceDay))
  const known = values.filter((value): value is number => value !== null)
  const peak = Math.max(...known, 0)
  const peakDay = days[values.findIndex((value) => value === peak && peak > 0)]
  const ticks = axisTicks(days.map((day) => dayTick(day.date)))
  const windowText = window === '7d' ? '7D' : '30D'
  return (
    <div className="metrics-chart">
      <div className="card-head">
        <span className="card-title">
          {`${part.label}, per day, ${windowText}`}
          <HelpTip topic="Metrics">
            <p>Turn done to seen: from the end of an agent&apos;s turn until you first look at its session page. Waited for your answer: a question or a permission prompt, until you answer. Both show the median of the waits; late is {LATE_TEXT} or more. A wait counts on the day it starts.</p>
            <p>The other two are the most at one moment: finished turns not seen yet, and live agents. The log started on {sinceDay}. A muted session counts like any other.</p>
          </HelpTip>
        </span>
        {peakDay && <span className="card-note num">{`Highest ${metricText(peak, metric)} · ${peakDay.date.slice(5).replace('-', '/')}`}</span>}
      </div>
      {known.length === 0 ? (
        <p className="hive-panel-message">No data in the last {windowText}.</p>
      ) : (
        <>
          <div className="metrics-bars" role="img" aria-label={`${part.label} per day, the highest ${metricText(peak, metric)}`}>
            {days.map((day, i) => {
              const value = values[i]
              return (
                <div key={day.date} className="metrics-bar-col" title={barTitle(day, metric, value)}>
                  {/* WHY the 2% floor: a small day stays a visible bar next to a high one. */}
                  {value !== null && value > 0 && <span className="metrics-bar" style={{ '--h': `${Math.max(2, (value / peak) * 100)}%` } as React.CSSProperties} />}
                </div>
              )
            })}
          </div>
          <div className="metrics-axis num" aria-hidden="true">
            {ticks.map(({ index, label }) => (
              <span key={index} className="metrics-tick" style={{ '--x': `${((index + 0.5) / days.length) * 100}%` } as React.CSSProperties}>
                {label}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * The Metrics tab with its data.
 * WHY apart from MetricsTab: tests render it with data, without the hook.
 *
 * @param metrics - The answer of ingest; null when not known
 * @param error   - Load error text, if any
 * @param window  - The tab's period
 */
export function MetricsView({ metrics, error, window }: { metrics: AttentionMetricsResponse | null; error: string | null; window: TimeWindow }) {
  const [metric, setMetric] = useState<MetricKey>('seen')
  const sinceDay = metrics?.since ? localDay(metrics.since) : ''
  return (
    <div className="metrics-tab">
      <div className="metrics-list" role="group" aria-label="Metrics">
        {metricParts(metrics?.totals ?? null).map((part) => (
          <button
            key={part.key}
            type="button"
            className={cn('metrics-row', metric === part.key && 'is-active')}
            aria-pressed={metric === part.key}
            title={part.title}
            onClick={() => setMetric(part.key)}
          >
            <span className="metrics-label">{part.label}</span>
            <span className="metrics-value num">
              {part.value}
              {part.note && <span className="metrics-note">{part.note}</span>}
            </span>
          </button>
        ))}
      </div>
      {error && !metrics ? (
        <p className="hive-panel-message">Load error: {error}</p>
      ) : metrics && metrics.since === null ? (
        <p className="hive-panel-message">No agent activity in the metrics log yet.</p>
      ) : window === 'today' ? (
        <p className="hive-panel-message">The chart has one bar per day: pick 7D or 30D.</p>
      ) : metrics ? (
        <MetricsChart days={metrics.days} metric={metric} sinceDay={sinceDay} window={window} />
      ) : null}
    </div>
  )
}

/**
 * Metrics tab: the period control, the four numbers and the chart.
 *
 * @param toolId - Current tool from AgentToolProvider
 */
export function MetricsTab({ toolId }: { toolId: AgentToolId }) {
  const [period, setPeriod] = useMetricsPeriod()
  const { metrics, error } = useAttentionMetrics(toolId, period)
  return (
    <>
      <div className="hive-panel-period">
        <TimeWindowSelector value={period} onChange={setPeriod} small />
      </div>
      <MetricsView metrics={metrics} error={error} window={period} />
    </>
  )
}
