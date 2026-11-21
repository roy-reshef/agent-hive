/**
 * BFF API Proxy — GET /api/agent-tools/[tool]/sessions
 *
 * Proxies session list requests to the ingest service (port 8078).
 * Automatically injects source filter based on the [tool] URL segment.
 *
 * BFF proxy — frontend never calls ingest directly.
 * One handler for every tool id in the URL.
 *
 * Caching: disabled so local sync/reindex changes are visible immediately.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { createSourceAdapter } from '@/lib/agent-tools/server-adapter'

// The tool param is validated at the trust boundary by toolRoute.
export const GET = toolRoute(async (request, source) => {
  const adapter = createSourceAdapter(source)

  // Forward all query params to ingest (the adapter injects source=toolId)
  const query: Record<string, string> = {}
  request.nextUrl.searchParams.forEach((value, key) => {
    query[key] = value
  })

  const result = await adapter.listSessions(query)
  return NextResponse.json(result)
})
