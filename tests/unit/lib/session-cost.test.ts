/**
 * Session cost hover text
 *
 * WHY: the cost of a long session is mostly cache reads, so the hover text
 * must show the cost of each token type and the price rule it uses.
 */

import { describe, expect, it } from 'vitest'
import { describeSessionCost } from '@/lib/session-cost'

const parts = { input: 0.041, output: 94.62496, cacheRead: 331.335367, cacheWrite: 83.661505 }

describe('describeSessionCost', () => {
  it('lists the cost of each token type and the cache write price rule', () => {
    expect(describeSessionCost({ estimatedCostParts: parts, costPricingStatus: 'priced' })).toBe([
      'Estimated API cost, from public per-model prices. On a Claude plan you do not pay this.',
      'Input: $0.04',
      'Output: $94.62',
      'Cache read: $331.34',
      'Cache write: $83.66',
      'Cache writes use the 5-minute price. 1-hour writes cost 1.6x as much, so the real cost can be higher.',
    ].join('\n'))
  })

  it('says when part of the tokens has no price', () => {
    expect(describeSessionCost({ estimatedCostParts: parts, costPricingStatus: 'partial' })).toContain('A model has no known price')
  })

  it('has only the first line without a split (a cost the provider reported)', () => {
    expect(describeSessionCost({ costPricingStatus: 'priced' })).toBe(
      'Estimated API cost, from public per-model prices. On a Claude plan you do not pay this.',
    )
  })
})
