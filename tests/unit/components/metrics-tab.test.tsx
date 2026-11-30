// @vitest-environment jsdom

/**
 * Metrics tab tests
 *
 * WHY: the tab shows four numbers about how long agents waited for you, and
 * a bar per day of the picked one. A day from before the log must not be a
 * 0, and the period of the tab is its own.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttentionMetrics, AttentionMetricsDay, AttentionMetricsResponse, WaitStats } from '@/types/overview'

const metricsHook = vi.hoisted(() => ({ calls: [] as unknown[][], metrics: null as unknown, error: null as string | null }))
vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAttentionMetrics: (...args: unknown[]) => {
    metricsHook.calls.push(args)
    return { metrics: metricsHook.metrics, loading: false, error: metricsHook.error }
  },
}))

import { METRICS_PERIOD_STORAGE_KEY, MetricsTab, MetricsView, metricParts, metricText, metricValue, waitLengthText } from '@/components/hive/metrics-tab'

const MIN = 60_000
const stats = (fields: Partial<WaitStats> = {}): WaitStats => ({ count: 0, unfinished: 0, medianMs: null, longestMs: null, late: 0, ...fields })
const metrics = (fields: Partial<AttentionMetrics> = {}): AttentionMetrics => ({ seen: stats(), answered: stats(), mostUnseen: 0, mostLive: 0, ...fields })
const day = (date: string, fields: Partial<AttentionMetrics> = {}): AttentionMetricsDay => ({ date, ...metrics(fields) })

const TOTALS = metrics({
  seen: stats({ count: 26, unfinished: 2, medianMs: 2 * MIN, longestMs: 68 * MIN, late: 8 }),
  mostUnseen: 2,
  mostLive: 3,
})

/** A 7D answer: the log starts on 28 Nov, 29 Nov has the highest median. */
const RESPONSE: AttentionMetricsResponse = {
  since: new Date(2026, 10, 28, 12).toISOString(),
  totals: TOTALS,
  days: [
    day('2026-11-27', { mostLive: 1 }),
    day('2026-11-28', { seen: stats({ count: 4, medianMs: 30 * 1000, late: 0 }), mostLive: 1 }),
    day('2026-11-29', { seen: stats({ count: 10, medianMs: 10 * MIN, late: 3 }), mostLive: 3, mostUnseen: 2 }),
  ],
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  metricsHook.calls = []
  metricsHook.metrics = null
  metricsHook.error = null
})

describe('waitLengthText', () => {
  it('gives seconds, minutes and hours', () => {
    expect([0, 45_000, 89_000, 90_000, 12 * MIN, 5_399_000, 5_400_000].map(waitLengthText))
      .toEqual(['0 s', '45 s', '89 s', '2 min', '12 min', '90 min', '1.5 h'])
  })
})

describe('metricParts', () => {
  it('gives the four numbers, with the late count and the definition in the hover text', () => {
    const parts = metricParts(TOTALS)
    expect(parts.map((part) => [part.label, part.value, part.note])).toEqual([
      ['Turn done to seen', '2 min', '8 late'],
      ['Waited for your answer', '—', ''],
      ['Most not seen at once', '2', ''],
      ['Most agents live at once', '3', ''],
    ])
    expect(parts[0].title).toContain('26 with a known end: the middle one 2 min, the longest 68 min, 8 of 5 min or more.')
    expect(parts[0].title).toContain('2 with no known end.')
    expect(parts[1].title).toContain('None in this period.')
  })

  it('gives dashes, not zeros, before the numbers are known', () => {
    expect(metricParts(null).map((part) => part.value)).toEqual(['—', '—', '—', '—'])
  })
})

describe('metricValue and metricText', () => {
  it('is null on a day before the log, so it is no 0 bar', () => {
    expect(metricValue(day('2026-11-27', { mostLive: 1 }), 'mostLive', '2026-11-28')).toBeNull()
    expect(metricValue(day('2026-11-28', { mostLive: 1 }), 'mostLive', '2026-11-28')).toBe(1)
    expect(metricValue(day('2026-11-28', {}), 'seen', '2026-11-28')).toBeNull()
    expect(metricValue(day('2026-11-28', { answered: stats({ medianMs: 900 }) }), 'answered', '2026-11-28')).toBe(900)
  })

  it('writes a length for the waits and a count for the others', () => {
    expect(metricText(3 * MIN, 'seen')).toBe('3 min')
    expect(metricText(3, 'mostLive')).toBe('3')
  })
})

describe('MetricsView', () => {
  const bars = () => [...document.querySelectorAll('.metrics-bar-col')]

  it('shows a bar per day of the first number, with the highest in the note and the day in the hover text', () => {
    render(<MetricsView metrics={RESPONSE} error={null} window="7d" />)
    expect(screen.getByText('Turn done to seen, per day, 7D')).toBeTruthy()
    expect(screen.getByText('Highest 10 min · 11/29')).toBeTruthy()
    expect(bars()).toHaveLength(3)
    expect(bars().map((bar) => bar.querySelector('.metrics-bar') !== null)).toEqual([false, true, true])
    expect(bars().map((bar) => bar.getAttribute('title'))).toEqual([
      '2026/11/27: no data',
      '2026/11/28: 30 s (4 waits, 0 late)',
      '2026/11/29: 10 min (10 waits, 3 late)',
    ])
    expect((bars()[2].querySelector('.metrics-bar') as HTMLElement).style.getPropertyValue('--h')).toBe('100%')
    expect((bars()[1].querySelector('.metrics-bar') as HTMLElement).style.getPropertyValue('--h')).toBe('5%')
  })

  it('charts the number you click, and marks it as pressed', () => {
    render(<MetricsView metrics={RESPONSE} error={null} window="7d" />)
    const button = (name: string) => screen.getByRole('button', { name: new RegExp(name) })
    expect(button('Turn done to seen').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button('Most agents live'))
    expect(button('Most agents live').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Most agents live at once, per day, 7D')).toBeTruthy()
    // 27 Nov is before the log: no bar, although the number of that day is 1.
    expect(bars().map((bar) => bar.querySelector('.metrics-bar') !== null)).toEqual([false, true, true])
    expect(screen.getByText('Highest 3 · 11/29')).toBeTruthy()
  })

  it('says why there is no chart: Today, no data in the period, no log yet, and a load error', () => {
    const { rerender } = render(<MetricsView metrics={RESPONSE} error={null} window="today" />)
    expect(screen.getByText('The chart has one bar per day: pick 7D or 30D.')).toBeTruthy()
    rerender(<MetricsView metrics={{ ...RESPONSE, days: RESPONSE.days.slice(0, 1) }} error={null} window="7d" />)
    expect(screen.getByText('No data in the last 7D.')).toBeTruthy()
    rerender(<MetricsView metrics={{ since: null, totals: metrics(), days: [] }} error={null} window="7d" />)
    expect(screen.getByText('No agent activity in the metrics log yet.')).toBeTruthy()
    rerender(<MetricsView metrics={null} error="Ingest is down" window="7d" />)
    expect(screen.getByText('Load error: Ingest is down')).toBeTruthy()
    expect(screen.getAllByRole('button').map((b) => b.querySelector('.metrics-value')?.textContent)).toEqual(['—', '—', '—', '—'])
  })
})

describe('MetricsTab', () => {
  it('asks for its own period, remembered in this browser, starting with Today', () => {
    render(<MetricsTab toolId="claude-code" />)
    expect(metricsHook.calls.at(-1)).toEqual(['claude-code', 'today'])
    fireEvent.click(screen.getByRole('button', { name: '7D' }))
    expect(metricsHook.calls.at(-1)).toEqual(['claude-code', '7d'])
    expect(window.localStorage.getItem(METRICS_PERIOD_STORAGE_KEY)).toBe('7d')
    cleanup()
    render(<MetricsTab toolId="claude-code" />)
    expect(metricsHook.calls.at(-1)).toEqual(['claude-code', '7d'])
  })
})
