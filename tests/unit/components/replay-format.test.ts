/**
 * Tests for the replay formatters (components/replay/replay-format.ts).
 */

import { describe, expect, it } from 'vitest'
import { extractModel, formatTime, formatTurnDuration, formatTurnTokens } from '@/components/replay/replay-format'
import type { TraceTurn } from '@/types/trace'
import { DASH } from '@/lib/format'

describe('replay formatters', () => {
  it('formats token counts with 1 decimal and a lower-case k', () => {
    expect(formatTurnTokens(950)).toBe('950')
    expect(formatTurnTokens(309_449)).toBe('309.4k')
    expect(formatTurnTokens(1_400_000)).toBe('1.4M')
    expect(formatTurnTokens(1_800_000_000)).toBe('1.8B')
  })

  it('formats a duration, and a dash when unknown', () => {
    expect(formatTurnDuration(null)).toBe(DASH)
    expect(formatTurnDuration(850)).toBe('850ms')
    expect(formatTurnDuration(12_340)).toBe('12.3s')
  })

  it('formats a local date and time, and a dash when unknown', () => {
    expect(formatTime(null)).toBe(DASH)
    expect(formatTime(new Date(2026, 4, 7, 14, 3, 9).toISOString())).toBe('2026/05/07 14:03:09')
  })

  it('takes the first model an assistant message names', () => {
    const turn = (models: Array<string | undefined>) => ({ assistantMessages: models.map((model) => ({ model })) }) as unknown as TraceTurn
    expect(extractModel([turn([undefined]), turn(['claude-opus-4', 'other'])])).toBe('claude-opus-4')
    expect(extractModel([turn([undefined])])).toBeNull()
  })
})
