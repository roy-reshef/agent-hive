/**
 * Session notes storage.
 *
 * WHAT: read and write the one plain-text note of a session
 * (table session_notes).
 * WHY a table without a foreign key: the note is the only data in the DB
 * that the user writes and the JSONL files cannot rebuild, so a sessions
 * table rebuild must not cascade-delete it. Retention deletes it together
 * with its session.
 *
 * @module ingest/db/notes
 */

import type Database from 'better-sqlite3';
import type { SessionNote } from '../../types/notes.js';

/**
 * The note of a session; an empty note when it has none.
 *
 * @param database  - Open DB connection
 * @param sessionId - Session id
 */
export function getSessionNote(database: Database.Database, sessionId: string): SessionNote {
  const row = database
    .prepare('SELECT body, updated_at FROM session_notes WHERE session_id = ?')
    .get(sessionId) as { body: string; updated_at: string } | undefined;
  return { sessionId, body: row?.body ?? '', updatedAt: row?.updated_at ?? null };
}

/**
 * Save the note of a session. An empty body deletes the note.
 *
 * WHY delete on empty: a cleared pad leaves no row behind, and GET answers
 * the same for "never written" and "cleared".
 *
 * @param database  - Open DB connection
 * @param sessionId - Session id
 * @param body      - Note text
 * @param now       - Save time (tests pass a fixed one)
 * @returns The note as stored
 */
export function saveSessionNote(
  database: Database.Database,
  sessionId: string,
  body: string,
  now: Date = new Date(),
): SessionNote {
  if (body === '') {
    database.prepare('DELETE FROM session_notes WHERE session_id = ?').run(sessionId);
    return { sessionId, body: '', updatedAt: null };
  }
  const updatedAt = now.toISOString();
  database.prepare(`
    INSERT INTO session_notes (session_id, body, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at
  `).run(sessionId, body, updatedAt);
  return { sessionId, body, updatedAt };
}
