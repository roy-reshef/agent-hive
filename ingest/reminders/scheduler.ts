/**
 * Reminder scheduler: fires each reminder at its time.
 *
 * WHAT: every REMINDER_CHECK_MS it marks the reminders whose time came as
 * fired, tells the open dashboard tabs, and, when no tab listens, shows each
 * one as a desktop notification. check() runs the same step at once (after
 * you add or change a reminder).
 * WHY a check every 15 s, not one timer set to the next time: Node timers do
 * not count the time the computer sleeps, so a long timer fires late by that
 * time. One check is one indexed query.
 * WHY the first check one interval after the start: after a restart, the
 * open tabs connect again first, so a reminder that came due while AgentHive
 * was stopped shows in them, and not also as a desktop notification.
 *
 * @module ingest/reminders/scheduler
 */

import { logger } from '../logger.js';
import type { Reminder } from '../../types/reminders.js';

/** Time between two checks. */
export const REMINDER_CHECK_MS = 15_000;

export interface ReminderSchedulerDeps {
  /** Mark the open reminders whose time came as fired; returns them */
  fireDue: (nowIso: string) => Reminder[];
  /** Tell the open dashboard tabs that the reminders changed */
  emitChanged: () => void;
  /** How many dashboard tabs listen now (SSE subscribers) */
  openTabs: () => number;
  /** Show one reminder as a desktop notification */
  notifyDesktop: (reminder: Reminder) => void;
  /** Now (tests pass a fixed clock) */
  now?: () => Date;
}

export interface ReminderScheduler {
  /** Check now */
  check(): void;
  /** Stop the checks */
  stop(): void;
}

/**
 * Start the checks.
 *
 * @param deps       - What a check reads and calls
 * @param intervalMs - Time between two checks
 */
export function startReminderScheduler(deps: ReminderSchedulerDeps, intervalMs: number = REMINDER_CHECK_MS): ReminderScheduler {
  const now = deps.now ?? (() => new Date());

  const check = (): void => {
    try {
      const fired = deps.fireDue(now().toISOString());
      if (fired.length === 0) return;
      deps.emitChanged();
      if (deps.openTabs() > 0) return;
      for (const reminder of fired) deps.notifyDesktop(reminder);
    } catch (err) {
      logger.error('[reminders] check failed:', err);
    }
  };

  const timer = setInterval(check, intervalMs);
  timer.unref?.();
  return { check, stop: () => clearInterval(timer) };
}
