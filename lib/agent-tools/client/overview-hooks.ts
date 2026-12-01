'use client'

/**
 * Overview data hooks: profiles, header totals, token charts, rankings,
 * live agents and plan usage.
 *
 * All requests go through the BFF (client/api.ts); they never call ingest.
 */

import { useState, useEffect, useRef } from 'react'
import { useProfileStore } from '@/stores/profile-store'
import type {
  AttentionMetricsResponse,
  OverviewAggregates,
  DailyTokensResponse,
  HourlyTokensResponse,
  PlanUsageResponse,
  TopModelsResponse,
  TopProjectsResponse,
  TimeWindow,
} from '@/types/overview'
import type { LiveAgent, LiveAgentsResponse } from '@/types/hive'
import type { AgentToolId } from '../types'
import {
  buildToolApiCacheKey,
  errorMessage,
  fetchCachedToolApi,
  getCachedToolApi,
  withProfile,
} from './api'
import { SESSION_REFRESH_EVENT } from './live-updates'
import { usePolledToolApi, type PollOptions } from './polling'
import { useViewActive } from './view-active'
import { useLiveUsage } from '@/lib/settings/usage'

/**
 * Shortest time between two refetches of one overview hook on refresh events.
 * WHY: a busy session sends session_updated every few seconds, and each one
 * refetched every chart and total; their numbers can wait 10 s.
 */
export const OVERVIEW_REFRESH_THROTTLE_MS = 10_000

/**
 * How long a refresh must wait under the throttle.
 *
 * @param lastFetchAt - When the hook last fetched (ms)
 * @param now         - Current time (ms)
 * @param throttleMs  - Shortest time between two fetches
 * @returns 0 to fetch now, else the wait in ms
 */
export function throttleWait(lastFetchAt: number, now: number, throttleMs: number): number {
  return Math.max(0, lastFetchAt + throttleMs - now)
}

/**
 * Cached BFF read for the overview hooks.
 *
 * Refresh policy: fetch on mount and on a key change; on refresh events at
 * most once per OVERVIEW_REFRESH_THROTTLE_MS (a later event is fetched at the
 * end of the wait). While the browser tab is hidden it skips refresh events
 * and fetches once when the tab shows again. While its view is hidden
 * (useViewActive false) it does not fetch, and fetches once when it shows.
 */
function useCachedToolApi<T>(
  toolId: string,
  path: string,
  query: Record<string, string> | undefined,
  emptyData: T,
  fallbackError: string,
  /** false: do not fetch; return emptyData (for data only one view needs) */
  enabled = true,
) {
  const cacheKey = buildToolApiCacheKey(toolId, path, query)
  const viewActive = useViewActive()
  const active = enabled && viewActive
  const lastFetchRef = useRef(0)
  const [state, setState] = useState<{
    cacheKey: string
    data: T
    loading: boolean
    error: string | null
  }>(() => {
    const cached = getCachedToolApi<T>(cacheKey)
    return {
      cacheKey,
      data: cached ?? emptyData,
      loading: cached === undefined,
      error: null,
    }
  })

  useEffect(() => {
    if (!active) return
    let cancelled = false
    const cached = getCachedToolApi<T>(cacheKey)
    lastFetchRef.current = Date.now()

    // eslint-disable-next-line react-hooks/set-state-in-effect -- query changes need to synchronously expose cached or empty state before async revalidation completes
    setState((prev) => ({
      cacheKey,
      data: cached ?? (prev.cacheKey === cacheKey ? prev.data : emptyData),
      loading: cached === undefined,
      error: null,
    }))

    fetchCachedToolApi<T>(cacheKey, toolId, path, query)
      .then((data) => {
        if (cancelled) return
        setState({
          cacheKey,
          data,
          loading: false,
          error: null,
        })
      })
      .catch((err) => {
        if (cancelled) return
        setState((prev) => ({
          cacheKey,
          data: prev.cacheKey === cacheKey ? prev.data : emptyData,
          loading: false,
          error: cached === undefined ? errorMessage(err, fallbackError) : null,
        }))
      })

    return () => {
      cancelled = true
    }
    // cacheKey fully represents path + query; avoiding query identity prevents
    // repeated background requests when callers pass equivalent object literals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, toolId, path, emptyData, fallbackError, active])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let missedWhileHidden = false

    function refetch() {
      lastFetchRef.current = Date.now()
      fetchCachedToolApi<T>(cacheKey, toolId, path, query)
        .then((data) => {
          if (cancelled) return
          setState({
            cacheKey,
            data,
            loading: false,
            error: null,
          })
        })
        .catch((err) => {
          if (cancelled) return
          setState((prev) => ({
            cacheKey,
            data: prev.cacheKey === cacheKey ? prev.data : emptyData,
            loading: false,
            error: errorMessage(err, fallbackError),
          }))
        })
    }

    function handleRefresh() {
      if (document.hidden) {
        missedWhileHidden = true
        return
      }
      if (timer) return
      const wait = throttleWait(lastFetchRef.current, Date.now(), OVERVIEW_REFRESH_THROTTLE_MS)
      if (wait === 0) refetch()
      else timer = setTimeout(() => { timer = undefined; refetch() }, wait)
    }

    function handleVisibility() {
      if (document.hidden || !missedWhileHidden) return
      missedWhileHidden = false
      handleRefresh()
    }

    window.addEventListener(SESSION_REFRESH_EVENT, handleRefresh)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      cancelled = true
      clearTimeout(timer)
      window.removeEventListener(SESSION_REFRESH_EVENT, handleRefresh)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
    // cacheKey fully represents path + query; avoiding query identity prevents
    // repeated listener churn when callers pass equivalent object literals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, toolId, path, emptyData, fallbackError, active])

  if (!enabled) return { cacheKey, data: emptyData, loading: false, error: null }

  return state.cacheKey === cacheKey
    ? state
    : { cacheKey, data: emptyData, loading: true, error: null }
}

const EMPTY_DAILY_TOKENS: DailyTokensResponse['days'] = []
const EMPTY_MODELS: TopModelsResponse['models'] = []
const EMPTY_PROJECTS: TopProjectsResponse['projects'] = []
const EMPTY_DAILY_TOKENS_RESPONSE: DailyTokensResponse = { days: EMPTY_DAILY_TOKENS }
const EMPTY_MODELS_RESPONSE: TopModelsResponse = { models: EMPTY_MODELS }
const EMPTY_PROJECTS_RESPONSE: TopProjectsResponse = { projects: EMPTY_PROJECTS }

export interface ProfilesResponse {
  profiles: Array<{ name: string }>
}

const EMPTY_PROFILES_RESPONSE: ProfilesResponse = { profiles: [] }

/**
 * Hook: the configured profile names, for the header selector and row tags.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @returns { profiles, loading }
 */
export function useProfiles(toolId: AgentToolId) {
  const { data, loading } = useCachedToolApi<ProfilesResponse>(
    toolId,
    '/profiles',
    undefined,
    EMPTY_PROFILES_RESPONSE,
    'Failed to load profiles',
  )
  return { profiles: data.profiles, loading }
}

function dailyTokensQuery(window: TimeWindow): Record<string, string> {
  return { days: String(window === 'today' ? 1 : window === '7d' ? 7 : 30) }
}

// ============================================================================
// Overview Data Hooks
// ============================================================================

/**
 * Hook: Fetch overview aggregates for a tool via BFF proxy.
 *
 * Returns session/turn/project counts and token totals filtered by time window.
 * Re-fetches when toolId or window changes.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param window - Time window for filtering (today, 7d, 30d)
 * @returns { aggregates, loading, error }
 */
export function useOverviewAggregates(toolId: AgentToolId, window: TimeWindow) {
  const profile = useProfileStore((s) => s.profile)
  const { data, loading, error } = useCachedToolApi<OverviewAggregates | null>(
    toolId,
    '/overview/aggregates',
    withProfile({ window }, profile),
    null,
    'Failed to load aggregates',
  )

  return { aggregates: data, loading, error }
}

const EMPTY_HOURLY_TOKENS_RESPONSE: HourlyTokensResponse = { date: '', hours: [] }

/** How often the live agents list is read again without a sync event. */
export const LIVE_AGENTS_POLL_MS = 30_000

/**
 * Hook: the live sessions with what each does now (Hive page, nav dot).
 *
 * WHY a poll on top of the refresh event: a session leaves the LIVE window
 * 10 minutes after its last write, with no write and so no event. The poll
 * lets its bee go home.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @returns { agents, generatedAt, loading, error }
 */
const EMPTY_AGENTS: LiveAgent[] = []
const LIVE_AGENTS_POLL: PollOptions<LiveAgentsResponse> = {
  intervalMs: LIVE_AGENTS_POLL_MS,
  fallbackError: 'Failed to load live agents',
  refreshOnEvent: true,
}

export function useLiveAgents(toolId: AgentToolId): {
  agents: LiveAgent[]
  generatedAt: string | null
  loading: boolean
  error: string | null
} {
  const profile = useProfileStore((s) => s.profile)
  const { data, loading, error } = usePolledToolApi(toolId, '/live-agents', withProfile({}, profile), LIVE_AGENTS_POLL)
  return { agents: data?.agents ?? EMPTY_AGENTS, generatedAt: data?.generatedAt ?? null, loading, error }
}

/**
 * Hook: the live sessions of every profile, whatever the profile filter says
 * (the Missions page and the nav dot).
 *
 * WHY all profiles: an agent that waits for you is blocked in any profile.
 * WHY no extra cost with "All": polls of the same URL share one request, so
 * this is the shell's own poll until you pick one profile.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @returns { agents, generatedAt, loading, error }
 */
export function useAllLiveAgents(toolId: AgentToolId): {
  agents: LiveAgent[]
  generatedAt: string | null
  loading: boolean
  error: string | null
} {
  const { data, loading, error } = usePolledToolApi(toolId, '/live-agents', undefined, LIVE_AGENTS_POLL)
  return { agents: data?.agents ?? EMPTY_AGENTS, generatedAt: data?.generatedAt ?? null, loading, error }
}

const EMPTY_PLAN_USAGE: PlanUsageResponse = { profiles: [] }
/** How often the usage panel asks again (ingest decides saved vs live). */
export const PLAN_USAGE_POLL_MS = 60_000

/**
 * Hook: 5-hour and weekly plan usage per profile, for the usage panel.
 *
 * WHY polling: limits change while you work, and no sync event covers them.
 * Ingest serves Claude Code's saved reading or a live one at most once a
 * minute per profile, so a 60s poll is cheap.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @returns { profiles, loading, error }
 */
const PLAN_USAGE_POLL: PollOptions<PlanUsageResponse> = {
  intervalMs: PLAN_USAGE_POLL_MS,
  fallbackError: 'Failed to load plan usage',
}

export function usePlanUsage(toolId: AgentToolId) {
  const profile = useProfileStore((s) => s.profile)
  const [liveRefresh] = useLiveUsage()
  // Off by default: `live` is sent only when you turn on the Plan usage setting,
  // because a live reading makes ingest use this profile's Claude login token.
  const query = withProfile(liveRefresh ? { live: '1' } : {}, profile)
  const { data, loading, error } = usePolledToolApi(toolId, '/plan-usage', query, PLAN_USAGE_POLL)
  return { profiles: (data ?? EMPTY_PLAN_USAGE).profiles, loading, error }
}


/**
 * Hook: today's token usage per local hour, for the Today chart.
 *
 * WHY a flag: only the Today window draws hours, so the other windows skip
 * the request.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param enabled - Fetch only when true (Today is selected)
 * @returns { hourlyTokens, date, loading, error }
 */
export function useHourlyTokens(toolId: AgentToolId, enabled: boolean) {
  const profile = useProfileStore((s) => s.profile)
  const { data, loading, error } = useCachedToolApi<HourlyTokensResponse>(
    toolId,
    '/overview/hourly-tokens',
    withProfile({}, profile),
    EMPTY_HOURLY_TOKENS_RESPONSE,
    'Failed to load hourly tokens',
    enabled,
  )

  return { hourlyTokens: data.hours, date: data.date, loading, error }
}

/**
 * Hook: Fetch daily token usage for a tool via BFF proxy.
 *
 * Returns zero-filled day buckets for bounded recent windows, or all recorded
 * token days for the all-time window. Re-fetches when toolId or window changes.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param window - Time window for daily token usage
 * @returns { dailyTokens, loading, error }
 */
export function useDailyTokens(toolId: AgentToolId, window: TimeWindow = '30d') {
  const profile = useProfileStore((s) => s.profile)
  const { data, loading, error } = useCachedToolApi<DailyTokensResponse>(
    toolId,
    '/overview/daily-tokens',
    withProfile(dailyTokensQuery(window), profile),
    EMPTY_DAILY_TOKENS_RESPONSE,
    'Failed to load daily tokens',
  )

  return { dailyTokens: data.days, loading, error }
}

/**
 * Hook: the attention metrics of the Metrics tab (GET /overview/metrics),
 * for the profile and the period.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param window - Time window (today, 7d, 30d)
 * @returns { metrics, loading, error }
 */
export function useAttentionMetrics(toolId: AgentToolId, window: TimeWindow) {
  const profile = useProfileStore((s) => s.profile)
  const { data, loading, error } = useCachedToolApi<AttentionMetricsResponse | null>(
    toolId,
    '/overview/metrics',
    withProfile({ window }, profile),
    null,
    'Failed to load the metrics',
  )

  return { metrics: data, loading, error }
}

/**
 * Hook: Fetch top models ranking for a tool via BFF proxy.
 *
 * Returns models sorted by token usage with share percentages.
 * Re-fetches when toolId or window changes.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param window - Time window for filtering
 * @returns { models, loading, error }
 */
export function useTopModels(toolId: AgentToolId, window: TimeWindow, sortBy: string = 'tokens') {
  const profile = useProfileStore((s) => s.profile)
  const { data, loading, error } = useCachedToolApi<TopModelsResponse>(
    toolId,
    '/overview/top-models',
    withProfile({ window, limit: '10', sortBy }, profile),
    EMPTY_MODELS_RESPONSE,
    'Failed to load models',
  )

  return { models: data.models, loading, error }
}

/**
 * Hook: Fetch top projects ranking for a tool via BFF proxy.
 *
 * Returns projects sorted by token usage with rank weights.
 * Re-fetches when toolId or window changes.
 *
 * @param toolId - Current tool from AgentToolProvider
 * @param window - Time window for filtering
 * @returns { projects, loading, error }
 */
export function useTopProjects(toolId: AgentToolId, window: TimeWindow, sortBy: string = 'tokens') {
  const profile = useProfileStore((s) => s.profile)
  const { data, loading, error } = useCachedToolApi<TopProjectsResponse>(
    toolId,
    '/overview/top-projects',
    withProfile({ window, limit: '10', sortBy }, profile),
    EMPTY_PROJECTS_RESPONSE,
    'Failed to load projects',
  )

  return { projects: data.projects, loading, error }
}
