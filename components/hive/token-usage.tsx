'use client'

import { useState, useRef } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { HelpTip } from '@/components/ui/help-tip'
import { TimeWindowSelector, storedPeriod } from '@/components/ui/time-window-selector'
import { useDailyTokens, useHourlyTokens, useOverviewAggregates } from '@/lib/agent-tools/client-hooks'
import type { AgentToolId } from '@/lib/agent-tools/types'
import { DASH, formatTokens as fmtTokens } from '@/lib/format'
import type { DailyTokenUsage, HourlyTokenUsage, TimeWindow } from '@/types/overview'
import { TokenTotals } from './token-totals'

/*
 * Token usage tab of the hive panel: the tab's own period on top, then the
 * period's totals (left) and an area chart of all tokens per hour (Today) or
 * per day (7D, 30D) (right), for the profile.
 * WHY here: it moved from the dashboard; the Hive becomes the main screen.
 */

function fmtShortDate(date: string): string {
  const [, month, day] = date.split('-')
  if (!month || !day) return date
  return `${month}/${day}`
}

// ============================================================================
// Token Chart
// ============================================================================

const C_W = 320
const C_H = 126
const C_PAD_X = 12
const C_PAD_X_R = 20  // extra right margin to keep last point away from Y-axis labels
const C_PAD_Y = 14
const C_USABLE_W = C_W - C_PAD_X - C_PAD_X_R
const C_USABLE_H = C_H - C_PAD_Y * 2
const C_BASELINE = C_H - C_PAD_Y

function buildLinePath(
  points: TokenChartPoint[],
  maxValue: number,
): { linePath: string; areaPath: string; lastX: number; lastY: number } | null {
  if (points.length === 0) return null

  const denominator = Math.max(points.length - 1, 1)
  const coords = points.map((point, index) => ({
    x: C_PAD_X + (index / denominator) * C_USABLE_W,
    y: C_BASELINE - (point.totalTokens / maxValue) * C_USABLE_H,
  }))

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
    .join(' ')
  const first = coords[0]
  const last = coords[coords.length - 1]
  const areaPath = `${linePath} L ${last.x.toFixed(2)} ${C_BASELINE} L ${first.x.toFixed(2)} ${C_BASELINE} Z`

  return { linePath, areaPath, lastX: last.x, lastY: last.y }
}

const WINDOW_LABELS: Record<TimeWindow, string> = {
  today: 'Today',
  '7d': '7D',
  '30d': '30D',
}

/** One point of the token chart: a day (7D, 30D) or an hour (Today). */
export interface TokenChartPoint {
  /** Tooltip heading, such as 2026/11/10 or 14:00 */
  label: string
  /** X-axis label: the hour (14:00) or the day number (10) */
  tick: string
  /** Month of a day point (Nov), so the axis can name the month where it starts */
  month?: string
  totalTokens: number
  inputTokens: number
  outputTokens: number
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * The axis label of a day, from the YYYY-MM-DD string. Not a Date, so the
 * time zone cannot shift the day.
 *
 * @param date - The day, YYYY-MM-DD
 */
export function dayTick(date: string): { tick: string; month: string } {
  return { tick: String(Number(date.slice(8, 10))), month: MONTHS[Number(date.slice(5, 7)) - 1] }
}

/**
 * Daily rows as chart points; the tooltip shows the date as YYYY/MM/DD, the
 * axis the day number.
 */
export function dailyChartPoints(days: DailyTokenUsage[]): TokenChartPoint[] {
  return days.map((day) => ({
    label: day.date.replace(/-/g, '/'),
    ...dayTick(day.date),
    totalTokens: day.totalTokens,
    inputTokens: day.inputTokens,
    outputTokens: day.outputTokens,
  }))
}

/** Hourly rows as chart points; the tooltip and the axis show the hour as HH:00. */
export function hourlyChartPoints(hours: HourlyTokenUsage[]): TokenChartPoint[] {
  return hours.map((hour) => {
    const label = `${String(hour.hour).padStart(2, '0')}:00`
    return {
      label,
      tick: label,
      totalTokens: hour.totalTokens,
      inputTokens: hour.inputTokens,
      outputTokens: hour.outputTokens,
    }
  })
}

/** At most this many X-axis labels, so they never collide on a narrow card. */
const MAX_X_TICKS = 8
const TICK_STEPS = [1, 2, 3, 4, 5, 6, 7, 10, 14]

/**
 * X-axis labels of the token chart.
 *
 * WHAT: every Nth point (N is the smallest step that keeps at most maxTicks
 * labels), counted back from the newest point, so now or today is always
 * labelled. A day label adds the month on the first label and where the month
 * changes ("12 Oct", "16", ... "1 Nov").
 *
 * @param points - Chart points, oldest first
 * @param maxTicks - Most labels to show
 * @returns The point index and text of each label, left to right
 */
export function axisTicks(points: ReadonlyArray<Pick<TokenChartPoint, 'tick' | 'month'>>, maxTicks = MAX_X_TICKS): Array<{ index: number; label: string }> {
  const count = points.length
  if (count === 0) return []
  const step = TICK_STEPS.find((s) => Math.ceil(count / s) <= maxTicks) ?? Math.ceil(count / maxTicks)
  const indices: number[] = []
  for (let i = count - 1; i >= 0; i -= step) indices.unshift(i)
  let shownMonth: string | undefined
  return indices.map((index) => {
    const { tick, month } = points[index]
    const label = month && month !== shownMonth ? `${tick} ${month}` : tick
    shownMonth = month
    return { index, label }
  })
}

/**
 * Head note of the chart: the peak value and the range shown.
 *
 * @param points - Chart points, oldest first
 * @param rangeStart - Label of the first point in the note (MM/DD or HH:00)
 * @param rangeEnd - Label of the last point in the note
 */
export function tokenChartNote(points: TokenChartPoint[], rangeStart: string, rangeEnd: string): string {
  const peak = points.reduce((max, point) => Math.max(max, point.totalTokens), 0)
  return `Peak ${fmtTokens(peak)} · ${rangeStart} to ${rangeEnd}`
}

/**
 * Token usage chart: an area chart with a hover tooltip. Days for 7D and 30D,
 * hours for Today (so Today is a chart too, not one number). The head title
 * names the one series and the period, so the chart has no legend.
 *
 * WHY HTML for labels, dot and tooltip: the SVG stretches (preserveAspectRatio
 * none), so SVG text and circles would distort; HTML stays round and sharp.
 *
 * @param title - Head title, such as "Tokens per hour, Today"
 * @param points - Chart points, oldest first
 * @param note - Head note (peak and range)
 * @param ariaLabel - Accessible name of the chart
 * @param emptyMessage - Text when the range has no token usage
 * @param loading - Show skeletons
 * @param error - Load error text, if any
 */
function TokenChart({
  title,
  points,
  note,
  ariaLabel,
  emptyMessage,
  unit,
  loading,
  error,
}: {
  title: string
  points: TokenChartPoint[]
  note: string
  ariaLabel: string
  emptyMessage: string
  /** What one point is, for the help text */
  unit: 'hour' | 'day'
  loading: boolean
  error?: string | null
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const totalTokens = points.reduce((sum, point) => sum + point.totalTokens, 0)
  const peakTokens = points.reduce((max, point) => Math.max(max, point.totalTokens), 0)
  const hasData = totalTokens > 0
  const maxValue = Math.max(peakTokens, 1)
  const chart = buildLinePath(points, maxValue)

  const n = points.length
  const denom = Math.max(n - 1, 1)

  // SVG coords for hovered point
  const hovSvgX = hoverIdx !== null ? C_PAD_X + (hoverIdx / denom) * C_USABLE_W : null
  const hovSvgY = hoverIdx !== null && points[hoverIdx]
    ? C_BASELINE - (points[hoverIdx].totalTokens / maxValue) * C_USABLE_H
    : null

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current || n === 0) return
    const rect = containerRef.current.getBoundingClientRect()
    const svgX = ((e.clientX - rect.left) / rect.width) * C_W
    const adjusted = Math.max(0, Math.min(1, (svgX - C_PAD_X) / C_USABLE_W))
    setHoverIdx(Math.round(adjusted * denom))
  }

  const showChart = !loading && !error && hasData && chart
  const ticks = axisTicks(points)
  /** Left edge of point i, as a percent of the plot width (same mapping as the SVG). */
  const xPercent = (i: number) => ((C_PAD_X + (i / denom) * C_USABLE_W) / C_W) * 100

  return (
    <div className="token-card">
      <div className="card-head">
        <span className="card-title">
          {title}
          <HelpTip topic="Token usage">
            <p>All tokens per {unit}: input + output + cache read + cache write, subagents included. Today shows hours, 7D and 30D show days.</p>
            <p>Hover the line to see a {unit}&apos;s total and its input / output split. The note shows the peak and the range.</p>
          </HelpTip>
        </span>
        {showChart && <span className="card-note num">{note}</span>}
      </div>
      {loading ? (
        <div className="token-chart-loading">
          <Skeleton className="token-chart-skel-plot" />
          <div className="token-chart-skel-axis">
            <Skeleton className="token-chart-skel-tick" />
            <Skeleton className="token-chart-skel-tick" />
          </div>
        </div>
      ) : error ? (
        <p className="hive-panel-message">Load error: {error}</p>
      ) : !showChart ? (
        <p className="hive-panel-message">{emptyMessage}</p>
      ) : (
        <div
          ref={containerRef}
          className="token-chart-plot"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <svg
            viewBox={`0 0 ${C_W} ${C_H}`}
            preserveAspectRatio="none"
            className="token-chart-svg"
            aria-label={ariaLabel}
          >
            <defs>
              <linearGradient id="token-chart-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" className="token-chart-fill-top" />
                <stop offset="1" className="token-chart-fill-bottom" />
              </linearGradient>
            </defs>
            {[22, 52, 82, 112].map((y) => (
              <line key={y} x1="10" x2="310" y1={y} y2={y} className="token-chart-grid" />
            ))}
            <path d={chart.areaPath} fill="url(#token-chart-fill)" />
            <path d={chart.linePath} className="token-chart-line" />
            {/* Crosshair */}
            {hovSvgX !== null && hovSvgY !== null && (
              <line
                x1={hovSvgX} x2={hovSvgX}
                y1={hovSvgY} y2={C_BASELINE}
                className="token-chart-cross"
              />
            )}
          </svg>

          {/* Y-axis labels */}
          {[22, 52, 82, 112].map((y) => {
            const value = maxValue * (1 - (y - C_PAD_Y) / C_USABLE_H)
            return (
              <div
                key={y}
                className="token-chart-ytick num"
                style={{ '--y': `${(y / C_H) * 100}%` } as React.CSSProperties}
              >
                {fmtTokens(value)}
              </div>
            )
          })}

          {/* Hover dot */}
          {hovSvgX !== null && hovSvgY !== null && (
            <div
              className="token-chart-dot"
              style={{ '--x': `${(hovSvgX / C_W) * 100}%`, '--y': `${(hovSvgY / C_H) * 100}%` } as React.CSSProperties}
            />
          )}

          {/* Tooltip */}
          {hoverIdx !== null && hovSvgX !== null && hovSvgY !== null && points[hoverIdx] && (
            <div
              className="token-chart-tip"
              style={{ '--x': `${(hovSvgX / C_W) * 100}%`, '--y': `${(hovSvgY / C_H) * 100}%` } as React.CSSProperties}
            >
              <div className="token-chart-tip-date num">{points[hoverIdx].label}</div>
              <div className="token-chart-tip-value num">
                {fmtTokens(points[hoverIdx].totalTokens)}
              </div>
              <div className="token-chart-tip-io num">
                {'↑'}{fmtTokens(points[hoverIdx].inputTokens)}{'  '}{'↓'}{fmtTokens(points[hoverIdx].outputTokens)}
              </div>
            </div>
          )}
        </div>
      )}
      {showChart && (
        <div className="token-chart-xaxis num" aria-hidden="true">
          {ticks.map(({ index, label }) => (
            <span key={index} className="token-chart-xtick" style={{ '--x': `${xPercent(index)}%` } as React.CSSProperties}>
              {label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

interface TokenUsageViewProps {
  window: TimeWindow
  dailyTokens: DailyTokenUsage[]
  dailyTokensLoading: boolean
  dailyTokensError?: string | null
  /** Today's hours (used when window is 'today') */
  hourlyTokens: HourlyTokenUsage[]
  hourlyTokensLoading: boolean
  hourlyTokensError?: string | null
}

/**
 * The token usage chart for a period: hours for Today, days for 7D and 30D.
 * WHY apart from TokenUsage: tests render it with data, without the hooks.
 */
export function TokenUsageView({
  window,
  dailyTokens,
  dailyTokensLoading,
  dailyTokensError,
  hourlyTokens,
  hourlyTokensLoading,
  hourlyTokensError,
}: TokenUsageViewProps) {
  if (window === 'today') {
    const points = hourlyChartPoints(hourlyTokens)
    return (
      <TokenChart
        title="Tokens per hour, Today"
        points={points}
        note={tokenChartNote(points, '00:00', points[points.length - 1]?.label ?? DASH)}
        ariaLabel="Token usage per hour today"
        emptyMessage="No token usage recorded today."
        unit="hour"
        loading={hourlyTokensLoading}
        error={hourlyTokensError}
      />
    )
  }
  const points = dailyChartPoints(dailyTokens)
  return (
    <TokenChart
      title={`Tokens per day, ${WINDOW_LABELS[window]}`}
      points={points}
      note={tokenChartNote(
        points,
        dailyTokens[0] ? fmtShortDate(dailyTokens[0].date) : DASH,
        dailyTokens.length ? fmtShortDate(dailyTokens[dailyTokens.length - 1].date) : DASH,
      )}
      ariaLabel={`Daily token usage, ${WINDOW_LABELS[window]}`}
      emptyMessage={`No sessions with token totals in the last ${WINDOW_LABELS[window]}.`}
      unit="day"
      loading={dailyTokensLoading}
      error={dailyTokensError}
    />
  )
}

/** localStorage key of the Token usage tab's period. */
export const USAGE_PERIOD_STORAGE_KEY = 'agenthive:usage-period'

/** The Token usage tab's period; only this tab follows it. */
const useUsagePeriod = storedPeriod(USAGE_PERIOD_STORAGE_KEY)

/**
 * Token usage tab: the period control, then the totals and the chart of
 * that period and the profile.
 * WHAT it loads: the period's totals; for the chart, today's hours only for
 * Today, else the period's days.
 *
 * @param toolId - Current tool from AgentToolProvider
 */
export function TokenUsage({ toolId }: { toolId: AgentToolId }) {
  const [period, setPeriod] = useUsagePeriod()
  const { aggregates } = useOverviewAggregates(toolId, period)
  const daily = useDailyTokens(toolId, period)
  const hourly = useHourlyTokens(toolId, period === 'today')
  return (
    <>
      <div className="hive-panel-period">
        <TimeWindowSelector value={period} onChange={setPeriod} small />
      </div>
      <div className="token-usage">
        <TokenTotals aggregates={aggregates} window={period} />
        <TokenUsageView
          window={period}
          dailyTokens={daily.dailyTokens}
          dailyTokensLoading={daily.loading}
          dailyTokensError={daily.error}
          hourlyTokens={hourly.hourlyTokens}
          hourlyTokensLoading={hourly.loading}
          hourlyTokensError={hourly.error}
        />
      </div>
    </>
  )
}
