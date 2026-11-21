/**
 * Session notes API.
 *
 *   GET /api/v1/sessions/:id/notes   the note of a session (SessionNote)
 *   PUT /api/v1/sessions/:id/notes   save it; body SessionNoteUpdate, '' deletes it
 *
 * WHAT: the notes panel of the session page reads and saves its text here.
 * WHY no control token: notes do not type into agents, and they must work
 * where terminal control is off too (`pnpm dev`). The BFF lets only the
 * dashboard's own page through (isTrustedControlRequest).
 *
 * @module ingest/api/notes
 */

import { Hono } from 'hono';
import { getDatabase } from '../db/index.js';
import { getSessionNote, saveSessionNote } from '../db/notes.js';
import { NOTE_MAX_BYTES, noteBytes } from '../../types/notes.js';
import { isValidSessionId } from './params.js';
import { findScopedSession } from './session-scope.js';

/** Same pattern as the other session routes. */

/**
 * The note text of a PUT body, or null when the body is not valid.
 *
 * @param body - Parsed JSON body
 */
export function parseNoteUpdate(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const text = (body as Record<string, unknown>).body;
  return typeof text === 'string' ? text : null;
}

export const notesRoutes = new Hono();

notesRoutes.get('/api/v1/sessions/:id/notes', (c) => {
  const sessionId = c.req.param('id');
  if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
  const db = getDatabase();
  // Scoped to a provider (the BFF sends its [tool]): only a session of that provider.
  const source = c.req.query('source');
  if (source && !findScopedSession(db, sessionId, source)) return c.json({ error: 'Session not found' }, 404);
  return c.json(getSessionNote(db, sessionId));
});

notesRoutes.put('/api/v1/sessions/:id/notes', async (c) => {
  const sessionId = c.req.param('id');
  if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
  const body = parseNoteUpdate(await c.req.json().catch(() => null));
  if (body === null) return c.json({ error: 'Invalid note' }, 400);
  if (noteBytes(body) > NOTE_MAX_BYTES) return c.json({ error: 'Note too large' }, 413);
  const db = getDatabase();
  // A note only for a known session, so no row is left that no page shows.
  if (!findScopedSession(db, sessionId, c.req.query('source'))) {
    return c.json({ error: 'Session not found' }, 404);
  }
  return c.json(saveSessionNote(db, sessionId, body));
});
