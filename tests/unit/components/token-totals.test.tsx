// @vitest-environment jsdom

/**
 * Token usage totals tests
 *
 * WHY: the totals moved from the header into the Token usage tab, one row per
 * number. They must show dashes (not zeros) before the data is known, keep
 * the pricing notes, and name the tab's period in the hover text.
 */

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { TokenTotals, totalsParts } from '@/components/hive/token-totals'
import type { OverviewAggregates } from '@/types/overview'

const AGGREGATES: OverviewAggregates = {
  sessionCount: 3,
  turnCount: 9,
  projectCount: 2,
  inputTokens: 2_000,
  outputTokens: 1_500_000,
  cacheReadTokens: 2_500_000,
  cacheWriteTokens: 40_000,
  reasoningTokens: 0,
  totalTokens: 4_042_000,
  totalCost: 12.5,
  pricingStatus: 'priced',
}

describe('totalsParts', () => {
  it('gives cost, input, output, cache read and cache write, with full numbers in the hover text', () => {
    const parts = totalsParts(AGGREGATES, '7d')
    expect(parts.map((p) => [p.label, p.value])).toEqual([
      ['Cost', '$12.50'],
      ['In', '2.0K'],
      ['Out', '1.50M'],
      ['Cache read', '2.50M'],
      ['Cache write', '40.0K'],
    ])
    expect(parts[1].title).toContain('in the last 7 days: 2,000')
    expect(parts[3].title).toContain('2,500,000')
    expect(parts[4].title).toContain('40,000')
    expect(parts[0].title).toContain('On a Claude plan you do not pay this')
  })

  it('shows dashes while the totals are not known', () => {
    expect(totalsParts(null, 'today').map((p) => p.value)).toEqual(['—', '—', '—', '—', '—'])
  })

  it('marks a partly priced cost and explains a missing price', () => {
    expect(totalsParts({ ...AGGREGATES, pricingStatus: 'partial' }, 'today')[0].value).toBe('~$12.50')
    const unknown = totalsParts({ ...AGGREGATES, totalCost: null, pricingStatus: 'unknown' }, 'today')[0]
    expect(unknown.value).toBe('—')
    expect(unknown.title).toContain('Pricing pending')
  })
})

describe('TokenTotals', () => {
  afterEach(() => {
    cleanup()
  })

  it('writes one row per number, with the hover text on the row', () => {
    render(<TokenTotals aggregates={AGGREGATES} window="30d" />)
    const rows = screen.getByLabelText('Totals').querySelectorAll('.token-totals-row')
    expect([...rows].map((row) => row.textContent)).toEqual([
      'Cost$12.50',
      'In2.0K',
      'Out1.50M',
      'Cache read2.50M',
      'Cache write40.0K',
    ])
    expect(rows[2].getAttribute('title')).toContain('in the last 30 days: 1,500,000')
  })

  it('has no buttons: the totals are read-only', () => {
    render(<TokenTotals aggregates={null} window="today" />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })
})
