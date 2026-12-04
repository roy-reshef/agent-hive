/**
 * Reminders tests (input checks, DB functions and ingest routes)
 *
 * WHY: a reminder must fire once, a new time must make it wait again, a
 * change of the text alone must keep a fired reminder on screen, and the
 * routes must refuse bad ids and bodies and call onChange after each change.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { Hono } from 'hono';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { createReminder, deleteReminder, fireDueReminders, getReminder, listReminders, updateReminder } from '../db/reminders.js';
import { parseReminderInput, parseReminderPatch, reminderState, REMINDER_DETAILS_MAX, REMINDER_TITLE_MAX } from '../../types/reminders.js';
import { createRemindersRoutes, parseReminderId } from './reminders.js';

let dbPath: string;

beforeEach(() => {
  dbPath = join(tmpdir(), `reminders-${randomUUID()}.db`);
  openDatabase({ path: dbPath });
  initSchema();
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

const input = (title: string, dueAt: string) => ({ title, details: '', dueAt });

describe('parseReminderInput', () => {
  it('trims the title, fills empty details and keeps the time as UTC', () => {
    expect(parseReminderInput({ title: '  Check PR  ', dueAt: '2026-12-04T16:00:00+02:00' }))
      .toEqual({ title: 'Check PR', details: '', dueAt: '2026-12-04T14:00:00.000Z' });
  });

  it('refuses an empty or long title, long details and a time that is not ISO with a zone', () => {
    const dueAt = '2026-12-04T14:00:00.000Z';
    expect(parseReminderInput({ title: '   ', dueAt })).toBeNull();
    expect(parseReminderInput({ title: 'x'.repeat(REMINDER_TITLE_MAX + 1), dueAt })).toBeNull();
    expect(parseReminderInput({ title: 'x', details: 'y'.repeat(REMINDER_DETAILS_MAX + 1), dueAt })).toBeNull();
    expect(parseReminderInput({ title: 'x', dueAt: '1' })).toBeNull();
    expect(parseReminderInput({ title: 'x', dueAt: '2026-12-04T14:00' })).toBeNull();
    expect(parseReminderInput(null)).toBeNull();
    expect(parseReminderInput([])).toBeNull();
  });
});

describe('parseReminderPatch', () => {
  it('keeps only the fields that are given', () => {
    expect(parseReminderPatch({ done: true })).toEqual({ done: true });
    expect(parseReminderPatch({ title: ' New ', dueAt: '2026-12-05T09:00:00.000Z' }))
      .toEqual({ title: 'New', dueAt: '2026-12-05T09:00:00.000Z' });
  });

  it('refuses no change and a field that is not valid', () => {
    expect(parseReminderPatch({})).toBeNull();
    expect(parseReminderPatch({ done: 'yes' })).toBeNull();
    expect(parseReminderPatch({ title: '' })).toBeNull();
    expect(parseReminderPatch({ dueAt: 'soon' })).toBeNull();
  });
});

describe('parseReminderId', () => {
  it('accepts a positive whole number only', () => {
    expect(parseReminderId('12')).toBe(12);
    expect(parseReminderId('0')).toBeNull();
    expect(parseReminderId('-1')).toBeNull();
    expect(parseReminderId('1e3')).toBeNull();
  });
});

describe('reminders storage', () => {
  it('lists the reminders, the earliest due first', () => {
    const db = getDatabase();
    createReminder(db, input('later', '2026-12-04T12:00:00.000Z'));
    createReminder(db, input('sooner', '2026-12-04T10:00:00.000Z'));
    expect(listReminders(db).map((reminder) => reminder.title)).toEqual(['sooner', 'later']);
  });

  it('fires a due reminder once, and not a done one or a later one', () => {
    const db = getDatabase();
    const due = createReminder(db, input('due', '2026-12-04T10:00:00.000Z'));
    const later = createReminder(db, input('later', '2026-12-04T12:00:00.000Z'));
    const done = createReminder(db, input('done', '2026-12-04T09:00:00.000Z'));
    updateReminder(db, done.id, { done: true });

    expect(fireDueReminders(db, '2026-12-04T11:00:00.000Z').map((reminder) => reminder.title)).toEqual(['due']);
    expect(fireDueReminders(db, '2026-12-04T11:00:15.000Z')).toEqual([]);
    expect(getReminder(db, due.id)?.firedAt).toBe('2026-12-04T11:00:00.000Z');
    expect(reminderState(getReminder(db, later.id)!)).toBe('upcoming');
  });

  it('makes a reminder wait again when its time changes, and keeps it fired when only the text changes', () => {
    const db = getDatabase();
    const { id } = createReminder(db, input('Check PR', '2026-12-04T10:00:00.000Z'));
    fireDueReminders(db, '2026-12-04T10:00:00.000Z');

    expect(updateReminder(db, id, { title: 'Check the PR', details: 'and CI' })).toMatchObject({
      title: 'Check the PR', details: 'and CI', firedAt: '2026-12-04T10:00:00.000Z',
    });
    expect(updateReminder(db, id, { dueAt: '2026-12-04T11:00:00.000Z' })).toMatchObject({ dueAt: '2026-12-04T11:00:00.000Z', firedAt: null });
  });

  it('marks a reminder done, keeps the first done time, and opens it again', () => {
    const db = getDatabase();
    const { id } = createReminder(db, input('Check PR', '2026-12-04T10:00:00.000Z'));
    expect(updateReminder(db, id, { done: true }, new Date('2026-12-04T10:05:00.000Z'))?.doneAt).toBe('2026-12-04T10:05:00.000Z');
    expect(updateReminder(db, id, { done: true }, new Date('2026-12-04T10:09:00.000Z'))?.doneAt).toBe('2026-12-04T10:05:00.000Z');
    expect(updateReminder(db, id, { done: false })?.doneAt).toBeNull();
  });

  it('deletes a reminder, and changes nothing for an unknown id', () => {
    const db = getDatabase();
    const { id } = createReminder(db, input('Check PR', '2026-12-04T10:00:00.000Z'));
    expect(updateReminder(db, id + 1, { done: true })).toBeNull();
    expect(deleteReminder(db, id + 1)).toBe(false);
    expect(deleteReminder(db, id)).toBe(true);
    expect(listReminders(db)).toEqual([]);
  });
});

describe('reminders routes', () => {
  const onChange = vi.fn();
  const app = new Hono();
  app.route('/', createRemindersRoutes({ onChange }));

  const send = (method: string, path: string, body?: unknown) => app.request(`/api/v1/reminders${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  beforeEach(() => onChange.mockClear());

  it('adds, lists, changes and deletes, and calls onChange after each change', async () => {
    const created = await send('POST', '', { title: 'Check PR', details: 'and CI', dueAt: '2026-12-04T14:00:00.000Z' });
    expect(created.status).toBe(201);
    const { id } = await created.json() as { id: number };

    expect(await (await send('GET', '')).json()).toEqual({
      reminders: [{ id, title: 'Check PR', details: 'and CI', dueAt: '2026-12-04T14:00:00.000Z', firedAt: null, doneAt: null }],
    });
    const patched = await send('PATCH', `/${id}`, { done: true });
    expect(patched.status).toBe(200);
    expect((await patched.json() as { doneAt: string | null }).doneAt).not.toBeNull();
    expect(await (await send('DELETE', `/${id}`)).json()).toEqual({ deleted: true });
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('refuses bad ids and bodies, answers 404 for an unknown id, and calls no onChange', async () => {
    expect((await send('POST', '', { title: '' })).status).toBe(400);
    expect((await send('PATCH', '/abc', { done: true })).status).toBe(400);
    expect((await send('PATCH', '/7', { nope: 1 })).status).toBe(400);
    expect((await send('PATCH', '/7', { done: true })).status).toBe(404);
    expect((await send('DELETE', '/0')).status).toBe(400);
    expect((await send('DELETE', '/7')).status).toBe(404);
    expect(onChange).not.toHaveBeenCalled();
  });
});
