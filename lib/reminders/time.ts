/**
 * Reminder times in the browser: the postpone choices, the value of the date
 * and time field, and the "late" mark.
 *
 * WHY pure: the dialog, the tab and the alert only call these, so the time
 * rules are tested without a browser.
 */

import type { Reminder } from '@/types/reminders'

/** A quick postpone choice. "Pick a time" opens the dialog instead. */
export type PostponeChoice = '10m' | '1h' | 'tomorrow'

/** The quick choices, in menu order. */
export const POSTPONE_CHOICES: ReadonlyArray<{ id: PostponeChoice; label: string }> = [
  { id: '10m', label: '10 minutes' },
  { id: '1h', label: '1 hour' },
  { id: 'tomorrow', label: 'Tomorrow 09:00' },
]

const MINUTE_MS = 60_000

/**
 * The new time of a postponed reminder.
 *
 * WHAT: 10 minutes or 1 hour from now, or 09:00 local time tomorrow.
 * WHY from now, not from the due time: you postpone a reminder that is on
 * screen now, maybe long after its time.
 *
 * @param choice - The choice
 * @param now    - Now
 */
export function postponeTo(choice: PostponeChoice, now: Date): Date {
  if (choice === '10m') return new Date(now.getTime() + 10 * MINUTE_MS)
  if (choice === '1h') return new Date(now.getTime() + 60 * MINUTE_MS)
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(9, 0, 0, 0)
  return tomorrow
}

/**
 * The start of the next full hour: the time a new reminder starts with.
 *
 * @param now - Now
 */
export function nextFullHour(now: Date): Date {
  const next = new Date(now)
  next.setHours(next.getHours() + 1, 0, 0, 0)
  return next
}

/**
 * The value of a datetime-local field for a time: "YYYY-MM-DDTHH:MM" in local time.
 *
 * @param iso - The time (ISO)
 */
export function toLocalInput(iso: string): string {
  const date = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * The time of a datetime-local field value as UTC ISO, or null when the field
 * holds no full date and time.
 *
 * WHY new Date(value): a date and time without a zone is local time.
 *
 * @param value - The field value
 */
export function fromLocalInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/**
 * Fired more than this after its time: AgentHive was stopped, or the computer
 * slept, at the due time. A normal fire comes within one check (15 s).
 */
export const LATE_MS = MINUTE_MS

/**
 * True when a reminder fired late, so the alert says when it was due.
 *
 * @param reminder - The reminder
 */
export function isLate(reminder: Pick<Reminder, 'dueAt' | 'firedAt'>): boolean {
  return reminder.firedAt !== null && Date.parse(reminder.firedAt) - Date.parse(reminder.dueAt) > LATE_MS
}
