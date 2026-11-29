/**
 * Seen API.
 *
 *   POST /api/v1/sessions/:id/seen   log that you look at the session page now
 *
 * WHAT: the page sends it when you look at a session page after its agent
 * changed phase (lib/hive/seen-sessions.ts); ingest adds a row to
 * session_seen (db/metrics-log.ts) with its own time.
 * WHY: the metric "time from a finished turn to your look" needs every look,
 * and the browser keeps only the last one of each session.
 * WHY no control token: a look types nothing into an agent, and it must count
 * where terminal control is off too (`pnpm dev`). The BFF lets only the
 * dashboard's own page through (isTrustedControlRequest).
 *
 * @module ingest/api/seen
 */

import { Hono } from 'hono';
import { getDatabase } from '../db/index.js';
import { insertSeen } from '../db/metrics-log.js';
import { isValidSessionId } from './params.js';
import { findScopedSession } from './session-scope.js';

export const seenRoutes = new Hono();

seenRoutes.post('/api/v1/sessions/:id/seen', (c) => {
  const sessionId = c.req.param('id');
  if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
  const db = getDatabase();
  // Only a known session, so no row is left that no metric can place.
  if (!findScopedSession(db, sessionId, c.req.query('source'))) return c.json({ error: 'Session not found' }, 404);
  const seenAt = new Date().toISOString();
  insertSeen(db, sessionId, seenAt);
  return c.json({ seenAt });
});
