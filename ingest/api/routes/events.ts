/**
 * SSE Event Routes
 *
 * Server-Sent Events (SSE) endpoint for real-time invalidation notifications:
 * the one event stream /api/v1/events.
 *
 * Events notify the frontend to re-fetch data; individual turn/message data
 * is NOT pushed inline (sync writes in batches; an event only says what changed).
 *
 * @module ingest/api/routes/events
 */
import { Hono } from 'hono';
import { sseManager } from '../../src/sse.js';

export const eventsRoutes = new Hono();

/**
 * GET /api/v1/events — Global event stream
 *
 * Subscribes clients to all global SSE events: session_created,
 * session_updated, session_removed, sync_complete, panes_changed.
 */
eventsRoutes.get('/api/v1/events', (c) => {
  const { stream, close } = sseManager.subscribe();

  // Clean up subscriber when the client disconnects
  c.req.raw.signal?.addEventListener('abort', close);

  return c.newResponse(stream, 200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no', // Disable nginx buffering if behind proxy
  });
});
