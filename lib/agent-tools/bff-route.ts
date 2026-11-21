/**
 * Building blocks of the BFF routes under /api/agent-tools/[tool]/...
 *
 * WHAT: toolRoute wraps a handler (await the params, check the tool id, map
 * a thrown error); proxyIngestJson passes one ingest JSON answer on;
 * overviewRoute is the whole GET handler of an overview route; jsonError
 * and sseResponse are the two response shapes the proxies send.
 * WHY: the routes repeated these steps, and the tool id check is a trust
 * boundary, so it belongs in one place.
 *
 * Server-only. The frontend never calls ingest directly.
 */

import { NextResponse, type NextRequest } from 'next/server'
import { assertSourceToolId } from './registry'
import {
  INGEST_OVERVIEW_FETCH_TIMEOUT_MS,
  fetchIngest,
  sanitizeError,
  type IngestRequestOptions,
} from './server-adapter'
import type { SourceToolId } from './types'

/** Headers of an SSE pass-through: no caching, no proxy buffering. */
const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache',
  'Connection': 'keep-alive',
  'X-Accel-Buffering': 'no',
}

/**
 * A JSON error response: `{ error }` with the given status.
 *
 * @param error  - Error text for the browser
 * @param status - HTTP status
 */
export function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status })
}

/**
 * Pass an ingest SSE stream on to the browser.
 *
 * @param body - The ingest response body
 */
export function sseResponse(body: ReadableStream<Uint8Array>): Response {
  return new Response(body, { status: 200, headers: SSE_HEADERS })
}

/**
 * Wrap the handler of a [tool] route.
 *
 * WHAT: awaits the route params, checks the `tool` segment (400 for an id
 * that is not a provider), calls the handler with the provider id, and turns
 * a thrown error into a sanitized JSON error (sanitizeError: 400 / 404 for
 * validation errors, 504 for an ingest timeout, else 502).
 *
 * @param handler - Gets the request, the checked provider id and all route params
 * @returns The route handler Next.js calls
 * @typeParam R - The request type (NextRequest; Request for a route that needs no nextUrl)
 */
export function toolRoute<P extends { tool: string }, R extends Request = NextRequest>(
  handler: (request: R, source: SourceToolId, params: P) => Promise<Response> | Response,
): (request: R, context: { params: Promise<P> }) => Promise<Response> {
  return async (request, { params }) => {
    const resolved = await params
    try {
      const source = assertSourceToolId(resolved.tool)
      return await handler(request, source, resolved)
    } catch (err) {
      const { error, code } = sanitizeError(err)
      return NextResponse.json({ error }, { status: code })
    }
  }
}

/**
 * The query of an ingest request scoped to one provider.
 *
 * WHAT: `source=<provider>` first, then the given params without any
 * `source` of their own.
 * WHY: the `[tool]` segment is the trust boundary; a `source` in the browser
 * query must not reach ingest next to it and widen the scope.
 *
 * @param source - The checked provider id
 * @param params - The params to forward (the browser query, or picked ones)
 * @returns The query string, without a leading '?'
 */
export function sourceScopedQuery(
  source: SourceToolId,
  params?: URLSearchParams | Record<string, string>,
): string {
  const query = new URLSearchParams({ source })
  for (const [key, value] of new URLSearchParams(params)) {
    if (key !== 'source') query.append(key, value)
  }
  return query.toString()
}

/**
 * Fetch one ingest JSON answer, uncached, and pass it on.
 *
 * @param path    - Ingest path with its query
 * @param options - Request options; `cache` defaults to 'no-store'
 * @throws What fetchIngest throws; toolRoute maps it
 */
export async function proxyIngestJson(path: string, options?: IngestRequestOptions): Promise<Response> {
  return NextResponse.json(await fetchIngest(path, { cache: 'no-store', ...options }))
}

/**
 * The GET handler of one overview route (aggregates, daily-tokens, ...).
 *
 * WHAT: forwards the browser's query to /api/v1/overview/<name>, with the
 * provider id as the only `source`, and the longer overview timeout.
 * WHY one factory: the five overview routes differ only in the name.
 *
 * @param name - The overview endpoint, such as 'aggregates'
 */
export function overviewRoute(name: string) {
  return toolRoute(async (request, source) => proxyIngestJson(
    `/api/v1/overview/${name}?${sourceScopedQuery(source, request.nextUrl.searchParams)}`,
    { timeout: INGEST_OVERVIEW_FETCH_TIMEOUT_MS },
  ))
}
