/**
 * Reminders contract between ingest, the BFF and the browser.
 *
 * WHAT: a reminder is a title and details that you want to see at a set
 * time. Ingest keeps it and fires it at that time; the dashboard then shows
 * it until you mark it done, postpone it or delete it.
 * WHY a shared file: ingest, the BFF and the browser must agree on the shape,
 * the limits and the check of what the browser sends.
 */

/** One reminder, as GET .../reminders lists it. */
export interface Reminder {
  id: number
  title: string
  /** Plain text; '' when it has none */
  details: string
  /** When it is due (ISO, UTC) */
  dueAt: string
  /** When ingest fired it (ISO); null while it waits for its time */
  firedAt: string | null
  /** When you marked it done (ISO); null while it is open */
  doneAt: string | null
}

/** GET .../reminders response. */
export interface ReminderList {
  reminders: Reminder[]
}

/** POST .../reminders body: a new reminder. */
export interface ReminderInput {
  title: string
  details: string
  dueAt: string
}

/**
 * PATCH .../reminders/:id body: only the fields to change. A new dueAt makes
 * the reminder wait for that time again; done marks it done (true) or open (false).
 */
export interface ReminderPatch {
  title?: string
  details?: string
  dueAt?: string
  done?: boolean
}

/** Longest title, in characters. WHY: it is one line in a notification and in a table row. */
export const REMINDER_TITLE_MAX = 200
/** Longest details text, in characters. WHY: the DB must not grow without a limit. */
export const REMINDER_DETAILS_MAX = 4000

/** Where a reminder is: it waits for its time, it fired and is open, or it is done. */
export type ReminderState = 'upcoming' | 'due' | 'done'

/**
 * The state of a reminder.
 *
 * @param reminder - The reminder
 */
export function reminderState(reminder: Pick<Reminder, 'firedAt' | 'doneAt'>): ReminderState {
  if (reminder.doneAt) return 'done'
  return reminder.firedAt ? 'due' : 'upcoming'
}

/** An ISO time with a zone, as Date.toISOString writes it. WHY strict: Date.parse also reads "1" as a year. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/

/** A trimmed title within the limit, or null. */
function cleanTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const title = value.trim()
  return title !== '' && title.length <= REMINDER_TITLE_MAX ? title : null
}

/** Details within the limit, or null. */
function cleanDetails(value: unknown): string | null {
  return typeof value === 'string' && value.length <= REMINDER_DETAILS_MAX ? value : null
}

/** The time as UTC ISO, or null when it is not an ISO time. */
function cleanTime(value: unknown): string | null {
  if (typeof value !== 'string' || !ISO_TIME.test(value)) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/** True for a plain JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * A new reminder from a POST body, or null when the body is not valid.
 *
 * WHAT: the title is trimmed and must not be empty; details may be left out;
 * the time is stored as UTC ISO.
 *
 * @param body - Parsed JSON body
 */
export function parseReminderInput(body: unknown): ReminderInput | null {
  if (!isObject(body)) return null
  const title = cleanTitle(body.title)
  const details = body.details === undefined ? '' : cleanDetails(body.details)
  const dueAt = cleanTime(body.dueAt)
  return title !== null && details !== null && dueAt !== null ? { title, details, dueAt } : null
}

/**
 * The change of a PATCH body, or null when a field is not valid or no field is given.
 *
 * @param body - Parsed JSON body
 */
export function parseReminderPatch(body: unknown): ReminderPatch | null {
  if (!isObject(body)) return null
  const patch: ReminderPatch = {}
  if ('title' in body) {
    const title = cleanTitle(body.title)
    if (title === null) return null
    patch.title = title
  }
  if ('details' in body) {
    const details = cleanDetails(body.details)
    if (details === null) return null
    patch.details = details
  }
  if ('dueAt' in body) {
    const dueAt = cleanTime(body.dueAt)
    if (dueAt === null) return null
    patch.dueAt = dueAt
  }
  if ('done' in body) {
    if (typeof body.done !== 'boolean') return null
    patch.done = body.done
  }
  return Object.keys(patch).length > 0 ? patch : null
}
