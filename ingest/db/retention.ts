/**
 * Data Retention and Space Reclaim
 *
 * WHAT: deletes sessions that have had no activity for the retention period,
 * and gives free space back to the file system with VACUUM when enough of
 * the DB file is free.
 *
 * WHY: without retention the DB keeps every session forever. Claude Code
 * deletes its transcripts after 30 days by default, so the DB keeps the same
 * span. SQLite reuses the pages that deleted rows free, so retention alone
 * stops the growth; VACUUM only shrinks the file, and it blocks the DB while
 * it runs (about 30 s for 700 MB), so it runs at startup only.
 *
 * @module ingest/db/retention
 */

import type Database from 'better-sqlite3';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The oldest activity time a session may have to stay in the DB.
 *
 * @param retentionDays - Days of activity to keep
 * @param now           - The current time (tests pass a fixed one)
 * @returns ISO timestamp; sessions whose last activity is older are removed
 */
export function retentionCutoffIso(retentionDays: number, now: Date = new Date()): string {
  return new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
}

/**
 * Delete every session group whose last activity is older than `cutoffIso`.
 *
 * A group is a root session with all its subagent sessions (same
 * COALESCE(root_session_id, id)). WHY by group: a subagent can be idle for a
 * month while its root session is still active; deleting it alone would
 * break the root session's subagent links.
 *
 * Last activity is the latest of file_mtime, ended_at and started_at.
 * Rows are deleted table by table, not by ON DELETE CASCADE, because the
 * connection does not always have foreign keys on. The file cursors go too,
 * so a file that returns gets a full parse. The session notes go too: the
 * session page that shows them is gone.
 * A group that holds a kept session stays, however old: the sessions of a
 * pinned mission (db/pins.ts) are never deleted while the pin lasts.
 *
 * @param database  - Open DB connection
 * @param cutoffIso - Groups with no activity after this time are deleted
 * @param keepIds   - Sessions whose groups stay (the pinned ones)
 * @returns The number of deleted sessions
 */
export function deleteSessionsOutsideRetention(
  database: Database.Database,
  cutoffIso: string,
  keepIds: ReadonlySet<string> = new Set(),
): number {
  return database.transaction(() => {
    database.exec('CREATE TEMP TABLE IF NOT EXISTS retention_session_ids (id TEXT PRIMARY KEY)');
    database.exec('DELETE FROM retention_session_ids');
    database.exec('CREATE TEMP TABLE IF NOT EXISTS retention_keep_ids (id TEXT PRIMARY KEY)');
    database.exec('DELETE FROM retention_keep_ids');
    const keep = database.prepare('INSERT OR IGNORE INTO retention_keep_ids (id) VALUES (?)');
    for (const id of keepIds) keep.run(id);
    database.prepare(`
      INSERT INTO retention_session_ids (id)
      SELECT s.id
      FROM sessions s
      JOIN (
        SELECT
          COALESCE(root_session_id, id) AS group_id,
          MAX(MAX(COALESCE(file_mtime, ''), COALESCE(ended_at, ''), COALESCE(started_at, ''))) AS last_activity
        FROM sessions
        GROUP BY COALESCE(root_session_id, id)
      ) g ON g.group_id = COALESCE(s.root_session_id, s.id)
      WHERE g.last_activity < ?
        AND g.group_id NOT IN (
          SELECT COALESCE(root_session_id, id) FROM sessions WHERE id IN (SELECT id FROM retention_keep_ids)
        )
    `).run(cutoffIso);

    const ids = 'SELECT id FROM retention_session_ids';
    const deleted = deleteSessionRows(database, ids);
    database.exec('DELETE FROM retention_session_ids');
    database.exec('DELETE FROM retention_keep_ids');
    return deleted;
  })();
}

/**
 * Delete the sessions that a query names, with every row derived from them
 * and their notes. The caller runs it in a transaction.
 *
 * WHY shared: retention and the Delete button of a session page
 * (db/delete-session.ts) must remove the same rows, or the dashboard shows
 * orphans.
 *
 * @param database - Open DB connection
 * @param idsSql   - A SELECT that gives the session ids, such as one on a temp table
 * @returns The number of deleted sessions
 */
export function deleteSessionRows(database: Database.Database, idsSql: string): number {
  database.exec(`
    DELETE FROM tool_result_events
      WHERE tool_call_id IN (SELECT id FROM tool_calls WHERE session_id IN (${idsSql}));
    DELETE FROM tool_calls WHERE session_id IN (${idsSql});
    DELETE FROM messages WHERE session_id IN (${idsSql});
    DELETE FROM subagent_links WHERE session_id IN (${idsSql});
    DELETE FROM session_token_daily WHERE session_id IN (${idsSql});
    DELETE FROM ingest_file_cursors WHERE session_id IN (${idsSql});
    DELETE FROM session_notes WHERE session_id IN (${idsSql});
  `);
  return database.prepare(`DELETE FROM sessions WHERE id IN (${idsSql})`).run().changes;
}

export interface ReclaimOptions {
  /** Least share of the file that must be free (default 0.1). */
  minFreeRatio?: number;
  /** Least free bytes (default 16 MiB): a small DB is not worth a VACUUM. */
  minFreeBytes?: number;
}

export interface ReclaimResult {
  vacuumed: boolean;
  bytesBefore: number;
  bytesAfter: number;
  freeBytesBefore: number;
}

/**
 * VACUUM the DB when enough of it is free, then truncate the WAL.
 *
 * WHY the threshold: VACUUM rewrites the whole file. Retention frees about one
 * day of data per day, and SQLite reuses those pages, so a VACUUM is only
 * worth its time after a large deletion. WHY the WAL checkpoint: in WAL mode
 * VACUUM writes the whole DB through the WAL, which stays that large until it
 * is truncated.
 *
 * Call it before the service serves requests: VACUUM blocks the DB.
 *
 * @param database - Open DB connection, with no open transaction
 */
export function reclaimFreeSpace(database: Database.Database, options: ReclaimOptions = {}): ReclaimResult {
  const minFreeRatio = options.minFreeRatio ?? 0.1;
  const minFreeBytes = options.minFreeBytes ?? 16 * 1024 * 1024;
  const fileBytes = () =>
    Number(database.pragma('page_count', { simple: true })) * Number(database.pragma('page_size', { simple: true }));

  const bytesBefore = fileBytes();
  const freeBytesBefore =
    Number(database.pragma('freelist_count', { simple: true })) * Number(database.pragma('page_size', { simple: true }));
  if (bytesBefore === 0 || freeBytesBefore < minFreeBytes || freeBytesBefore / bytesBefore < minFreeRatio) {
    return { vacuumed: false, bytesBefore, bytesAfter: bytesBefore, freeBytesBefore };
  }

  database.exec('VACUUM');
  database.pragma('wal_checkpoint(TRUNCATE)');
  return { vacuumed: true, bytesBefore, bytesAfter: fileBytes(), freeBytesBefore };
}
