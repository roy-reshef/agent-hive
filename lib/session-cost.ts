import type { TraceSession } from '@/types/trace'

interface CostInput {
  estimatedCost?: number | null
  costPricingStatus?: string | null
}

export function formatSessionCost(input: TraceSession | CostInput): string {
  const cost = (input as CostInput).estimatedCost ?? null
  if (cost == null) return '—'
  return '$' + cost.toFixed(2)
}

/**
 * Hover text for the cost of one session: what the number means and which
 * token type makes it.
 *
 * WHY: in a long session most of the cost is cache reads, and the token
 * stats show billions of cache tokens next to a few million output tokens,
 * so the cost looked wrong without the split.
 * WHAT: a first line that says it is an estimate at API prices, one line per
 * token type when ingest sent the split, a note when part of the tokens has
 * no price, and the cache write price that the estimate uses.
 *
 * @param session - The session, with the cost fields from ingest
 * @returns Plain text with line breaks, for a `title` attribute
 */
export function describeSessionCost(
  session: Pick<TraceSession, 'estimatedCostParts' | 'costPricingStatus'>,
): string {
  const lines = ['Estimated API cost, from public per-model prices. On a Claude plan you do not pay this.']
  const parts = session.estimatedCostParts
  if (parts) {
    const usd = (n: number) => '$' + n.toFixed(2)
    lines.push(
      `Input: ${usd(parts.input)}`,
      `Output: ${usd(parts.output)}`,
      `Cache read: ${usd(parts.cacheRead)}`,
      `Cache write: ${usd(parts.cacheWrite)}`,
    )
  }
  if (session.costPricingStatus === 'partial') lines.push('A model has no known price; its tokens are not counted.')
  if (parts) lines.push('Cache writes use the 5-minute price. 1-hour writes cost 1.6x as much, so the real cost can be higher.')
  return lines.join('\n')
}
