/**
 * Desktop notification of a reminder, with notify-send.
 *
 * WHAT: shows the title, the details and the due time as a desktop
 * notification of the OS (KDE, GNOME and others that have libnotify).
 * WHY notify-send: when no dashboard tab is open, no browser can show
 * anything; ingest still runs and can.
 * WHY critical urgency: the desktop then keeps it on screen until you close
 * it, so a reminder that fires while you are away from the screen is still
 * there when you come back.
 *
 * @module ingest/reminders/desktop-notify
 */

import { execFile } from 'child_process';
import { logger } from '../logger.js';
import type { Reminder } from '../../types/reminders.js';

/** Runs a program with its arguments, no shell; the callback gets the error or null. */
export type RunFile = (file: string, args: string[], done: (err: Error | null) => void) => void;

/** How long notify-send may take before it is stopped. */
const NOTIFY_TIMEOUT_MS = 10_000;

/** Runs a program with execFile. */
const runFile: RunFile = (file, args, done) => {
  execFile(file, args, { timeout: NOTIFY_TIMEOUT_MS }, (err) => done(err));
};

/**
 * Text with the markup characters escaped.
 *
 * WHY: notification servers read the body as simple markup, so a "<" or "&"
 * in your text could hide the rest of it.
 *
 * @param text - Plain text
 */
export function escapeMarkup(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * "Due 14:00", with the date before the time when it is not today.
 *
 * WHY the date: a reminder that came due while AgentHive was stopped can be
 * from an earlier day.
 *
 * @param dueAt - When it was due (ISO)
 * @param now   - Now
 */
export function dueText(dueAt: string, now: Date): string {
  const due = new Date(dueAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const clock = `${pad(due.getHours())}:${pad(due.getMinutes())}`;
  if (due.toDateString() === now.toDateString()) return `Due ${clock}`;
  return `Due ${due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${clock}`;
}

/**
 * The notify-send arguments for one reminder.
 *
 * WHY "--" before the title: a title that starts with "-" must not be read as an option.
 *
 * @param reminder - The reminder
 * @param now      - Now
 */
export function notifySendArgs(reminder: Reminder, now: Date): string[] {
  const body = [reminder.details.trim(), dueText(reminder.dueAt, now)].filter(Boolean).join('\n');
  return ['--app-name=AgentHive', '--urgency=critical', '--', reminder.title, escapeMarkup(body)];
}

/**
 * Show one reminder as a desktop notification. A failure (no notify-send, no
 * desktop session) goes to the log; the reminder still shows in the next tab
 * that opens.
 *
 * @param reminder - The reminder
 * @param now      - Now
 * @param run      - Runs the program (tests pass a fake)
 */
export function showDesktopNotification(reminder: Reminder, now: Date = new Date(), run: RunFile = runFile): void {
  run('notify-send', notifySendArgs(reminder, now), (err) => {
    if (err) logger.warn(`[reminders] notify-send failed: ${err.message}`);
  });
}
