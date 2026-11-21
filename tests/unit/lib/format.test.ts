/**
 * Number format tests
 *
 * WHY: the header and the overview show the same totals; a change here
 * changes both, so the rounding is pinned.
 */

import { describe, expect, it } from 'vitest'
import { formatCost, formatTokens } from '@/lib/format'

describe('formatTokens', () => {
  it('keeps small counts and shortens thousands and millions', () => {
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(2_044)).toBe('2.0K')
    expect(formatTokens(1_154_781)).toBe('1.15M')
    expect(formatTokens(13_543_234_783)).toBe('13.54B')
  })
})

describe('formatTokens per screen', () => {
  // The copies the screens had before they used formatTokens; each screen
  // must keep its rounding.
  const old = {
    rankings: (n: number) => (n < 1000 ? String(n) : n < 1e6 ? (n / 1000).toFixed(1) + 'K' : (n / 1e6).toFixed(2) + 'M'),
    sessionList: (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n)),
    replay: (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n)),
    hive: (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(Math.round(n))),
  }
  const samples = [0, 7, 999, 999.6, 1000, 2_044, 309_449, 999_999, 1_000_000, 1_154_781, 999_999_999, 1_800_000_000, 13_543_234_783]

  it('keeps the rankings rounding (2 decimals, no B)', () => {
    for (const n of samples) expect(formatTokens(n, { maxUnit: 'M' })).toBe(old.rankings(n))
  })

  it('keeps the session list rounding (1 decimal)', () => {
    for (const n of samples) expect(formatTokens(n, { bigDecimals: 1 })).toBe(old.sessionList(n))
  })

  it('keeps the replay rounding (1 decimal, lower-case k)', () => {
    for (const n of samples) expect(formatTokens(n, { bigDecimals: 1, thousand: 'k' })).toBe(old.replay(n))
  })

  it('keeps the Hive rounding (1 decimal, k, no B, whole small counts)', () => {
    for (const n of samples) expect(formatTokens(n, { bigDecimals: 1, thousand: 'k', maxUnit: 'M', round: true })).toBe(old.hive(n))
  })
})

describe('formatCost', () => {
  it('uses more decimals for small amounts', () => {
    expect(formatCost(90.517)).toBe('$90.52')
    expect(formatCost(0.5)).toBe('$0.500')
    expect(formatCost(0.0042)).toBe('$0.0042')
  })

  it('marks a partly priced cost and shows a dash for no price', () => {
    expect(formatCost(12.5, 'partial')).toBe('~$12.50')
    expect(formatCost(null)).toBe('—')
  })
})
