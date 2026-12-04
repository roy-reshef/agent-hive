/**
 * SSE Connection Manager
 *
 * Manages Server-Sent Events (SSE) connections for real-time invalidation
 * notifications. Every subscriber gets every event. SSE events notify the frontend to re-fetch data; individual turn/message
 * data is NOT pushed inline (sync writes in batches; an event only says what changed).
 *
 * @module ingest/src/sse
 */

// ============================================================================
// Types
// ============================================================================

export type SSEEventType =
  | 'session_created'
  | 'session_updated'
  | 'session_removed'
  | 'sync_complete'
  /** A claude pane in agenthive tmux started, ended or changed session (see terminal/pane-watch.ts). */
  | 'panes_changed'
  /** A reminder was added, changed, deleted or fired (see reminders/scheduler.ts). */
  | 'reminders_changed';

export interface SSEEvent {
  event: SSEEventType;
  data: Record<string, unknown>;
}

export interface SSESubscriber {
  id: string;
  controller: ReadableStreamDefaultController;
}

export interface SSEManager {
  subscribe(): {
    stream: ReadableStream<Uint8Array>;
    close: () => void;
  };
  emit(event: SSEEventType, data: Record<string, unknown>): void;
  getStats(): { subscribers: number };
  shutdown(): void;
}

// ============================================================================
// Implementation
// ============================================================================

/** Interval of the SSE keepalive comment. */
export const SSE_HEARTBEAT_MS = 15_000;

const HEARTBEAT = new TextEncoder().encode(': ping\n\n');

/**
 * Create the SSE subscriber registry.
 *
 * WHY a heartbeat: an idle stream sends nothing, so a proxy or the browser can
 * drop it without notice, and a dead subscriber stays in the map until the
 * next event. The comment line keeps the stream open and finds dead streams.
 *
 * @param heartbeatMs - Keepalive interval; tests pass a short one
 */
export function createSSEManager(heartbeatMs: number = SSE_HEARTBEAT_MS): SSEManager {
  const subscribers = new Map<string, SSESubscriber>();
  let nextId = 0;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  function sendHeartbeat(): void {
    for (const sub of subscribers.values()) {
      try {
        sub.controller.enqueue(HEARTBEAT);
      } catch {
        subscribers.delete(sub.id);
      }
    }
    if (subscribers.size === 0) stopHeartbeat();
  }

  function startHeartbeat(): void {
    if (heartbeatTimer) return;
    heartbeatTimer = setInterval(sendHeartbeat, heartbeatMs);
    heartbeatTimer.unref?.();
  }

  function stopHeartbeat(): void {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  function subscribe() {
    const id = String(nextId++);
    let controller!: ReadableStreamDefaultController;

    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
      cancel() {
        subscribers.delete(id);
      },
    });

    subscribers.set(id, { id, controller });
    startHeartbeat();

    // Send initial connection event
    const encoder = new TextEncoder();
    controller.enqueue(encoder.encode('event: connected\ndata: {}\n\n'));

    return {
      stream,
      close: () => {
        subscribers.delete(id);
        try {
          controller.close();
        } catch {
          // Already closed — no-op
        }
      },
    };
  }

  function emit(event: SSEEventType, data: Record<string, unknown>) {
    const encoder = new TextEncoder();
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const encoded = encoder.encode(payload);

    for (const sub of subscribers.values()) {
      try {
        sub.controller.enqueue(encoded);
      } catch {
        subscribers.delete(sub.id);
      }
    }
  }

  function getStats() {
    return { subscribers: subscribers.size };
  }

  function shutdown() {
    stopHeartbeat();
    for (const sub of subscribers.values()) {
      try {
        sub.controller.close();
      } catch {
        // Already closed — no-op
      }
    }
    subscribers.clear();
  }

  return { subscribe, emit, getStats, shutdown };
}

// ============================================================================
// Module-level Singleton
// ============================================================================

export const sseManager = createSSEManager();
