/**
 * Delete one session from the DB, for the Delete button of a session page.
 *
 * WHAT: removes the session and its subagent sessions, every row derived from
 * them (see deleteSessionRows), their notes, the pins that name them, and
 * their rows in the metrics log.
 * WHY more than retention: retention keeps the pins and the metrics log;
 * here you asked for the session to go from the whole system.
 * WHY its pins go: a pin keeps a copy of the transcript and puts it back
 * when the file is gone (sync/pin-copies.ts), so the session would return.
 *
 * @module ingest/db/delete-session
 */

import type Database from 'better-sqlite3';
import { deleteSessionRows } from './retention.js';

/** A session of the group and its transcript. */
export interface GroupFile {
  id: string;
  filePath: string;
}

/** The ids of a session and of its subagent sessions. */
const GROUP_SQL = "SELECT id FROM sessions WHERE id = ? OR (root_session_id = ? AND relationship_type = 'subagent')";

/**
 * The session and its subagent sessions, with their transcripts.
 *
 * @param db        - Open DB
 * @param sessionId - The main session
 */
export function sessionGroupFiles(db: Database.Database, sessionId: string): GroupFile[] {
  return db.prepare(`SELECT id, file_path AS filePath FROM sessions WHERE id IN (${GROUP_SQL})`)
    .all(sessionId, sessionId) as GroupFile[];
}

/**
 * Delete a session and its subagent sessions from the DB.
 *
 * @param db        - Open DB
 * @param sessionId - The main session
 * @returns sessions: how many session rows went; pinnedIds: the sessions whose pins went, for their copies
 */
export function deleteSessionGroup(db: Database.Database, sessionId: string): { sessions: number; pinnedIds: string[] } {
  return db.transaction(() => {
    db.exec('CREATE TEMP TABLE IF NOT EXISTS deleted_session_ids (id TEXT PRIMARY KEY)');
    db.exec('DELETE FROM deleted_session_ids');
    db.prepare(`INSERT INTO deleted_session_ids (id) ${GROUP_SQL}`).run(sessionId, sessionId);
    const ids = 'SELECT id FROM deleted_session_ids';
    const pinnedIds = (db.prepare(`SELECT DISTINCT session_id AS id FROM mission_pins WHERE session_id IN (${ids})`)
      .all() as Array<{ id: string }>).map((row) => row.id);
    db.exec(`
      DELETE FROM mission_pins WHERE session_id IN (${ids});
      DELETE FROM agent_phases WHERE session_id IN (${ids});
      DELETE FROM session_seen WHERE session_id IN (${ids});
    `);
    const sessions = deleteSessionRows(db, ids);
    db.exec('DELETE FROM deleted_session_ids');
    return { sessions, pinnedIds };
  })();
}
