/**
 * Reminder scheduler and desktop notification tests
 *
 * WHY: a fired reminder must reach the open tabs, and a desktop notification
 * must come only when no tab listens, else you get two popups for one
 * reminder. The first check waits one interval, so tabs can connect again
 * after a restart. notify-send must never read your title as an option, and
 * your text must not break its markup.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../logger.js';
import type { Reminder } from '../../types/reminders.js';
import { dueText, escapeMarkup, notifySendArgs, showDesktopNotification, type RunFile } from './desktop-notify.js';
import { startReminderScheduler } from './scheduler.js';

const reminder = (over: Partial<Reminder> = {}): Reminder => ({
  id: 1, title: 'Check PR', details: '', dueAt: '2026-12-04T12:00:00.000Z', firedAt: null, doneAt: null, ...over,
});

describe('startReminderScheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A scheduler whose fireDue answers the given batches, one per check. */
  function setup(batches: Reminder[][], openTabs = 0) {
    const queue = [...batches];
    const deps = {
      fireDue: vi.fn<(nowIso: string) => Reminder[]>(() => queue.shift() ?? []),
      emitChanged: vi.fn(),
      openTabs: vi.fn(() => openTabs),
      notifyDesktop: vi.fn(),
      now: () => new Date('2026-12-04T12:00:05.000Z'),
    };
    return { deps, scheduler: startReminderScheduler(deps, 1_000) };
  }

  it('checks first one interval after the start, then at each interval, until stopped', () => {
    const { deps, scheduler } = setup([]);
    expect(deps.fireDue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(deps.fireDue).toHaveBeenCalledWith('2026-12-04T12:00:05.000Z');
    vi.advanceTimersByTime(1_000);
    expect(deps.fireDue).toHaveBeenCalledTimes(2);
    scheduler.stop();
    vi.advanceTimersByTime(5_000);
    expect(deps.fireDue).toHaveBeenCalledTimes(2);
  });

  it('tells the tabs, and shows a desktop notification only when no tab listens', () => {
    const noTab = setup([[reminder()]], 0);
    noTab.scheduler.check();
    expect(noTab.deps.emitChanged).toHaveBeenCalledOnce();
    expect(noTab.deps.notifyDesktop).toHaveBeenCalledExactlyOnceWith(reminder());

    const withTab = setup([[reminder()]], 2);
    withTab.scheduler.check();
    expect(withTab.deps.emitChanged).toHaveBeenCalledOnce();
    expect(withTab.deps.notifyDesktop).not.toHaveBeenCalled();
  });

  it('tells nobody when no reminder is due', () => {
    const { deps, scheduler } = setup([[]]);
    scheduler.check();
    expect(deps.emitChanged).not.toHaveBeenCalled();
    expect(deps.notifyDesktop).not.toHaveBeenCalled();
  });

  it('logs a failed check and checks again at the next interval', () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const { deps } = setup([]);
    deps.fireDue.mockImplementationOnce(() => { throw new Error('database is locked'); });
    vi.advanceTimersByTime(1_000);
    expect(error).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1_000);
    expect(deps.fireDue).toHaveBeenCalledTimes(2);
  });
});

describe('notifySendArgs', () => {
  it('ends the options before the title, and escapes the markup of the body', () => {
    const now = new Date(2026, 11, 4, 15, 0);
    const dueAt = new Date(2026, 11, 4, 14, 5).toISOString();
    expect(notifySendArgs(reminder({ title: '-h', details: ' a < b & c ', dueAt }), now))
      .toEqual(['--app-name=AgentHive', '--urgency=critical', '--', '-h', 'a &lt; b &amp; c\nDue 14:05']);
  });

  it('has only the due time when there are no details', () => {
    const now = new Date(2026, 11, 4, 15, 0);
    expect(notifySendArgs(reminder({ dueAt: new Date(2026, 11, 4, 9, 0).toISOString() }), now).at(-1)).toBe('Due 09:00');
  });
});

describe('dueText and escapeMarkup', () => {
  it('shows the date of a reminder from another day', () => {
    expect(dueText(new Date(2026, 11, 3, 9, 30).toISOString(), new Date(2026, 11, 4, 8, 0))).toBe('Due Dec 3 09:30');
  });

  it('escapes the three markup characters', () => {
    expect(escapeMarkup('<b>&</b>')).toBe('&lt;b&gt;&amp;&lt;/b&gt;');
  });
});

describe('showDesktopNotification', () => {
  afterEach(() => vi.restoreAllMocks());

  it('runs notify-send with the arguments, and logs a failure', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const run = vi.fn<RunFile>((_file, _args, done) => done(new Error('spawn notify-send ENOENT')));
    showDesktopNotification(reminder(), new Date('2026-12-04T12:00:00.000Z'), run);
    expect(run).toHaveBeenCalledWith('notify-send', expect.arrayContaining(['--', 'Check PR']), expect.any(Function));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ENOENT'));
  });
});
