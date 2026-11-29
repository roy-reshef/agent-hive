/**
 * Seen sessions: when you last looked at each session page.
 *
 * WHAT: a small session id -> time map in localStorage, read by the sidebar
 * agent icons and the Hive nav dot (see agentAttention).
 * WHY localStorage: "seen" is about this browser's user; it needs no server
 * state. When storage is blocked, every finished turn shows as not seen.
 */

import { useCallback, useState, useSyncExternalStore } from 'react'
import { toolUrl } from '@/lib/agent-tools/client/api'
import type { LiveAgent } from '@/types/hive'
import type { SeenSessions } from './attention'

export const SEEN_STORAGE_KEY = 'agenthive:seen-sessions'
/** Most sessions kept; the ones seen longest ago go first. */
export const SEEN_LIMIT = 200

/**
 * Read the stored map, keeping only number values.
 *
 * @param raw - The stored JSON, null when there is none
 */
export function parseSeen(raw: string | null): SeenSessions {
  try {
    const value: unknown = raw ? JSON.parse(raw) : {}
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter(([, at]) => typeof at === 'number'))
  } catch {
    return {}
  }
}

/**
 * The map with one session marked as seen at a time.
 *
 * @param seen      - The current map
 * @param sessionId - The session you look at
 * @param nowMs     - The time
 * @param limit     - Most sessions kept
 * @returns A new map
 */
export function withSeen(seen: SeenSessions, sessionId: string, nowMs: number, limit = SEEN_LIMIT): SeenSessions {
  const entries = Object.entries({ ...seen, [sessionId]: nowMs })
  if (entries.length <= limit) return Object.fromEntries(entries)
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, limit))
}

/** The stored map, read now; {} when storage is blocked. The notifier reads it at each check. */
export function readStored(): SeenSessions {
  try {
    return parseSeen(window.localStorage.getItem(SEEN_STORAGE_KEY))
  } catch {
    return {}
  }
}

function writeStored(seen: SeenSessions): void {
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(seen))
  } catch {
    // Blocked storage: the map lives until the page reloads.
  }
}

/**
 * Hook: the seen map, and a function that marks a session as seen now.
 */
export function useSeenSessions(): { seen: SeenSessions; markSeen: (sessionId: string) => void } {
  const [seen, setSeen] = useState(readStored)
  const markSeen = useCallback((sessionId: string) => {
    setSeen((prev) => {
      const next = withSeen(prev, sessionId, Date.now())
      writeStored(next)
      return next
    })
  }, [])
  return { seen, markSeen }
}

/**
 * The key of one look at a session page, for the metrics log: the session
 * and the phase of its agent.
 *
 * WHAT: a wait (a finished turn, a question, a permission prompt) is its
 * reason and its start; all work is one phase; a session with no live agent
 * is one more.
 * WHY: the metric "time from a finished turn to your look" needs the first
 * look after each wait starts, not a look at each refresh of the page. A
 * working agent changes its state many times a turn.
 *
 * @param sessionId - The session page you look at
 * @param agent     - Its live agent, if it is live
 */
export function seenReportKey(sessionId: string, agent?: Pick<LiveAgent, 'state' | 'waitingReason' | 'stateSince'>): string {
  if (!agent) return `${sessionId}\nnot live`
  if (agent.state !== 'waiting') return `${sessionId}\nworking`
  return `${sessionId}\n${agent.waitingReason ?? ''}\n${agent.stateSince ?? ''}`
}

/**
 * Tell ingest that you look at a session page now (the metrics log).
 *
 * WHY no error on failure: a lost look makes one metric a little less exact;
 * the page must not show an error for it.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session page you look at
 */
export function reportSeen(toolId: string, sessionId: string): void {
  void fetch(toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/seen`), { method: 'POST' }).catch(() => {})
}

/**
 * True when you can see the page: its tab shows and its window has the focus.
 *
 * WHY focus too: a tab stays "visible" while its window sits behind other
 * windows or on another screen. A turn that ends there is not seen.
 *
 * @param doc - The page document
 */
export function pageAttended(doc: Pick<Document, 'visibilityState' | 'hasFocus'>): boolean {
  return doc.visibilityState === 'visible' && doc.hasFocus()
}

/** Calls onChange when the tab shows or hides, or the window gets or loses the focus. */
function subscribeAttended(onChange: () => void): () => void {
  window.addEventListener('focus', onChange)
  window.addEventListener('blur', onChange)
  document.addEventListener('visibilitychange', onChange)
  return () => {
    window.removeEventListener('focus', onChange)
    window.removeEventListener('blur', onChange)
    document.removeEventListener('visibilitychange', onChange)
  }
}

/**
 * Hook: whether you can see the page now (see pageAttended). False on the server.
 */
export function usePageAttended(): boolean {
  return useSyncExternalStore(subscribeAttended, () => pageAttended(document), () => false)
}

