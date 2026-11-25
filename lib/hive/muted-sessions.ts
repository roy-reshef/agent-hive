/**
 * Muted sessions: the sessions whose notifications you turned off.
 *
 * WHAT: a session id -> time map in localStorage, set by the Notify switch of
 * the session page (components/terminal/notify-switch.tsx). Every signal reads
 * it through agentAttention: a muted agent never needs you, so it gets no red
 * ring, no "?", no nav dot, no tab count, no Missions or Hive "need you" and
 * no desktop notification.
 * WHY a time per session: the map keeps the newest MUTED_LIMIT entries, as
 * the seen sessions do, so it does not grow without end.
 * WHY one store for the tab (useSyncExternalStore): the switch, the sidebar,
 * the notifier and the Missions page must change at the same moment.
 * WHY the storage event: a second dashboard tab must stop its notifications
 * for a session you muted in the first one.
 */

import { useSyncExternalStore } from 'react'
import { parseSeen, withSeen } from './seen-sessions'

export const MUTED_STORAGE_KEY = 'agenthive:muted-sessions'
/** Most sessions kept; the ones muted longest ago go first. */
export const MUTED_LIMIT = 200

/** Session id -> when you muted it (epoch ms). */
export type MutedSessions = Readonly<Record<string, number>>

const EMPTY: MutedSessions = {}
const listeners = new Set<() => void>()
/** The map while the browser blocks storage; it lives until the page reloads. */
let memory: MutedSessions = EMPTY
/** The last stored text and its map: a read with no change gives the same object, as useSyncExternalStore needs. */
let cache: { raw: string | null; value: MutedSessions } = { raw: null, value: EMPTY }

/**
 * True when the notifications of a session are off.
 *
 * @param muted     - The muted map
 * @param sessionId - The session
 */
export function isMuted(muted: MutedSessions, sessionId: string): boolean {
  return typeof muted[sessionId] === 'number'
}

/**
 * The map with one session muted, or with its notifications on again.
 *
 * @param muted     - The current map
 * @param sessionId - The session
 * @param on        - True mutes it; false turns its notifications on again
 * @param nowMs     - The time
 * @param limit     - Most sessions kept
 * @returns A new map, or the same map when nothing changes
 */
export function withMuted(muted: MutedSessions, sessionId: string, on: boolean, nowMs: number, limit = MUTED_LIMIT): MutedSessions {
  if (on) return withSeen(muted, sessionId, nowMs, limit)
  if (!isMuted(muted, sessionId)) return muted
  return Object.fromEntries(Object.entries(muted).filter(([id]) => id !== sessionId))
}

/** The stored map, read now; the in-memory map when storage is blocked. */
export function readMuted(): MutedSessions {
  try {
    const raw = window.localStorage.getItem(MUTED_STORAGE_KEY)
    if (raw !== cache.raw) cache = { raw, value: parseSeen(raw) }
    return cache.value
  } catch {
    return memory
  }
}

/**
 * Mute a session, or turn its notifications on again, and update every reader in this tab.
 *
 * @param sessionId - The session
 * @param on        - True mutes it; false turns its notifications on again
 */
export function setSessionMuted(sessionId: string, on: boolean): void {
  const next = withMuted(readMuted(), sessionId, on, Date.now())
  memory = next
  try {
    window.localStorage.setItem(MUTED_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Blocked storage: the map lives in memory until the page reloads.
  }
  listeners.forEach((listener) => listener())
}

/** Calls onChange when this tab or another tab changes the map. */
function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === MUTED_STORAGE_KEY || e.key === null) onChange()
  }
  listeners.add(onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

/**
 * Hook: the muted map; {} on the server.
 */
export function useMutedSessions(): MutedSessions {
  return useSyncExternalStore(subscribe, readMuted, () => EMPTY)
}
