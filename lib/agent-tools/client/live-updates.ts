'use client'

/**
 * Live updates: the SSE stream from ingest and the sessions-refresh event.
 *
 * WHAT: useSSE opens the BFF event stream; useIngestLiveUpdates turns its
 * events into one debounced window event that the data hooks listen to,
 * and reads the ingest indexing state for the header.
 * WHY: SSE events are invalidation signals, not data; each hook fetches
 * what it shows again.
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import type { IngestHealthResponse } from '@/types/api'
import type { AgentToolId } from '../types'
import { fetchToolApi, toolUrl } from './api'

export const SESSION_REFRESH_EVENT = 'agenthive:sessions-refresh'

/**
 * Synthetic event that useSSE sends after it reconnects. Events sent while
 * the stream was down are lost, so handlers refetch what they show.
 */
export const SSE_RECONNECTED_EVENT = 'reconnected'
const LIVE_REFRESH_DEBOUNCE_MS = 350

// panes_changed: a claude pane started or ended. A claude with no prompt writes no transcript, so no other event says so.
const LIVE_REFRESH_EVENTS = new Set([
  'session_created',
  'session_updated',
  'session_removed',
  'sync_complete',
  'panes_changed',
  SSE_RECONNECTED_EVENT,
])

const INDEXING_PHASES = new Set(['starting', 'discovering', 'warming', 'indexing'])

export interface IngestLiveUpdateStatus {
  connected: boolean
  indexing: boolean
  phase: string | null
  currentSource: string | null
}

export function notifySessionsRefresh(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(SESSION_REFRESH_EVENT))
}

function liveStatusFromHealth(health: IngestHealthResponse): Omit<IngestLiveUpdateStatus, 'connected'> {
  const phase = health.sync?.phase ?? null
  const scheduler = health.sync?.scheduler ?? null
  const currentSource = scheduler?.activeSourceType ?? health.sync?.currentSource ?? null

  return {
    indexing:
      health.ready === false ||
      (phase !== null && INDEXING_PHASES.has(phase)) ||
      scheduler?.active === true ||
      scheduler?.queued === true,
    phase,
    currentSource,
  }
}

function eventMatchesTool(toolId: AgentToolId, event: SSEEvent): boolean {
  const source = event.data.source
  return typeof source !== 'string' || source === toolId
}

// ============================================================================
// SSE Hook: useSSE
// ============================================================================

/**
 * SSE event payload received from the ingest service via BFF proxy.
 */
export interface SSEEvent {
  event: string
  data: Record<string, unknown>
}

/**
 * Window event that re-sends each event of the global SSE stream (detail: SSEEvent).
 * WHY: the replay page needs its session's events; the global stream has
 * them with a sessionId, so a page does not open a second stream.
 */
export const SESSION_EVENT = 'agenthive:session-event'

/**
 * True when a re-sent SSE event concerns one session.
 *
 * WHAT: events whose `data.sessionId` is the session, and the synthetic
 * reconnected event (events in the gap are lost, so every view refetches).
 *
 * @param event     - A re-sent SSE event
 * @param sessionId - The session a view shows
 */
export function isSessionEvent(event: SSEEvent, sessionId: string): boolean {
  return event.event === SSE_RECONNECTED_EVENT || event.data.sessionId === sessionId
}

/**
 * Hook: the live events of one session, from the shell's global SSE stream
 * (useIngestLiveUpdates re-sends each event as SESSION_EVENT).
 *
 * @param sessionId - The session the view shows
 * @param onEvent   - Called for each event of that session, and for reconnected
 */
export function useSessionEvents(sessionId: string, onEvent: (event: SSEEvent) => void): void {
  useEffect(() => {
    const listener = (e: Event) => {
      const event = (e as CustomEvent<SSEEvent>).detail
      if (isSessionEvent(event, sessionId)) onEvent(event)
    }
    window.addEventListener(SESSION_EVENT, listener)
    return () => window.removeEventListener(SESSION_EVENT, listener)
  }, [sessionId, onEvent])
}

/**
 * Hook: Subscribe to Server-Sent Events from the ingest service via BFF proxy.
 *
 * Opens an EventSource connection to `/api/agent-tools/[tool]/events` and
 * auto-reconnects with exponential backoff on disconnect. One per browser
 * tab, in the shell header (useIngestLiveUpdates).
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param onEvent - Optional callback invoked on each SSE event received
 * @returns { connected: boolean }: whether the SSE connection is currently open
 */
export function useSSE(
  toolId: AgentToolId,
  onEvent?: (event: SSEEvent) => void,
) {
  const [connected, setConnected] = useState(false)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)
  const onEventRef = useRef(onEvent)

  useEffect(() => {
    onEventRef.current = onEvent
  }, [onEvent])

  useEffect(() => {
    mountedRef.current = true
    let es: EventSource | null = null
    let retries = 0
    let wasConnected = false
    const maxRetries = 10

    function connect() {
      if (!mountedRef.current) return

      es = new EventSource(toolUrl(toolId, '/events'))

      es.onopen = () => {
        if (!mountedRef.current) return
        setConnected(true)
        retries = 0
        if (wasConnected) onEventRef.current?.({ event: SSE_RECONNECTED_EVENT, data: {} })
        wasConnected = true
      }

      es.onmessage = (msg) => {
        try {
          const event: SSEEvent = {
            event: msg.type || 'message',
            data: JSON.parse(msg.data),
          }
          onEventRef.current?.(event)
        } catch {
          // Ignore parse errors on malformed SSE data
        }
      }

      // Handle named events via addEventListener for structured event types
      const eventTypes = [
        'session_created',
        'session_updated',
        'session_removed',
        'sync_complete',
        'panes_changed',
        // Reminders: lib/reminders/client.ts loads the list again.
        'reminders_changed',
      ]
      for (const eventType of eventTypes) {
        es.addEventListener(eventType, ((msg: MessageEvent) => {
          try {
            onEventRef.current?.({ event: eventType, data: JSON.parse(msg.data) })
          } catch {
            // Ignore parse errors
          }
        }) as EventListener)
      }

      es.onerror = () => {
        if (!mountedRef.current) return
        setConnected(false)
        es?.close()
        es = null
        if (retries < maxRetries) {
          retries++
          // Exponential backoff: 3s, 6s, 9s, 12s, 15s max
          const backoff = 3000 * Math.min(retries, 5)
          reconnectTimerRef.current = setTimeout(connect, backoff)
        }
      }
    }

    connect()

    return () => {
      mountedRef.current = false
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current)
      }
      es?.close()
    }
  }, [toolId])

  return { connected }
}

export function useIngestLiveUpdates(toolId: AgentToolId): IngestLiveUpdateStatus {
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [status, setStatus] = useState<Omit<IngestLiveUpdateStatus, 'connected'>>({
    indexing: false,
    phase: null,
    currentSource: null,
  })

  const refreshStatus = useCallback(async () => {
    try {
      const health = await fetchToolApi<IngestHealthResponse>(toolId, '/health')
      setStatus(liveStatusFromHealth(health))
    } catch {
      setStatus({
        indexing: false,
        phase: null,
        currentSource: null,
      })
    }
  }, [toolId])

  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) return

    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = undefined
      notifySessionsRefresh()
      void refreshStatus()
    }, LIVE_REFRESH_DEBOUNCE_MS)
  }, [refreshStatus])

  const handleLiveEvent = useCallback((event: SSEEvent) => {
    if (eventMatchesTool(toolId, event)) {
      window.dispatchEvent(new CustomEvent<SSEEvent>(SESSION_EVENT, { detail: event }))
    }
    if (LIVE_REFRESH_EVENTS.has(event.event) && eventMatchesTool(toolId, event)) {
      scheduleRefresh()
      return
    }

    if (event.event === 'sync_complete') {
      void refreshStatus()
    }
  }, [refreshStatus, scheduleRefresh, toolId])

  const { connected } = useSSE(toolId, handleLiveEvent)

  useEffect(() => {
    let cancelled = false

    void Promise.resolve().then(() => {
      if (!cancelled) {
        void refreshStatus()
      }
    })

    return () => {
      cancelled = true
    }
  }, [refreshStatus])

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current)
      }
    }
  }, [])

  return {
    connected,
    ...status,
  }
}
