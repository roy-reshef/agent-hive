/**
 * Agent Tool Server Adapter — Base Interface & Shared Fetch Utility
 *
 * Defines the server adapter contract and createSourceAdapter(), the one
 * factory that builds a source-scoped adapter for any source id. Adapters
 * proxy requests to the ingest service (localhost:8078) and encapsulate
 * ingest API mapping, input validation, and error sanitization.
 *
 * **Server-only boundary:** This file uses `fetch` to the ingest service
 * and is NEVER imported by 'use client' components.
 *
 * BFF proxy — frontend components never call ingest directly.
 */

import type { TraceSession } from '@/types/trace'
import type { IngestHealthResponse, SessionListResult, TurnsListResult } from '@/types/api'
import type { SourceToolId } from './types'
import { getIngestBaseUrl } from '@/lib/ingest-url'

// ============================================================================
// Configuration
// ============================================================================

/**
 * Session ID validation regex.
 * Must match `/^[a-zA-Z0-9:\-_.]{1,256}$/` before proxying to ingest.
 * Rejects with 400 if invalid.
 */
const SESSION_ID_RE = /^[a-zA-Z0-9:\-_.]{1,256}$/

/** Maximum sessions per page (cap at 100) */
const MAX_LIMIT = 100

// ============================================================================
// Validation Helpers
// ============================================================================

/**
 * Validation error with HTTP status code.
 * Caught by route handlers and converted to sanitized error responses.
 */
export class SessionValidationError extends Error {
  constructor(
    message: string,
    public code: number = 400,
  ) {
    super(message)
    this.name = 'SessionValidationError'
  }
}

/**
 * Validate a sessionId before proxying to ingest.
 *
 * @throws {SessionValidationError} if sessionId doesn't match the allowed pattern
 * @param sessionId - Raw session ID from URL params
 */
export function validateSessionId(sessionId: string): void {
  if (!SESSION_ID_RE.test(sessionId)) {
    throw new SessionValidationError(
      `Invalid session ID: "${sessionId}". ` +
        `Must match pattern: ${SESSION_ID_RE}`,
      400,
    )
  }
}

/**
 * Parse and cap the `limit` query parameter.
 * Defaults to 50; capped at MAX_LIMIT (100).
 *
 * @param raw - Raw limit string from query params
 * @returns Parsed and capped numeric limit
 */
export function sanitizeLimit(raw: string | undefined, fallback = 50): number {
  const parsed = parseInt(raw || String(fallback), 10)
  if (isNaN(parsed) || parsed < 1) return fallback
  return Math.min(parsed, MAX_LIMIT)
}

/**
 * Build source-scoped session query params.
 *
 * Caller-provided `source` is intentionally ignored so URL query params cannot
 * override the adapter-owned source boundary.
 */
export function buildSourceScopedSessionParams(
  source: SourceToolId,
  query: Record<string, string>,
): URLSearchParams {
  const sanitizedQuery = { ...query }
  delete sanitizedQuery.source

  return new URLSearchParams({
    ...sanitizedQuery,
    source,
    limit: String(sanitizeLimit(query.limit)),
  })
}

/**
 * Fetch a session only if it belongs to the requested source.
 */
export async function getSourceScopedSession(
  sessionId: string,
  source: SourceToolId,
): Promise<TraceSession | null> {
  validateSessionId(sessionId)

  try {
    const session = await fetchIngest<TraceSession>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}`,
      { cache: 'no-store' },
    )
    return session.source === source ? session : null
  } catch (err) {
    // Ingest answers 404 only when the session is not in the DB.
    if (err instanceof IngestHttpError && err.status === 404) {
      return null
    }
    throw err
  }
}

/**
 * Require a source-owned session before proxying child resources.
 */
export async function requireSourceScopedSession(
  sessionId: string,
  source: SourceToolId,
): Promise<TraceSession> {
  const session = await getSourceScopedSession(sessionId, source)
  if (!session) {
    throw new SessionValidationError('Session not found', 404)
  }
  return session
}

// ============================================================================
// Error Sanitization
// ============================================================================

/**
 * Sanitize errors before sending to the frontend.
 *
 * Strips internal stack traces, file paths,
 * and ingest internals. Never exposes details of the internal service.
 *
 * @param err - The caught error from adapter/ingest operations
 * @returns A sanitized error response with HTTP status code
 */
export function sanitizeError(err: unknown): { error: string; code: number } {
  if (err instanceof SessionValidationError) {
    return { error: err.message, code: err.code }
  }
  if (err instanceof Error) {
    if (err.message.startsWith('Invalid source tool ID')) {
      return { error: err.message, code: 400 }
    }
    if (err.message === 'Ingest service request timed out') {
      return { error: 'Ingest service is still indexing. Retry shortly.', code: 504 }
    }
    // Never expose stack traces or internal paths to frontend
    return { error: 'Ingest service unreachable', code: 502 }
  }
  return { error: 'Unknown error', code: 500 }
}

// ============================================================================
// Ingest Fetch Utility
// ============================================================================

/**
 * Thrown by requestIngest and fetchIngest when ingest answers with a non-2xx status.
 *
 * WHAT: the message is ingest's `error` text, else "Ingest returned <status>"
 * (as before); `status` and `upstreamError` keep what ingest sent.
 * WHY: routes that pass an ingest refusal on (agent control, unknown
 * terminal, missing session) check the status instead of matching error
 * text. sanitizeError still turns it into 502, so other routes keep their codes.
 */
export class IngestHttpError extends Error {
  constructor(
    public status: number,
    /** Ingest's `error` field, when it sent one */
    public upstreamError: string | undefined,
  ) {
    super(upstreamError ?? `Ingest returned ${status}`)
    this.name = 'IngestHttpError'
  }
}

/**
 * Fetch utility for calling the ingest service.
 *
 * Wraps native fetch with the getIngestBaseUrl() prefix, JSON content-type header,
 * and proper error handling. Supports Next.js fetch caching options
 * (revalidate, cache) for SSR/incremental-static-regeneration scenarios.
 *
 * @param path - URL path relative to the ingest base URL (e.g. '/api/v1/sessions')
 * @param options - fetch options including caching config
 * @returns Parsed JSON response body
 * @throws IngestHttpError if the ingest service returns a non-2xx status
 */
/** Default timeout for ingest fetch calls (ms) */
const INGEST_FETCH_TIMEOUT_MS = 5_000
export const INGEST_OVERVIEW_FETCH_TIMEOUT_MS = 20_000
/**
 * Timeout of the turns request (ms).
 * WHY longer than the default: ingest builds all turns of a session for each
 * page, which takes seconds on a session with tens of thousands of messages.
 */
export const INGEST_TURNS_FETCH_TIMEOUT_MS = 20_000

async function parseJsonResponse<T>(res: Response, context: string): Promise<T> {
  const text = await res.text()
  if (text.trim() === '') {
    throw new Error(`${context} returned an empty response body`)
  }

  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`${context} returned invalid JSON`)
  }
}

/** Options of one ingest request. */
export interface IngestRequestOptions {
  method?: string
  body?: unknown
  /** Next.js fetch cache strategy (ISR revalidation in seconds) */
  next?: { revalidate?: number; tags?: string[] }
  /** Next.js fetch cache mode */
  cache?: RequestCache
  /** Custom timeout in ms (default: 5s) */
  timeout?: number
  /** Extra request headers, such as the terminal control token */
  headers?: Record<string, string>
}

export async function fetchIngest<T>(path: string, options?: IngestRequestOptions): Promise<T> {
  return (await requestIngest<T>(path, options)).data
}

/**
 * Fetch a child resource of a session (turns, messages, notes), scoped to
 * one provider.
 *
 * WHAT: validates the session id, sends `source` with the request, and turns
 * the ingest 404 (an unknown session, or one of another provider) into the
 * BFF's 404 "Session not found".
 * WHY: ingest checks the owner in the lookup it runs anyway, so the BFF no
 * longer fetches the full session detail before each child request.
 *
 * @param sessionId - Session id from the URL
 * @param source    - The checked provider id
 * @param path      - Ingest path below /api/v1/sessions/:id, such as '/turns'
 * @param query     - Query params to forward (without source)
 * @param options   - Request options
 * @throws SessionValidationError 400 for a bad id, 404 for a session out of scope
 */
export async function fetchSessionChild<T>(
  sessionId: string,
  source: SourceToolId,
  path: string,
  query: URLSearchParams = new URLSearchParams(),
  options?: IngestRequestOptions,
): Promise<T> {
  validateSessionId(sessionId)
  const params = new URLSearchParams(query)
  params.set('source', source)
  try {
    return await fetchIngest<T>(`/api/v1/sessions/${encodeURIComponent(sessionId)}${path}?${params}`, options)
  } catch (err) {
    if (err instanceof IngestHttpError && err.status === 404) throw new SessionValidationError('Session not found', 404)
    throw err
  }
}

/**
 * One ingest request, with the status of a 2xx answer.
 *
 * WHAT: same as fetchIngest, but returns `{ status, data }`.
 * WHY: the agent control routes pass ingest's success status on (201 for a
 * started claude), so they need it; every other route uses fetchIngest.
 *
 * @param path    - URL path relative to the ingest base URL
 * @param options - Request options
 * @throws IngestHttpError for a non-2xx answer; Error on a timeout, a network error or a body that is not JSON
 */
export async function requestIngest<T>(
  path: string,
  options?: IngestRequestOptions,
): Promise<{ status: number; data: T }> {
  // Read per call, as the agent control and stream proxies always did.
  const url = `${getIngestBaseUrl()}${path}`
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), options?.timeout ?? INGEST_FETCH_TIMEOUT_MS)

  const fetchOptions: RequestInit & { next?: { revalidate?: number; tags?: string[] } } = {
    method: options?.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    body: options?.body ? JSON.stringify(options.body) : undefined,
    signal: controller.signal,
  }

  // Forward Next.js fetch caching options if provided
  if (options?.next) {
    fetchOptions.next = options.next
  }
  if (options?.cache) {
    fetchOptions.cache = options.cache
  }

  let res: Response
  try {
    res = await fetch(url, fetchOptions)
  } catch (err) {
    throw err instanceof Error && err.name === 'AbortError'
      ? new Error('Ingest service request timed out')
      : err
  } finally {
    clearTimeout(timeoutId)
  }

  if (!res.ok) {
    let body: Record<string, unknown> = {}
    try {
      body = await parseJsonResponse<Record<string, unknown>>(res, `Ingest ${res.status}`)
    } catch {
      // Response body is not JSON — use status text
    }
    throw new IngestHttpError(res.status, typeof body.error === 'string' ? body.error : undefined)
  }

  return { status: res.status, data: await parseJsonResponse<T>(res, 'Ingest service') }
}

// ============================================================================
// Response Types
// ============================================================================

// The list shapes live in types/api.ts, shared with the client hooks.
export type { SessionListResult, TurnsListResult }

export interface TurnsQueryParams {
  offset?: number
  limit?: number
  /** 'desc' pages from the newest turn (default 'asc': from the first) */
  order?: 'asc' | 'desc'
}

// ============================================================================
// Adapter Interface
// ============================================================================

/**
 * Server adapter interface for agent tool ingest API access.
 *
 * Built by createSourceAdapter(). The only source-specific behavior is the
 * `source` scope on session requests.
 *
 * Methods follow the ingest REST API shape:
 * - health() → GET /health
 * - listSessions() → GET /api/v1/sessions?source=TOOL&...
 * - getSession() → GET /api/v1/sessions/:id
 * - getSessionTurns() → GET /api/v1/sessions/:id/turns
 */
export interface AgentToolServerAdapter {
  /** Unique tool identifier matching the URL segment */
  readonly toolId: string

  /** Check ingest service health */
  health(): Promise<IngestHealthResponse>

  /**
   * List sessions for this tool from the ingest service.
   * Automatically injects `source=TOOL` into the query params.
   *
   * @param query - Query params forwarded to ingest (status, project, sort, etc.)
   */
  listSessions(query: Record<string, string>): Promise<SessionListResult>

  /**
   * Get a single session by ID.
   *
   * @param sessionId - Session ID (validated before proxying)
   */
  getSession(sessionId: string): Promise<TraceSession | null>

  /**
   * Get turns for a session with optional pagination.
   *
   * @param sessionId - Session ID (validated before proxying)
   * @param query - Optional pagination params (offset, limit)
   */
  getSessionTurns(sessionId: string, query?: TurnsQueryParams): Promise<TurnsListResult>
}

// ============================================================================
// Adapter Factory
// ============================================================================

/**
 * Create the ingest adapter for one source.
 *
 * WHAT: every method calls the ingest REST API and scopes the request to
 * `source`: session lists get `source=<id>`, and single-session calls return
 * 404 when the session belongs to another source.
 *
 * WHY one factory: the only per-source difference is the `source` value, so a
 * new provider needs no adapter code on the frontend server side.
 *
 * @param source - Source id from the validated `[tool]` URL segment
 */
export function createSourceAdapter(source: SourceToolId): AgentToolServerAdapter {
  return {
    toolId: source,

    async health() {
      return fetchIngest<IngestHealthResponse>('/health')
    },

    async listSessions(query) {
      const params = buildSourceScopedSessionParams(source, query)
      return fetchIngest<SessionListResult>(
        `/api/v1/sessions?${params}`,
        { cache: 'no-store' },
      )
    },

    async getSession(sessionId) {
      return getSourceScopedSession(sessionId, source)
    },

    async getSessionTurns(sessionId, query) {
      const params = new URLSearchParams({ offset: String(query?.offset ?? 0), limit: String(query?.limit ?? 50) })
      if (query?.order === 'desc') params.set('order', 'desc')
      return fetchSessionChild<TurnsListResult>(sessionId, source, '/turns', params, {
        cache: 'no-store',
        timeout: INGEST_TURNS_FETCH_TIMEOUT_MS,
      })
    },
  }
}
