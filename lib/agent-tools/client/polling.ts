'use client'

/**
 * Polled BFF reads: data that changes with no sync event (live agents, plan
 * usage, terminal availability, the status of a new agent).
 *
 * WHAT: usePolledToolApi reads a BFF route on mount and again `intervalMs`
 * after each answer. All components that poll the same URL share one timer
 * and one request; the last one to unmount stops it and aborts its request.
 * WHY shared: the header and the Hive page both show plan usage, and each
 * polled on its own, so the same request ran twice a minute.
 */

import { useEffect, useState } from 'react'
import { buildToolApiCacheKey, errorMessage, fetchToolApi } from './api'
import { SESSION_REFRESH_EVENT } from './live-updates'

/** What a polled hook returns: the last answer, kept when a later read fails. */
export interface PolledState<T> {
  data: T | null
  loading: boolean
  error: string | null
}

export interface PollOptions<T> {
  /** Time from one answer to the next read */
  intervalMs: number
  /** Error text when a read fails without a message */
  fallbackError: string
  /** Also read again on the sessions-refresh event (a sync changed sessions) */
  refreshOnEvent?: boolean
  /** False ends the poll after this answer, such as a new agent that is ready */
  keepPolling?: (data: T) => boolean
}

/** One running poll: its last state and the components that show it. */
interface Poll {
  state: PolledState<unknown>
  listeners: Set<(state: PolledState<unknown>) => void>
  stop: () => void
}

const INITIAL_STATE: PolledState<never> = { data: null, loading: true, error: null }

const polls = new Map<string, Poll>()

/**
 * Start reading one BFF route on a timer.
 *
 * WHAT: reads at once, then `intervalMs` after each answer (also after a
 * failed read), until `keepPolling` says no or `stop` runs. A refresh event
 * reads at once and restarts the timer. A newer read aborts an older one, so
 * an old answer never replaces a newer one.
 *
 * @param read    - Does one request with the given abort signal
 * @param options - Poll options
 * @param publish - Gets each new state
 * @returns stop: ends the timer, the event listener and the request in flight
 */
export function startPoll<T>(
  read: (signal: AbortSignal) => Promise<T>,
  options: PollOptions<T>,
  publish: (state: PolledState<T>) => void,
): () => void {
  let state: PolledState<T> = INITIAL_STATE
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined
  let stopped = false

  const load = async () => {
    clearTimeout(timer)
    controller?.abort()
    const own = new AbortController()
    controller = own
    let next: T | null = null
    try {
      next = await read(own.signal)
      state = { data: next, loading: false, error: null }
    } catch (err) {
      if (own.signal.aborted) return
      state = { ...state, loading: false, error: errorMessage(err, options.fallbackError) }
    }
    if (stopped || own !== controller) return
    publish(state)
    if (next === null || (options.keepPolling?.(next) ?? true)) {
      timer = setTimeout(() => void load(), options.intervalMs)
    }
  }

  const onRefresh = () => void load()
  if (options.refreshOnEvent) window.addEventListener(SESSION_REFRESH_EVENT, onRefresh)
  void load()

  return () => {
    stopped = true
    clearTimeout(timer)
    controller?.abort()
    if (options.refreshOnEvent) window.removeEventListener(SESSION_REFRESH_EVENT, onRefresh)
  }
}

/**
 * Join the poll of one key, or start it.
 *
 * @param key      - Poll key (the request URL)
 * @param start    - Starts the poll when it does not run yet
 * @param listener - Gets each state; at once when the poll already has one
 * @returns leave: the last listener to leave stops the poll
 */
export function joinPoll(
  key: string,
  start: (publish: (state: PolledState<unknown>) => void) => () => void,
  listener: (state: PolledState<unknown>) => void,
): () => void {
  let poll = polls.get(key)
  if (!poll) {
    const created: Poll = { state: INITIAL_STATE, listeners: new Set(), stop: () => {} }
    polls.set(key, created)
    created.stop = start((state) => {
      created.state = state
      for (const each of created.listeners) each(state)
    })
    poll = created
  } else if (poll.state !== INITIAL_STATE) {
    listener(poll.state)
  }
  poll.listeners.add(listener)

  const joined = poll
  return () => {
    joined.listeners.delete(listener)
    if (joined.listeners.size > 0) return
    joined.stop()
    if (polls.get(key) === joined) polls.delete(key)
  }
}

/**
 * Hook: a BFF route read on mount and on a timer, shared by every component
 * that asks for the same URL.
 *
 * The state keeps the last answer when the URL changes (another profile)
 * until the new URL answers, so a list does not empty in between.
 *
 * @param toolId  - Current tool
 * @param path    - Route below the tool, such as '/live-agents'
 * @param query   - Query params
 * @param options - Poll options; read when the poll starts
 */
export function usePolledToolApi<T>(
  toolId: string,
  path: string,
  query: Record<string, string> | undefined,
  options: PollOptions<T>,
): PolledState<T> {
  const key = buildToolApiCacheKey(toolId, path, query)
  const [state, setState] = useState<PolledState<T>>(INITIAL_STATE)

  useEffect(() => {
    const read = (signal: AbortSignal) => fetchToolApi<T>(toolId, path, query, { cache: 'no-store', signal })
    return joinPoll(
      key,
      (publish) => startPoll<T>(read, options, publish),
      (next) => setState(next as PolledState<T>),
    )
    // key fully represents toolId + path + query; options are read once per poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return state
}

/** Stop every poll; for tests. */
export function clearPollsForTests(): void {
  for (const poll of polls.values()) poll.stop()
  polls.clear()
}
