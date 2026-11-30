// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hookMocks = vi.hoisted(() => ({
  useDailyTokens: vi.fn(() => ({ dailyTokens: [], loading: false, error: null })),
  useHourlyTokens: vi.fn(() => ({ hourlyTokens: [], date: '', loading: false, error: null })),
  useOverviewAggregates: vi.fn(() => ({ aggregates: null, loading: true })),
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({ ...hookMocks }))

import {
  TokenUsage,
  USAGE_PERIOD_STORAGE_KEY,
  TokenUsageView,
  axisTicks,
  dayTick,
  dailyChartPoints,
  hourlyChartPoints,
  tokenChartNote,
} from '@/components/hive/token-usage'
import type { DailyTokenUsage, HourlyTokenUsage } from '@/types/overview'

const hour = (h: number, total: number): HourlyTokenUsage => ({
  hour: h,
  sessionCount: total > 0 ? 1 : 0,
  inputTokens: total / 10,
  outputTokens: total / 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  reasoningTokens: 0,
  totalTokens: total,
})

const day = (date: string, total: number): DailyTokenUsage => ({
  date,
  sessionCount: 1,
  inputTokens: total / 10,
  outputTokens: total / 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  reasoningTokens: 0,
  totalTokens: total,
  cost: null,
  pricingStatus: 'unknown',
})

describe('token chart points', () => {
  it('labels hours as HH:00 and days as YYYY/MM/DD', () => {
    expect(hourlyChartPoints([hour(0, 10), hour(9, 20)]).map((p) => p.label)).toEqual(['00:00', '09:00'])
    expect(dailyChartPoints([day('2026-11-10', 5)])[0]).toEqual({
      label: '2026/11/10',
      tick: '10',
      month: 'Nov',
      totalTokens: 5,
      inputTokens: 0.5,
      outputTokens: 1,
    })
  })

  it('reads the day number and month from the date string', () => {
    expect(dailyChartPoints([day('2026-01-01', 1), day('2026-12-31', 1)]).map((p) => [p.tick, p.month]))
      .toEqual([['1', 'Jan'], ['31', 'Dec']])
  })

  it('writes the peak and the range in the head note', () => {
    expect(tokenChartNote(hourlyChartPoints([hour(0, 1000), hour(1, 2_500_000)]), '00:00', '01:00'))
      .toBe('Peak 2.50M · 00:00 to 01:00')
  })
})

describe('dayTick', () => {
  it('reads the day number and the month from the date text, so the time zone cannot shift it', () => {
    expect(dayTick('2026-11-01')).toEqual({ tick: '1', month: 'Nov' })
    expect(dayTick('2026-12-31')).toEqual({ tick: '31', month: 'Dec' })
  })
})

describe('axisTicks', () => {
  const days = (from: number, count: number, month = '2026-10') =>
    Array.from({ length: count }, (_, i) => day(`${month}-${String(from + i).padStart(2, '0')}`, 1))

  it('labels every day of a week, with the month on the first label', () => {
    expect(axisTicks(dailyChartPoints(days(4, 7, '2026-11'))).map((t) => t.label))
      .toEqual(['4 Nov', '5', '6', '7', '8', '9', '10'])
  })

  it('keeps at most 8 labels, always labels the newest point, and names a new month', () => {
    const points = dailyChartPoints([...days(12, 20), ...days(1, 10, '2026-11')])
    const ticks = axisTicks(points)

    expect(ticks.length).toBeLessThanOrEqual(8)
    expect(ticks[ticks.length - 1]).toEqual({ index: 29, label: '10' })
    expect(ticks.map((t) => t.label)).toEqual(['13 Oct', '17', '21', '25', '29', '2 Nov', '6', '10'])
  })

  it('labels hours as HH:00 counted back from the current hour', () => {
    const hours = Array.from({ length: 17 }, (_, h) => hour(h, 1))
    expect(axisTicks(hourlyChartPoints(hours)).map((t) => t.label))
      .toEqual(['01:00', '04:00', '07:00', '10:00', '13:00', '16:00'])
  })

  it('returns no labels without points', () => {
    expect(axisTicks([])).toEqual([])
  })
})

describe('TokenUsageView', () => {
  afterEach(() => {
    cleanup()
  })

  const common = {
    dailyTokens: [],
    dailyTokensLoading: false,
    hourlyTokensLoading: false,
  }

  it('draws an hourly chart for Today instead of one number', () => {
    render(<TokenUsageView {...common} window="today" hourlyTokens={[hour(0, 0), hour(1, 4000), hour(2, 1000)]} />)

    expect(screen.getByLabelText('Token usage per hour today')).toBeTruthy()
    expect(screen.getByText('Tokens per hour, Today')).toBeTruthy()
    expect(screen.getByText('Peak 4.0K · 00:00 to 02:00')).toBeTruthy()
  })

  it('says so when today has no token usage', () => {
    render(<TokenUsageView {...common} window="today" hourlyTokens={[hour(0, 0)]} />)

    expect(screen.getByText('No token usage recorded today.')).toBeTruthy()
  })

  it('keeps the daily chart for 7D', () => {
    render(
      <TokenUsageView
        {...common}
        window="7d"
        hourlyTokens={[]}
        dailyTokens={[day('2026-11-09', 100), day('2026-11-10', 300)]}
      />,
    )

    expect(screen.getByLabelText('Daily token usage, 7D')).toBeTruthy()
    expect(screen.getByText('Tokens per day, 7D')).toBeTruthy()
    expect(screen.getByText('Peak 300 · 11/09 to 11/10')).toBeTruthy()
    // X axis: day numbers, the month on the first
    expect(screen.getByText('9 Nov')).toBeTruthy()
    expect(screen.getByText('10')).toBeTruthy()
  })
})

describe('TokenUsage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // The period is saved in localStorage: start each test on Today.
    window.localStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('follows its own period, fetches hours only for Today, and saves the period', () => {
    render(<TokenUsage toolId="claude-code" />)

    expect(hookMocks.useOverviewAggregates).toHaveBeenLastCalledWith('claude-code', 'today')
    expect(hookMocks.useDailyTokens).toHaveBeenLastCalledWith('claude-code', 'today')
    expect(hookMocks.useHourlyTokens).toHaveBeenLastCalledWith('claude-code', true)
    expect(screen.getByText('No token usage recorded today.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '30D' }))

    expect(hookMocks.useOverviewAggregates).toHaveBeenLastCalledWith('claude-code', '30d')
    expect(hookMocks.useDailyTokens).toHaveBeenLastCalledWith('claude-code', '30d')
    expect(hookMocks.useHourlyTokens).toHaveBeenLastCalledWith('claude-code', false)
    expect(screen.getByText('No sessions with token totals in the last 30D.')).toBeTruthy()
    expect(window.localStorage.getItem(USAGE_PERIOD_STORAGE_KEY)).toBe('30d')
  })

  it('shows the totals of the period next to the chart', () => {
    hookMocks.useOverviewAggregates.mockReturnValue({
      aggregates: {
        sessionCount: 1, turnCount: 1, projectCount: 1, inputTokens: 2_000, outputTokens: 3_000,
        cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens: 5_000,
        totalCost: 1.25, pricingStatus: 'priced',
      },
      loading: false,
    } as never)
    render(<TokenUsage toolId="claude-code" />)

    expect(screen.getByLabelText('Totals').textContent).toContain('Cost$1.25')
  })
})
