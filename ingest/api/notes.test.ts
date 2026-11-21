/**
 * Session notes tests (DB functions and ingest routes)
 *
 * WHY: the note is the only DB data the user writes and the JSONL files
 * cannot rebuild. A save must replace the old text, an empty save must leave
 * no row, and the routes must refuse bad ids, bad bodies, unknown sessions
 * and notes over the size limit.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { Hono } from 'hono';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { getSessionNote, saveSessionNote } from '../db/notes.js';
import { NOTE_MAX_BYTES } from '../../types/notes.js';
import { notesRoutes, parseNoteUpdate } from './notes.js';

let dbPath: string;

beforeEach(() => {
  dbPath = join(tmpdir(), `notes-${randomUUID()}.db`);
  openDatabase({ path: dbPath });
  initSchema();
  getDatabase()
    .prepare(`INSERT INTO sessions (id, source, project, status, file_path) VALUES ('s-1', 'claude-code', 'p', 'idle', '/x/s-1.jsonl')`)
    .run();
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

describe('session notes storage', () => {
  it('returns an empty note for a session without one', () => {
    expect(getSessionNote(getDatabase(), 's-1')).toEqual({ sessionId: 's-1', body: '', updatedAt: null });
  });

  it('saves a note and replaces it on the next save', () => {
    const db = getDatabase();
    saveSessionNote(db, 's-1', 'first', new Date('2026-11-15T10:00:00.000Z'));
    const saved = saveSessionNote(db, 's-1', 'second', new Date('2026-11-15T11:00:00.000Z'));

    expect(saved).toEqual({ sessionId: 's-1', body: 'second', updatedAt: '2026-11-15T11:00:00.000Z' });
    expect(getSessionNote(db, 's-1')).toEqual(saved);
  });

  it('deletes the row when the note is saved empty', () => {
    const db = getDatabase();
    saveSessionNote(db, 's-1', 'memo');
    expect(saveSessionNote(db, 's-1', '')).toEqual({ sessionId: 's-1', body: '', updatedAt: null });
    expect(db.prepare('SELECT COUNT(*) AS n FROM session_notes').get()).toEqual({ n: 0 });
  });
});

describe('parseNoteUpdate', () => {
  it('accepts a string body, also an empty one', () => {
    expect(parseNoteUpdate({ body: 'x' })).toBe('x');
    expect(parseNoteUpdate({ body: '' })).toBe('');
  });

  it('refuses anything else', () => {
    expect(parseNoteUpdate(null)).toBeNull();
    expect(parseNoteUpdate({})).toBeNull();
    expect(parseNoteUpdate({ body: 5 })).toBeNull();
  });
});

describe('notes routes', () => {
  const app = new Hono();
  app.route('/', notesRoutes);

  const put = (id: string, body: unknown) => app.request(`/api/v1/sessions/${id}/notes`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('saves with PUT and reads back with GET', async () => {
    const saved = await put('s-1', { body: 'copied from the terminal' });
    expect(saved.status).toBe(200);

    const res = await app.request('/api/v1/sessions/s-1/notes');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sessionId: 's-1', body: 'copied from the terminal' });
  });

  it('refuses a bad session id', async () => {
    expect((await app.request('/api/v1/sessions/bad%20id/notes')).status).toBe(400);
    expect((await put('bad%20id', { body: 'x' })).status).toBe(400);
  });

  it('refuses a body that is not a note', async () => {
    expect((await put('s-1', { text: 'x' })).status).toBe(400);
  });

  it('refuses a note for an unknown session', async () => {
    expect((await put('nope', { body: 'x' })).status).toBe(404);
  });

  it('refuses a note over the size limit, counted in UTF-8 bytes', async () => {
    // Each "é" is 2 bytes: under the limit in characters, over it in bytes.
    const tooLarge = 'é'.repeat(NOTE_MAX_BYTES / 2 + 1);
    expect((await put('s-1', { body: tooLarge })).status).toBe(413);
    expect((await put('s-1', { body: 'a'.repeat(NOTE_MAX_BYTES) })).status).toBe(200);
  });
});
