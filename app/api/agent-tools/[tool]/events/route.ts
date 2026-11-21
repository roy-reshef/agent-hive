/**
 * BFF SSE Proxy — GET /api/agent-tools/[tool]/events
 *
 * Proxies Server-Sent Events from the ingest service to the browser.
 * The ingest service emits events when sessions are created, updated,
 * removed, or when sync completes. This route passes them through
 * to the frontend EventSource without buffering or transformation.
 *
 * BFF proxy — frontend never calls ingest directly.
 *
 * SSE considerations: Next.js API routes have a default 60-second timeout.
 * SSE connections may run longer. Using Node.js runtime with no maxDuration
 * limit for long-lived SSE connections.
 */

import { NextRequest } from 'next/server'
import { assertSourceToolId } from '@/lib/agent-tools/registry'
import { jsonError, sseResponse } from '@/lib/agent-tools/bff-route'
import { getIngestBaseUrl } from '@/lib/ingest-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tool: string }> },
) {
  const { tool } = await params

  try {
    assertSourceToolId(tool)

    // Proxy the global SSE stream from ingest. Its events carry sessionId, so
    // the replay page needs no per-session stream (one stream per browser tab).
    const ingestRes = await fetch(`${getIngestBaseUrl()}/api/v1/events`, {
      headers: { Accept: 'text/event-stream' },
      cache: 'no-store',
      // Pass through the abort signal so client disconnect propagates to ingest
      signal: request.signal,
    })

    if (!ingestRes.ok || !ingestRes.body) {
      return jsonError('Ingest SSE unavailable', 502)
    }

    // Stream the ingest SSE response directly to the client
    return sseResponse(ingestRes.body)
  } catch {
    return jsonError('SSE proxy error', 502)
  }
}
