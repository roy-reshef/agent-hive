import type { PricingStatus } from '@/types/overview'

/** Shown when a number is not known yet (loading, ingest offline, no price). */
export const DASH = '—'

/** How a screen rounds token counts; each field keeps one screen's look. */
export interface TokenFormat {
  /** Decimals of M and B (default 2) */
  bigDecimals?: number
  /** Letter of thousands (default 'K') */
  thousand?: 'K' | 'k'
  /** Largest unit (default 'B'); 'M' shows billions in M */
  maxUnit?: 'M' | 'B'
  /** Round counts under 1000 to whole numbers (default false) */
  round?: boolean
}

/**
 * Short token count: 950, 2.0K, 1.15M, 3.03B.
 *
 * WHY shared: the header totals and the overview cards show the same totals,
 * so they must round them the same way.
 * WHY a B unit: a month of cache reads passes a billion tokens, and "13543.23M"
 * is too wide for the 54px header.
 * WHY options: the rankings, the session list, the replay and the Hive each
 * keep the rounding they had (one function, one rule per screen).
 *
 * @param n      - Token count
 * @param format - Rounding of the screen; the default is the header's
 */
export function formatTokens(n: number, format: TokenFormat = {}): string {
  const { bigDecimals = 2, thousand = 'K', maxUnit = 'B', round = false } = format
  if (maxUnit === 'B' && n >= 1e9) return (n / 1e9).toFixed(bigDecimals) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(bigDecimals) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(1) + thousand
  return round ? String(Math.round(n)) : String(n)
}

/**
 * Estimated cost in USD, with more decimals for small amounts.
 *
 * @param n - Cost in USD; null or undefined when no model of the period has a price
 * @param status - 'partial' adds "~": only part of the tokens has a price
 */
export function formatCost(n: number | null | undefined, status?: PricingStatus): string {
  if (n == null) return DASH
  const value = n < 0.01 ? n.toFixed(4) : n < 1 ? n.toFixed(3) : n.toFixed(2)
  return `${status === 'partial' ? '~' : ''}$${value}`
}
