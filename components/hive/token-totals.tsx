import { DASH, formatCost, formatTokens } from '@/lib/format'
import type { OverviewAggregates, TimeWindow } from '@/types/overview'

/** The period in a sentence: "Input tokens today", "... in the last 7 days". */
const PERIOD_TEXT: Record<TimeWindow, string> = {
  today: 'today',
  '7d': 'in the last 7 days',
  '30d': 'in the last 30 days',
}

export interface TotalsPart {
  key: 'cost' | 'input' | 'output' | 'cacheRead' | 'cacheWrite'
  /** Row label, before the value */
  label: string
  value: string
  /** Hover text: the full number and what it means */
  title: string
}

const full = (n: number) => n.toLocaleString('en-US')

/**
 * The five rows of the totals column: cost, input, output, cache read, cache write.
 *
 * WHY the explanations in the hover text: the column sits beside the chart
 * and must stay narrow, so the help goes into each row's title.
 *
 * @param aggregates - Totals of the period, or null when not known (dashes)
 * @param window - The selected period, for the hover text
 */
export function totalsParts(aggregates: OverviewAggregates | null, window: TimeWindow): TotalsPart[] {
  const period = PERIOD_TEXT[window]
  if (!aggregates) {
    return [
      { key: 'cost', label: 'Cost', value: DASH, title: `Estimated cost ${period}` },
      { key: 'input', label: 'In', value: DASH, title: `Input tokens ${period}` },
      { key: 'output', label: 'Out', value: DASH, title: `Output tokens ${period}` },
      { key: 'cacheRead', label: 'Cache read', value: DASH, title: `Cache read tokens ${period}` },
      { key: 'cacheWrite', label: 'Cache write', value: DASH, title: `Cache write tokens ${period}` },
    ]
  }
  const { totalCost, pricingStatus, inputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0 } = aggregates
  const priceNote =
    pricingStatus === 'unknown' ? ' Pricing pending: a model has no price in AgentHive yet.'
      : pricingStatus === 'partial' ? ' "~": only part of the tokens has a price.'
        : ''
  return [
    {
      key: 'cost',
      label: 'Cost',
      value: formatCost(totalCost, pricingStatus),
      title: `Estimated API cost ${period}, from public per-model prices. On a Claude plan you do not pay this; it shows what the usage is worth.${priceNote}`,
    },
    {
      key: 'input',
      label: 'In',
      value: formatTokens(inputTokens),
      title: `Input tokens ${period}: ${full(inputTokens)}. New, uncached tokens sent to the model.`,
    },
    {
      key: 'output',
      label: 'Out',
      value: formatTokens(outputTokens),
      title: `Output tokens ${period}: ${full(outputTokens)}. Replies, tool calls and thinking; the most expensive token type.`,
    },
    {
      key: 'cacheRead',
      label: 'Cache read',
      value: formatTokens(cacheReadTokens),
      title: `Cache read tokens ${period}: ${full(cacheReadTokens)}. Earlier context reused from the cache.`,
    },
    {
      key: 'cacheWrite',
      label: 'Cache write',
      value: formatTokens(cacheWriteTokens),
      title: `Cache write tokens ${period}: ${full(cacheWriteTokens)}. Context stored for later turns.`,
    },
  ]
}

/**
 * Totals column of the Token usage tab: estimated cost, input, output and
 * cache tokens of the tab's period and the profile, one row each.
 *
 * WHY in the Token usage tab: the totals and the chart show the same tokens
 * for the same period, so they sit side by side under one period control.
 *
 * @param aggregates - Totals of the period, or null when not known (dashes)
 * @param window - The tab's period, for the hover text
 */
export function TokenTotals({ aggregates, window }: { aggregates: OverviewAggregates | null; window: TimeWindow }) {
  return (
    <dl aria-label="Totals" className="token-totals">
      {totalsParts(aggregates, window).map((part) => (
        <div key={part.key} title={part.title} className={`token-totals-row is-${part.key}`}>
          <dt className="token-totals-label">{part.label}</dt>
          <dd className="token-totals-value num">{part.value}</dd>
        </div>
      ))}
    </dl>
  )
}
