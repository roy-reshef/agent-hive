'use client'

/**
 * Session data hooks: the session list, one session, and its turns.
 *
 * All requests go through the BFF (client/api.ts); they never call ingest.
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { useProfileStore } from '@/stores/profile-store'
import type { TraceSession, TraceTurn } from '@/types/trace'
import type { ApiPagination, SessionListResult, TurnsListResult } from '@/types/api'
import type { AgentToolId } from '../types'
import {
  IngestIndexingError,
  buildToolApiCacheKey,
  fetchCachedToolApi,
  fetchToolApi,
  getCachedToolApi,
  withProfile,
} from './api'
import { SESSION_REFRESH_EVENT } from './live-updates'

/**
 * Bounded backoff schedule (ms) for retrying session fetches while ingest is
 * indexing. ~60s total budget covers a cold-start full sync of a large corpus
 * (claude-code measured at ~69s). After the budget is exhausted the caller
 * surfaces a real error; a later sync_complete SSE / refresh still recovers.
 */
const INDEXING_RETRY_DELAYS_MS = [2000, 3000, 5000, 5000, 5000, 5000, 8000, 8000, 8000, 8000]
const MAX_INDEXING_RETRIES = INDEXING_RETRY_DELAYS_MS.length

function indexingRetryDelay(attempt: number): number {
  return INDEXING_RETRY_DELAYS_MS[Math.min(attempt, INDEXING_RETRY_DELAYS_MS.length - 1)]
}

type FetchMode = 'cache-first' | 'network'

function buildSessionsQuery(query?: Record<string, string>): Record<string, string> {
  return { limit: '100', ...query }
}

function getCachedSessionsResponse(
  toolId: string,
  query?: Record<string, string>,
): SessionListResult | undefined {
  return getCachedToolApi<SessionListResult>(
    buildToolApiCacheKey(toolId, '/sessions', buildSessionsQuery(query)),
  )
}

function fetchSessionsResponse(
  toolId: string,
  query?: Record<string, string>,
): Promise<SessionListResult> {
  const requestQuery = buildSessionsQuery(query)
  return fetchCachedToolApi<SessionListResult>(
    buildToolApiCacheKey(toolId, '/sessions', requestQuery),
    toolId,
    '/sessions',
    requestQuery,
  )
}

/**
 * Shared "ingest is indexing" retry controller for session hooks.
 *
 * `run` is the fetch to re-attempt; it is kept in a ref so scheduling never
 * captures a stale closure. `schedule()` enters the indexing state and arms the
 * next backoff retry, returning false once the budget is exhausted (caller then
 * surfaces a real error). `resolve()` clears the indexing state on success or a
 * non-indexing error. Timers are cleared on unmount.
 */
function useIndexingRetry(run: () => void) {
  const [indexing, setIndexing] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const attemptRef = useRef(0)
  const runRef = useRef(run)

  useEffect(() => {
    runRef.current = run
  }, [run])

  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
  }, [])

  const resolve = useCallback(() => {
    attemptRef.current = 0
    clear()
    setIndexing(false)
  }, [clear])

  const schedule = useCallback((): boolean => {
    if (attemptRef.current >= MAX_INDEXING_RETRIES) {
      clear()
      setIndexing(false)
      return false
    }
    setIndexing(true)
    const delay = indexingRetryDelay(attemptRef.current)
    attemptRef.current += 1
    clear()
    timerRef.current = setTimeout(() => runRef.current(), delay)
    return true
  }, [clear])

  useEffect(() => () => clear(), [clear])

  return { indexing, schedule, resolve }
}

/**
 * Hook: Fetch sessions for a tool from ingest via BFF proxy.
 *
 * Returns live sessions, pagination metadata, loading state, and a refetch
 * function for retry. All query params are forwarded to the ingest API via
 * the BFF proxy: frontend never calls ingest directly.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param rawQuery - Optional filter/sort/pagination params forwarded to ingest; the selected profile is added
 * @returns { sessions, pagination, loading, error, indexing, refetch }
 */
export function useToolSessions(
  toolId: AgentToolId,
  rawQuery?: Record<string, string>,
  options?: { enabled?: boolean },
) {
  const profile = useProfileStore((s) => s.profile)
  const query = withProfile(rawQuery, profile)
  const queryKey = JSON.stringify(query ?? {})
  const enabled = options?.enabled ?? true
  const initialCached = enabled ? getCachedSessionsResponse(toolId, query) : undefined
  const [sessions, setSessions] = useState<TraceSession[]>(() => initialCached?.sessions ?? [])
  const [pagination, setPagination] = useState<ApiPagination | null>(() => initialCached?.pagination ?? null)
  const [loading, setLoading] = useState(() => enabled && initialCached === undefined)
  const [error, setError] = useState<string | null>(null)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [currentOffset, setCurrentOffset] = useState(() =>
    initialCached ? initialCached.pagination.offset + initialCached.pagination.limit : 0,
  )

  const fetchRef = useRef<(mode?: FetchMode) => void>(() => {})
  const { indexing, schedule, resolve } = useIndexingRetry(() => fetchRef.current('network'))
  // The query on screen. WHY: a response for an older query (fast typing,
  // a filter click) must not replace the list of the current one.
  const currentQueryRef = useRef(queryKey)
  useEffect(() => {
    currentQueryRef.current = queryKey
  }, [queryKey])

  const applySessionsResponse = useCallback((data: SessionListResult) => {
    setSessions(data.sessions)
    setPagination(data.pagination)
    setCurrentOffset(data.pagination.offset + data.pagination.limit)
    setError(null)
  }, [])

  const fetchSessions = useCallback(async (mode: FetchMode = 'network') => {
    const parsedQuery = JSON.parse(queryKey) as Record<string, string>

    if (!enabled) {
      setSessions([])
      setPagination(null)
      setLoading(false)
      setError(null)
      setCurrentOffset(0)
      resolve()
      return
    }

    if (mode === 'cache-first') {
      const cached = getCachedSessionsResponse(toolId, parsedQuery)
      if (cached) {
        applySessionsResponse(cached)
        resolve()
        setLoading(false)
        setIsLoadingMore(false)
        return
      }
    }

    setLoading(true)
    setIsLoadingMore(false)
    const isCurrent = () => currentQueryRef.current === queryKey
    try {
      const data = await fetchSessionsResponse(toolId, parsedQuery)
      if (!isCurrent()) return
      applySessionsResponse(data)
      resolve()
    } catch (err) {
      if (!isCurrent()) return
      if (err instanceof IngestIndexingError) {
        // Ingest is reachable but still indexing: keep retrying with backoff
        // instead of surfacing a hard error. Only fall back to error once the
        // retry budget is exhausted.
        if (!schedule()) {
          setError('Ingest service is still indexing. Retry shortly.')
        }
      } else {
        resolve()
        setError(err instanceof Error ? err.message : 'Failed to load sessions')
      }
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [toolId, queryKey, enabled, applySessionsResponse, schedule, resolve])

  useEffect(() => {
    fetchRef.current = fetchSessions
  }, [fetchSessions])

  const loadMore = useCallback(async () => {
    if (!enabled || isLoadingMore) return
    const parsedQuery = JSON.parse(queryKey) as Record<string, string>
    const nextOffset = currentOffset
    setIsLoadingMore(true)
    try {
      const data = await fetchSessionsResponse(toolId, {
        ...parsedQuery,
        offset: String(nextOffset),
        limit: String(pagination?.limit ?? 100),
      })
      if (currentQueryRef.current !== queryKey) return
      setSessions(prev => [...prev, ...data.sessions])
      setPagination(data.pagination)
      setCurrentOffset(nextOffset + data.pagination.limit)
    } catch (err) {
      if (currentQueryRef.current !== queryKey) return
      setError(err instanceof Error ? err.message : 'Failed to load more sessions')
    } finally {
      setIsLoadingMore(false)
    }
  }, [toolId, queryKey, currentOffset, isLoadingMore, pagination, enabled])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- effect intentionally starts an async BFF fetch
    fetchSessions('cache-first')
  }, [fetchSessions])

  // Refresh policy: live, on each refresh event, except while the browser tab
  // is hidden; then it fetches once when the tab shows again.
  useEffect(() => {
    let missedWhileHidden = false

    function handleRefresh() {
      if (document.hidden) {
        missedWhileHidden = true
        return
      }
      setLoading(true)
      setError(null)
      void fetchSessions('network')
    }

    function handleVisibility() {
      if (document.hidden || !missedWhileHidden) return
      missedWhileHidden = false
      handleRefresh()
    }

    window.addEventListener(SESSION_REFRESH_EVENT, handleRefresh)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.removeEventListener(SESSION_REFRESH_EVENT, handleRefresh)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [fetchSessions])

  const refetch = useCallback(() => {
    setLoading(true)
    setError(null)
    void fetchSessions('network')
  }, [fetchSessions])

  return { sessions, pagination, loading, error, indexing, isLoadingMore, loadMore, refetch }
}

/**
 * Hook: Fetch single session detail from ingest via BFF proxy.
 *
 * Returns null when sessionId is null/undefined (no-op). Fetches fresh
 * detail data on every sessionId change.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param sessionId - Session ID to fetch, or null for no-op
 * @returns { session, loading, error }
 */
export function useSessionDetail(
  toolId: AgentToolId,
  sessionId: string | null,
) {
  const [session, setSession] = useState<TraceSession | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!sessionId) {
      return
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- selection change should show detail loading immediately
    setLoading(true)
    setError(null)
    fetchToolApi<TraceSession>(toolId, `/sessions/${sessionId}`)
      .then(setSession)
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load session'),
      )
      .finally(() => setLoading(false))
  }, [toolId, sessionId])

  /**
   * Refetch the session without a loading state, for live updates.
   * On failure it keeps the shown session; the next update retries.
   */
  const refresh = useCallback(() => {
    if (!sessionId) return
    fetchToolApi<TraceSession>(toolId, `/sessions/${sessionId}`)
      .then(setSession)
      .catch(() => {})
  }, [toolId, sessionId])

  return { session: sessionId ? session : null, loading, error, refresh }
}

/**
 * Merge freshly fetched turns into the shown list.
 *
 * WHAT: a turn with a known id replaces the shown one (the last turn of a live
 * session grows); new ids are appended in fetch order.
 * WHY: a live refresh fetches only the tail, so turns loaded earlier (and the
 * scroll position) must stay.
 *
 * @param shown   - Turns on screen
 * @param fetched - Turns from the tail fetch
 */
export function mergeTurns(shown: TraceTurn[], fetched: TraceTurn[]): TraceTurn[] {
  const fetchedById = new Map(fetched.map((turn) => [turn.id, turn]))
  const shownIds = new Set(shown.map((turn) => turn.id))
  return [
    ...shown.map((turn) => fetchedById.get(turn.id) ?? turn),
    ...fetched.filter((turn) => !shownIds.has(turn.id)),
  ]
}

/**
 * Hook: Fetch paginated turns for a session from ingest via BFF proxy.
 *
 * Returns turns array, pagination metadata, loading state, error state,
 * and a refetch function for retry. Pagination params (offset, limit)
 * are forwarded to the ingest API via the BFF proxy.
 *
 * No-op when sessionId is null/undefined (returns empty state).
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param sessionId - Session ID to fetch turns for, or null for no-op
 * @param query - Optional pagination params ({ offset, limit }), and order:
 *   'desc' loads the newest turns first and older ones on loadMore
 * @returns { turns, pagination, loading, error, refetch }
 */
export function useSessionTurns(
  toolId: AgentToolId,
  sessionId: string | null,
  query?: { offset?: number; limit?: number; order?: 'asc' | 'desc' },
) {
  const [turns, setTurns] = useState<TraceTurn[]>([])
  const [pagination, setPagination] = useState<ApiPagination | null>(null)
  const [loading, setLoading] = useState(false)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const turnsRef = useRef<TraceTurn[]>([])

  useEffect(() => {
    turnsRef.current = turns
  }, [turns])

  const queryKey = JSON.stringify({ sessionId, ...query })
  const buildParams = useCallback(() => {
    const parsedQuery = JSON.parse(queryKey) as { offset?: number; limit?: number; order?: 'asc' | 'desc' }
    const params: Record<string, string> = {}
    if (parsedQuery.offset !== undefined) params.offset = String(parsedQuery.offset)
    if (parsedQuery.limit !== undefined) params.limit = String(parsedQuery.limit)
    if (parsedQuery.order === 'desc') params.order = 'desc'
    return params
  }, [queryKey])

  /**
   * Load the first page with a loading state, replacing the shown turns.
   * WHY one function: the first load and refetch (the Retry button) are the
   * same request.
   */
  const refetch = useCallback(() => {
    if (!sessionId) return
    setLoading(true)
    setIsLoadingMore(false)
    setError(null)

    fetchToolApi<TurnsListResult>(toolId, `/sessions/${sessionId}/turns`, buildParams())
      .then((data) => {
        setTurns(data.turns)
        setPagination(data.pagination)
      })
      .catch((err) =>
        setError(
          err instanceof Error ? err.message : 'Failed to load turns',
        ),
      )
      .finally(() => setLoading(false))
  }, [toolId, sessionId, buildParams])

  /* eslint-disable react-hooks/set-state-in-effect -- session/query changes should synchronously reset async hook state */
  useEffect(() => {
    if (!sessionId) {
      setTurns([])
      setPagination(null)
      setLoading(false)
      return
    }
    refetch()
  }, [sessionId, refetch])
  /* eslint-enable react-hooks/set-state-in-effect */

  const loadMore = useCallback(async () => {
    if (!sessionId || isLoadingMore || !pagination?.hasMore) return

    // The shown turns are always the first N in the requested order, so the
    // next page starts at N. WHY not offset + limit: in desc order a live
    // refresh adds turns at the front and resets the page offset.
    const nextOffset = turnsRef.current.length
    const parsedQuery = JSON.parse(queryKey) as { limit?: number; order?: 'asc' | 'desc' }
    const nextLimit = pagination.limit || parsedQuery.limit || 100
    setIsLoadingMore(true)
    setError(null)

    try {
      const data = await fetchToolApi<TurnsListResult>(toolId, `/sessions/${sessionId}/turns`, {
        offset: String(nextOffset),
        limit: String(nextLimit),
        ...(parsedQuery.order === 'desc' && { order: 'desc' }),
      })

      setTurns((prev) => {
        const seen = new Set(prev.map((turn) => turn.id))
        const appended = data.turns.filter((turn) => !seen.has(turn.id))
        return [...prev, ...appended]
      })
      setPagination(data.pagination)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more turns')
    } finally {
      setIsLoadingMore(false)
    }
  }, [toolId, sessionId, isLoadingMore, pagination, queryKey])

  /**
   * Refetch the newest turns, without a loading state, and merge the result.
   * For live sessions: the last turn may have grown and new turns may follow
   * it. In asc order that is from the last shown turn onward; in desc order it
   * is the first page. On failure it keeps what is shown.
   */
  const refreshTail = useCallback(async () => {
    if (!sessionId) return
    const desc = (JSON.parse(queryKey) as { order?: 'asc' | 'desc' }).order === 'desc'
    const offset = desc ? 0 : Math.max(0, turnsRef.current.length - 1)
    try {
      const data = await fetchToolApi<TurnsListResult>(
        toolId,
        `/sessions/${sessionId}/turns`,
        { offset: String(offset), limit: '100', ...(desc && { order: 'desc' }) },
      )
      if (desc) {
        // New turns are appended here; the replay sorts by turn number.
        // loadMore starts at the shown count, so the page offset is not used.
        const merged = mergeTurns(turnsRef.current, data.turns)
        setTurns(merged)
        setPagination({ ...data.pagination, hasMore: merged.length < data.pagination.total })
        return
      }
      setTurns((prev) => mergeTurns(prev, data.turns))
      setPagination(data.pagination)
    } catch {
      // Keep the shown turns; the next session update retries.
    }
  }, [toolId, sessionId, queryKey])

  return { turns, pagination, loading, error, isLoadingMore, loadMore, refetch, refreshTail }
}
