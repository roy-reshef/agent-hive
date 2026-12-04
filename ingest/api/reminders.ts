/**
 * Reminders API.
 *
 *   GET    /api/v1/reminders       all reminders (ReminderList)
 *   POST   /api/v1/reminders       add one; body ReminderInput; 201 Reminder
 *   PATCH  /api/v1/reminders/:id   change one; body ReminderPatch; Reminder
 *   DELETE /api/v1/reminders/:id   delete one; { deleted: true }
 *
 * WHAT: the Reminders tab and the reminder alert read and change the
 * reminders here. Each change calls onChange, which tells the open tabs and
 * fires a reminder whose new time has passed.
 * WHY no control token: reminders do not type into agents, and they must work
 * where terminal control is off too (`pnpm dev`). The BFF lets only the
 * dashboard's own page through (isTrustedControlRequest), as for the notes.
 *
 * @module ingest/api/reminders
 */

import { Hono } from 'hono';
import { getDatabase } from '../db/index.js';
import { createReminder, deleteReminder, listReminders, updateReminder } from '../db/reminders.js';
import { parseReminderInput, parseReminderPatch } from '../../types/reminders.js';

export interface RemindersRouteDeps {
  /** Called after each change */
  onChange: () => void;
}

/**
 * A reminder id from the path, or null when it is not a positive whole number.
 *
 * @param raw - The :id segment
 */
export function parseReminderId(raw: string): number | null {
  return /^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : null;
}

/**
 * The reminders routes.
 *
 * @param deps - What a change calls
 */
export function createRemindersRoutes(deps: RemindersRouteDeps): Hono {
  const routes = new Hono();

  routes.get('/api/v1/reminders', (c) => c.json({ reminders: listReminders(getDatabase()) }));

  routes.post('/api/v1/reminders', async (c) => {
    const input = parseReminderInput(await c.req.json().catch(() => null));
    if (!input) return c.json({ error: 'Invalid reminder' }, 400);
    const reminder = createReminder(getDatabase(), input);
    deps.onChange();
    return c.json(reminder, 201);
  });

  routes.patch('/api/v1/reminders/:id', async (c) => {
    const id = parseReminderId(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid reminder id' }, 400);
    const patch = parseReminderPatch(await c.req.json().catch(() => null));
    if (!patch) return c.json({ error: 'Invalid reminder' }, 400);
    const reminder = updateReminder(getDatabase(), id, patch);
    if (!reminder) return c.json({ error: 'Reminder not found' }, 404);
    deps.onChange();
    return c.json(reminder);
  });

  routes.delete('/api/v1/reminders/:id', (c) => {
    const id = parseReminderId(c.req.param('id'));
    if (id === null) return c.json({ error: 'Invalid reminder id' }, 400);
    if (!deleteReminder(getDatabase(), id)) return c.json({ error: 'Reminder not found' }, 404);
    deps.onChange();
    return c.json({ deleted: true });
  });

  return routes;
}
