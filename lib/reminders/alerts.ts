/**
 * Reminder alerts in the browser: the order of the Reminders tab, and which
 * fired reminders get a browser desktop notification.
 *
 * WHY pure: the alert component only calls these and the browser API, so
 * the rules are tested without a browser.
 */

import { reminderState, type Reminder } from '@/types/reminders'

/**
 * The key of one fire of a reminder.
 *
 * WHY the fire time in it: a postponed reminder fires again, and that new
 * fire must show again, also in a tab where you closed the first one.
 *
 * @param reminder - A fired reminder
 */
export function alertKey(reminder: Reminder): string {
  return `${reminder.id}|${reminder.firedAt ?? ''}`
}

/**
 * The reminders that fired and are not done, the earliest due first.
 *
 * @param reminders - All reminders, the earliest due first (as ingest lists them)
 */
export function dueReminders(reminders: readonly Reminder[]): Reminder[] {
  return reminders.filter((reminder) => reminderState(reminder) === 'due')
}

/**
 * The groups of the Reminders tab.
 *
 * WHAT: due (fired, open) and upcoming, each the earliest due first; done,
 * the last done first.
 *
 * @param reminders - All reminders, the earliest due first
 */
export function groupReminders(reminders: readonly Reminder[]): { due: Reminder[]; upcoming: Reminder[]; done: Reminder[] } {
  const done = reminders
    .filter((reminder) => reminderState(reminder) === 'done')
    .sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''))
  return {
    due: dueReminders(reminders),
    upcoming: reminders.filter((reminder) => reminderState(reminder) === 'upcoming'),
    done,
  }
}

export interface ReminderNotifyInput {
  /** The due reminders */
  due: readonly Reminder[]
  /** Keys this tab already handled: they never send again */
  handled: ReadonlySet<string>
  /** When this tab opened (epoch ms) */
  openedAtMs: number
  /** True when the tab is hidden or not in focus */
  away: boolean
  /** True when the browser allows notifications */
  allowed: boolean
}

/**
 * Which due reminders get a browser notification now, and which keys this
 * tab handles from now on.
 *
 * WHAT: each new fire is handled once. It sends when the tab is away, the
 * browser allows it, and it fired after the tab opened.
 * WHY not when it fired before the tab opened: then no tab listened, so
 * ingest showed it with notify-send, and a reload must not show it again.
 * WHY not when the tab is in view: the alert in the page shows it.
 *
 * @param input - The due reminders, the handled keys and the tab state
 */
export function planReminderNotifications(input: ReminderNotifyInput): { send: Reminder[]; handle: string[] } {
  const fresh = input.due.filter((reminder) => !input.handled.has(alertKey(reminder)))
  const send = input.away && input.allowed
    ? fresh.filter((reminder) => Date.parse(reminder.firedAt ?? '') >= input.openedAtMs)
    : []
  return { send, handle: fresh.map(alertKey) }
}
