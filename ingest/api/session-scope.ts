/**
 * Session Scope
 *
 * WHAT: finds a session for a child route (turns, notes), scoped to the
 * provider the request names with `?source=`.
 *
 * WHY: the BFF scopes every route by its [tool] segment. One primary-key
 * lookup here, in the query the route runs anyway, checks the owner, so the
 * BFF needs no extra call for the full session.
 *
 * @module ingest/api/session-scope
 */

import type Database from 'better-sqlite3';
import type { TraceSource } from '@/types/trace';

/** The session row a child route needs. */
export interface ScopedSession {
  id: string;
  source: TraceSource;
}

/**
 * The session, when it exists and belongs to `source` (any source when none
 * is given).
 *
 * @param db        - Open DB
 * @param sessionId - The session id from the URL (validated)
 * @param source    - The `?source=` value, if any
 * @returns The row, or undefined: the route answers 404 Session not found
 */
export function findScopedSession(
  db: Database.Database,
  sessionId: string,
  source: string | undefined
): ScopedSession | undefined {
  const session = db.prepare('SELECT id, source FROM sessions WHERE id = ?').get(sessionId) as ScopedSession | undefined;
  if (!session || (source && session.source !== source)) return undefined;
  return session;
}
