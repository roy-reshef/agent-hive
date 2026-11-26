/**
 * Mission pins API.
 *
 *   PUT    /api/v1/sessions/:id/pin   pin the mission of the session (PinState)
 *   DELETE /api/v1/sessions/:id/pin   unpin it (PinState)
 *
 * WHAT: the pin button of a Missions card. A pin keeps the sessions of the
 * mission from retention, lists the mission on the Missions page however old
 * it is, and keeps a copy of its newest transcript (sync/pin-copies.ts).
 * Accepts ?source=, as the other session routes.
 * WHY no control token: a pin types into no agent, and it must work where
 * terminal control is off. The BFF lets only the dashboard's own page through.
 *
 * @module ingest/api/pins
 */

import { Hono } from 'hono';
import { getDatabase } from '../db/index.js';
import { pinSession, unpinSession, type ProfileOf } from '../db/pins.js';
import { keepPinCopy, pinCopiesDir, removePinCopy } from '../sync/pin-copies.js';
import { getConfig } from '../config/index.js';
import { logger } from '../logger.js';
import { isValidSessionId } from './params.js';
import { profileOfPath } from './profiles.js';
import { findScopedSession } from './session-scope.js';
import type { PinState } from '../../types/missions.js';

/** What the pin routes need. Tests pass a temp folder. */
export interface PinsDeps {
  /** The folder of the transcript copies */
  copiesDir: () => string;
  profileOf: ProfileOf;
}

/** The deps of the running service. */
export function defaultPinsDeps(): PinsDeps {
  return {
    copiesDir: () => pinCopiesDir(getConfig().dbPath),
    profileOf: (filePath) => profileOfPath(filePath) ?? '',
  };
}

/**
 * The pin routes.
 *
 * @param deps - Copies folder and profile lookup
 */
export function createPinsRoutes(deps: PinsDeps): Hono {
  const routes = new Hono();

  routes.put('/api/v1/sessions/:id/pin', (c) => {
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const db = getDatabase();
    if (!findScopedSession(db, sessionId, c.req.query('source'))) return c.json({ error: 'Session not found' }, 404);
    const pin = pinSession(db, sessionId, deps.profileOf);
    if (!pin) return c.json({ error: 'Session not found' }, 404);
    // The copy at once: the transcript may be close to Claude Code's cleanup age.
    try {
      keepPinCopy(deps.copiesDir(), pin.sessionId, pin.filePath);
    } catch (err) {
      logger.error(`[pins] Could not copy the transcript of session ${pin.sessionId}:`, err);
    }
    return c.json({ pinned: true } satisfies PinState);
  });

  routes.delete('/api/v1/sessions/:id/pin', (c) => {
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const db = getDatabase();
    const source = c.req.query('source');
    // A pinned session can be gone from the index; then only the pin names it.
    if (source && db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sessionId) && !findScopedSession(db, sessionId, source)) {
      return c.json({ error: 'Session not found' }, 404);
    }
    for (const pin of unpinSession(db, sessionId, deps.profileOf)) removePinCopy(deps.copiesDir(), pin.sessionId);
    return c.json({ pinned: false } satisfies PinState);
  });

  return routes;
}
