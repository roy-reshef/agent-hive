/**
 * Reminder time tests
 *
 * WHY: Postpone must land where its label says, also across a month end; the
 * date and time field must give back the same time in local time; and only a
 * reminder that fired a minute or more after its time counts as late.
 */

import { describe, expect, it } from 'vitest'
import { fromLocalInput, isLate, nextFullHour, postponeTo, toLocalInput } from './time'

describe('postponeTo', () => {
  const now = new Date(2026, 11, 4, 14, 3, 27)

  it('adds 10 minutes or 1 hour to now', () => {
    expect(postponeTo('10m', now)).toEqual(new Date(2026, 11, 4, 14, 13, 27))
    expect(postponeTo('1h', now)).toEqual(new Date(2026, 11, 4, 15, 3, 27))
  })

  it('goes to 09:00 tomorrow, also across a year end', () => {
    expect(postponeTo('tomorrow', now)).toEqual(new Date(2026, 11, 5, 9, 0))
    expect(postponeTo('tomorrow', new Date(2026, 11, 31, 23, 0))).toEqual(new Date(2027, 0, 1, 9, 0))
  })
})

describe('nextFullHour', () => {
  it('is the start of the next hour, also after 23:00', () => {
    expect(nextFullHour(new Date(2026, 11, 4, 14, 3))).toEqual(new Date(2026, 11, 4, 15, 0))
    expect(nextFullHour(new Date(2026, 11, 4, 23, 30))).toEqual(new Date(2026, 11, 5, 0, 0))
  })
})

describe('toLocalInput and fromLocalInput', () => {
  it('give back the same time, in local time', () => {
    const iso = new Date(2026, 11, 4, 9, 5).toISOString()
    expect(toLocalInput(iso)).toBe('2026-12-04T09:05')
    expect(fromLocalInput('2026-12-04T09:05')).toBe(iso)
  })

  it('read no time from an empty or partial value', () => {
    expect(fromLocalInput('')).toBeNull()
    expect(fromLocalInput('2026-12-04')).toBeNull()
  })
})

describe('isLate', () => {
  const dueAt = '2026-12-04T10:00:00.000Z'

  it('is false before the fire and for a fire within the check time', () => {
    expect(isLate({ dueAt, firedAt: null })).toBe(false)
    expect(isLate({ dueAt, firedAt: '2026-12-04T10:00:15.000Z' })).toBe(false)
  })

  it('is true for a fire more than a minute after the time', () => {
    expect(isLate({ dueAt, firedAt: '2026-12-04T10:02:00.000Z' })).toBe(true)
  })
})
