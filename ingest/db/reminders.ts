/**
 * Reminders storage.
 *
 * WHAT: list, add, change and delete the reminders (table reminders), and
 * mark the ones whose time came as fired.
 * WHY fired_at in the DB: a reminder fires once, also across a restart, and
 * every dashboard tab shows the same open reminders.
 *
 * @module ingest/db/reminders
 */

import type Database from 'better-sqlite3';
import type { Reminder, ReminderInput, ReminderPatch } from '../../types/reminders.js';

/** One row of reminders. */
interface ReminderRow {
  id: number;
  title: string;
  details: string;
  due_at: string;
  fired_at: string | null;
  done_at: string | null;
}

const COLUMNS = 'id, title, details, due_at, fired_at, done_at';

/** The API shape of a row. */
function toReminder(row: ReminderRow): Reminder {
  return { id: row.id, title: row.title, details: row.details, dueAt: row.due_at, firedAt: row.fired_at, doneAt: row.done_at };
}

/**
 * All reminders, the earliest due first.
 *
 * @param database - Open DB connection
 */
export function listReminders(database: Database.Database): Reminder[] {
  return (database.prepare(`SELECT ${COLUMNS} FROM reminders ORDER BY due_at, id`).all() as ReminderRow[]).map(toReminder);
}

/**
 * One reminder, or null when no reminder has this id.
 *
 * @param database - Open DB connection
 * @param id       - Reminder id
 */
export function getReminder(database: Database.Database, id: number): Reminder | null {
  const row = database.prepare(`SELECT ${COLUMNS} FROM reminders WHERE id = ?`).get(id) as ReminderRow | undefined;
  return row ? toReminder(row) : null;
}

/**
 * Add a reminder. It waits for its time, also when that time has passed:
 * the next check fires it.
 *
 * @param database - Open DB connection
 * @param input    - The checked new reminder
 * @returns The reminder as stored
 */
export function createReminder(database: Database.Database, input: ReminderInput): Reminder {
  const { lastInsertRowid } = database
    .prepare('INSERT INTO reminders (title, details, due_at) VALUES (?, ?, ?)')
    .run(input.title, input.details, input.dueAt);
  return getReminder(database, Number(lastInsertRowid))!;
}

/**
 * Change a reminder.
 *
 * WHAT: a new time makes it wait for that time again (Postpone, Edit), so it
 * fires again then. A change of the title or the details alone keeps a fired
 * reminder open on screen. done true marks it done; false opens it again.
 *
 * @param database - Open DB connection
 * @param id       - Reminder id
 * @param patch    - The checked fields to change
 * @param now      - Time of the change (tests pass a fixed one)
 * @returns The reminder as stored, or null when no reminder has this id
 */
export function updateReminder(
  database: Database.Database,
  id: number,
  patch: ReminderPatch,
  now: Date = new Date(),
): Reminder | null {
  const current = getReminder(database, id);
  if (!current) return null;
  const dueAt = patch.dueAt ?? current.dueAt;
  const firedAt = dueAt === current.dueAt ? current.firedAt : null;
  const doneAt = patch.done === undefined ? current.doneAt : patch.done ? (current.doneAt ?? now.toISOString()) : null;
  database
    .prepare('UPDATE reminders SET title = ?, details = ?, due_at = ?, fired_at = ?, done_at = ? WHERE id = ?')
    .run(patch.title ?? current.title, patch.details ?? current.details, dueAt, firedAt, doneAt, id);
  return getReminder(database, id);
}

/**
 * Delete a reminder.
 *
 * @param database - Open DB connection
 * @param id       - Reminder id
 * @returns False when no reminder has this id
 */
export function deleteReminder(database: Database.Database, id: number): boolean {
  return database.prepare('DELETE FROM reminders WHERE id = ?').run(id).changes > 0;
}

/**
 * Mark the open reminders whose time came as fired, each one once.
 *
 * WHY one UPDATE ... RETURNING: the check and the mark are one step, so a
 * reminder cannot fire twice.
 *
 * @param database - Open DB connection
 * @param nowIso   - Now (ISO, UTC)
 * @returns The reminders that fired now
 */
export function fireDueReminders(database: Database.Database, nowIso: string): Reminder[] {
  const rows = database
    .prepare(`UPDATE reminders SET fired_at = ? WHERE fired_at IS NULL AND done_at IS NULL AND due_at <= ? RETURNING ${COLUMNS}`)
    .all(nowIso, nowIso) as ReminderRow[];
  return rows.map(toReminder).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}
