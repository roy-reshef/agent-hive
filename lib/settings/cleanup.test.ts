import { describe, expect, it } from 'vitest'
import { parseCleanupDays } from './cleanup'

describe('parseCleanupDays', () => {
  it('takes whole days in range, empty as no value, and nothing else', () => {
    expect(parseCleanupDays(' 365 ', 1, 3650)).toBe(365)
    expect(parseCleanupDays('', 1, 3650)).toBeNull()
    expect(['0', '3651', '1.5', '-3', '30d', 'x'].map((text) => parseCleanupDays(text, 1, 3650))).toEqual(Array(6).fill('invalid'))
  })
})
