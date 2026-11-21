/**
 * Turns API Route
 *
 * WHAT: the turns of one session, a page at a time, grouped by the assembler.
 *
 * @module ingest/api/turns
 */

import { Hono } from 'hono';
import { getDatabase } from '../db';
import { assembleTurns, getTurnCount } from '../turns/assembler';
import { isValidSessionId, parsePagination } from './params';
import { findScopedSession } from './session-scope';
import type { TurnsListResult } from '@/types/api';

export const turnsRoutes = new Hono();

// ============================================================================
// GET /api/v1/sessions/:id/turns - Get turns for a session
// ============================================================================

turnsRoutes.get('/api/v1/sessions/:id/turns', async (c) => {
  const db = getDatabase();
  const sessionId = c.req.param('id');

  // Validate session ID format to prevent path traversal
  if (!isValidSessionId(sessionId)) {
    return c.json({ error: 'Invalid session ID format', sessionId }, 400);
  }

  // Verify session exists
  const session = findScopedSession(db, sessionId, c.req.query('source'));
  if (!session) {
    return c.json({
      error: 'Session not found',
      sessionId
    }, 404);
  }

  // Parse and validate limit/offset (reject negative values, cap the limit)
  const page = parsePagination(c.req.query('limit'), c.req.query('offset'), 50);
  if ('error' in page) return c.json({ error: page.error }, 400);
  const { offset, limit: cappedLimit } = page;

  // order=desc counts offset from the newest turn, so the first page of a
  // long session holds its latest turns (the replay shows newest first).
  const order = c.req.query('order') || 'asc';
  if (order !== 'asc' && order !== 'desc') {
    return c.json({ error: 'Invalid order parameter, must be "asc" or "desc"' }, 400);
  }

  // Get turn count
  const totalTurns = getTurnCount(sessionId, db);

  // Assemble turns
  const allTurns = await assembleTurns(sessionId, db);

  // Apply order, then pagination
  const orderedTurns = order === 'desc' ? [...allTurns].reverse() : allTurns;
  const paginatedTurns = orderedTurns.slice(offset, offset + cappedLimit);

  return c.json({
    sessionId,
    turns: paginatedTurns,
    pagination: {
      total: totalTurns,
      limit: cappedLimit,
      offset,
      hasMore: offset + cappedLimit < totalTurns
    }
  } satisfies TurnsListResult);
});
