'use client'

/**
 * BFF fetch layer for the client hooks.
 *
 * WHAT: the one fetch helper for /api/agent-tools/<tool>/..., the response
 * cache with in-flight request sharing, and query helpers.
 * WHY one module: every data hook goes through the BFF, never ingest, and
 * shares one cache, so equal requests from two components run once.
 */

// ============================================================================
// BFF Proxy Data Hooks
// ============================================================================
// These hooks only call the BFF proxy at /api/agent-tools/[tool]/...
// They NEVER call ingest directly. They do NOT read Gateway store.

/**
 * Thrown by the BFF fetch layer when ingest replies 504.
 *
 * The BFF maps an ingest-fetch timeout to 504 with the message
 * "Ingest service is still indexing. Retry shortly." (see sanitizeError in
 * server-adapter.ts). That happens when a heavy background sync starves the
 * single-threaded ingest event loop on startup: the service IS reachable, just
 * busy. Distinct from a genuine 502 "unreachable" so callers can show an
 * "indexing" state with auto-retry instead of a hard error.
 */
export class IngestIndexingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IngestIndexingError'
  }
}

/**
 * The BFF URL of one tool route.
 *
 * WHAT: `/api/agent-tools/<tool><path>`, plus `?<query>` when a query is given.
 * WHY one builder: every BFF call (data hooks, terminal, notes, agents) names
 * the same route prefix; the tool id is encoded in one place.
 *
 * @param toolId - Provider id from the URL
 * @param path   - Route below the tool, with its own segments already encoded (such as '/sessions')
 * @param query  - Query params; an empty object still adds '?'
 */
export function toolUrl(toolId: string, path: string, query?: Record<string, string>): string {
  const params = query ? '?' + new URLSearchParams(query).toString() : ''
  return `/api/agent-tools/${encodeURIComponent(toolId)}${path}${params}`
}

/**
 * Shared fetch utility for BFF proxy calls.
 * All data hooks route through this function: never call ingest directly.
 *
 * @param init - Optional fetch options, such as an AbortSignal or cache: 'no-store'
 */
export async function fetchToolApi<T>(
  toolId: string,
  path: string,
  query?: Record<string, string>,
  init?: RequestInit,
): Promise<T> {
  const url = toolUrl(toolId, path, query)
  const res = await (init ? fetch(url, init) : fetch(url))
  let body: unknown = {}
  let parsedFromJson = false

  if (typeof res.text === 'function') {
    const text = await res.text()
    if (text.trim() !== '') {
      try {
        body = JSON.parse(text)
      } catch {
        throw new Error(`Invalid JSON from ${path}`)
      }
    } else if (res.ok) {
      throw new Error(`Empty response from ${path}`)
    }
  } else {
    try {
      body = await res.json()
      parsedFromJson = true
    } catch {
      throw new Error(`Invalid JSON from ${path}`)
    }
  }

  if (!parsedFromJson && typeof res.text !== 'function' && res.ok) {
    throw new Error(`Empty response from ${path}`)
  }

  if (!res.ok) {
    const error =
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : `Request failed: ${res.status}`
    // 504 is only produced by the BFF's ingest-timeout/indexing branch: surface
    // it as a distinct error so session hooks can show an "indexing" state with
    // auto-retry rather than the "unreachable" error used for 502.
    throw res.status === 504 ? new IngestIndexingError(error) : new Error(error)
  }
  return body as T
}

/**
 * Most responses the cache keeps. WHY a limit: each search text and filter is
 * its own key, so without one the cache grows for as long as the tab is open.
 */
export const TOOL_API_CACHE_MAX_ENTRIES = 100

const toolApiCache = new Map<string, unknown>()
const toolApiInflight = new Map<string, Promise<unknown>>()

/**
 * Store a value in a size-limited map, as its newest entry.
 *
 * WHAT: a key that is set again moves to the end; when the map holds more
 * than `max` entries, the oldest ones go.
 * WHY: a Map keeps insertion order, so the first keys are the least recently
 * written; dropping them keeps what the open screens use.
 *
 * @param map   - The map to change
 * @param key   - Entry key
 * @param value - Entry value
 * @param max   - Most entries to keep
 */
export function setLimited<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key)
  map.set(key, value)
  for (const oldest of map.keys()) {
    if (map.size <= max) break
    map.delete(oldest)
  }
}

export function buildToolApiCacheKey(
  toolId: string,
  path: string,
  query?: Record<string, string>,
): string {
  const params = new URLSearchParams()
  for (const key of Object.keys(query ?? {}).sort()) {
    const value = query?.[key]
    if (value !== undefined) params.set(key, value)
  }
  const queryKey = params.toString()
  return queryKey ? `${toolId}${path}?${queryKey}` : `${toolId}${path}`
}

export function getCachedToolApi<T>(cacheKey: string): T | undefined {
  return toolApiCache.has(cacheKey)
    ? toolApiCache.get(cacheKey) as T
    : undefined
}

export function fetchCachedToolApi<T>(
  cacheKey: string,
  toolId: string,
  path: string,
  query?: Record<string, string>,
): Promise<T> {
  const pending = toolApiInflight.get(cacheKey)
  if (pending) return pending as Promise<T>

  const request = fetchToolApi<T>(toolId, path, query)
    .then((data) => {
      setLimited(toolApiCache, cacheKey, data, TOOL_API_CACHE_MAX_ENTRIES)
      return data
    })
    .finally(() => {
      toolApiInflight.delete(cacheKey)
    })

  toolApiInflight.set(cacheKey, request)
  return request
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

export function clearToolApiCacheForTests(): void {
  toolApiCache.clear()
  toolApiInflight.clear()
}

/**
 * Add the selected profile to a query.
 *
 * WHY: every dashboard and sessions request is scoped to the profile chosen in
 * the header. `null` means all profiles, so nothing is added.
 *
 * @param query - Request query
 * @param profile - Selected profile name, or null for all profiles
 */
export function withProfile(
  query: Record<string, string> | undefined,
  profile: string | null,
): Record<string, string> | undefined {
  return profile ? { ...query, profile } : query
}
