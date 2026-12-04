/**
 * Reminder alert rule tests
 *
 * WHY: the tab must show the due reminders first and the last done first in
 * Done; a browser notification must come once per fire, only while the tab
 * is away and allowed, and never for a fire from before the tab opened
 * (ingest showed that one with notify-send).
 */

import { describe, expect, it } from 'vitest'
import type { Reminder } from '@/types/reminders'
import { alertKey, dueReminders, groupReminders, planReminderNotifications } from './alerts'

const reminder = (over: Partial<Reminder>): Reminder => ({
  id: 1, title: 'Check PR', details: '', dueAt: '2026-12-04T10:00:00.000Z', firedAt: null, doneAt: null, ...over,
})

describe('groupReminders', () => {
  it('splits due, upcoming and done, the last done first', () => {
    const due = reminder({ id: 1, firedAt: '2026-12-04T10:00:05.000Z' })
    const upcoming = reminder({ id: 2, dueAt: '2026-12-04T12:00:00.000Z' })
    const doneEarly = reminder({ id: 3, doneAt: '2026-12-04T08:00:00.000Z' })
    const doneLate = reminder({ id: 4, doneAt: '2026-12-04T09:00:00.000Z' })
    expect(groupReminders([due, doneEarly, upcoming, doneLate])).toEqual({ due: [due], upcoming: [upcoming], done: [doneLate, doneEarly] })
    expect(dueReminders([due, upcoming, doneLate])).toEqual([due])
  })
})

describe('planReminderNotifications', () => {
  const opened = Date.parse('2026-12-04T09:00:00.000Z')
  const fired = reminder({ firedAt: '2026-12-04T10:00:05.000Z' })
  const plan = (over: Partial<Parameters<typeof planReminderNotifications>[0]>) =>
    planReminderNotifications({ due: [fired], handled: new Set(), openedAtMs: opened, away: true, allowed: true, ...over })

  it('sends a new fire while the tab is away and allowed', () => {
    expect(plan({})).toEqual({ send: [fired], handle: ['1|2026-12-04T10:00:05.000Z'] })
  })

  it('handles a fire but sends nothing while the tab is in view or not allowed', () => {
    expect(plan({ away: false })).toEqual({ send: [], handle: [alertKey(fired)] })
    expect(plan({ allowed: false })).toEqual({ send: [], handle: [alertKey(fired)] })
  })

  it('sends nothing for a fire from before the tab opened', () => {
    expect(plan({ openedAtMs: Date.parse('2026-12-04T11:00:00.000Z') }).send).toEqual([])
  })

  it('skips a handled fire, and a new fire of the same reminder is new', () => {
    expect(plan({ handled: new Set([alertKey(fired)]) })).toEqual({ send: [], handle: [] })
    const again = reminder({ firedAt: '2026-12-04T10:10:05.000Z' })
    expect(plan({ due: [again], handled: new Set([alertKey(fired)]) }).send).toEqual([again])
  })
})
