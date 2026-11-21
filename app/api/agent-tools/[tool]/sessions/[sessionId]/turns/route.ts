/**
 * BFF API Proxy — GET /api/agent-tools/[tool]/sessions/[sessionId]/turns
 *
 * Proxies session turns request to the ingest service.
 * Validates sessionId format before proxying.
 *
 * BFF proxy — frontend never calls ingest directly.
 * Caching: no-store — always fetch fresh detail data (per UI-SPEC).
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { createSourceAdapter } from '@/lib/agent-tools/server-adapter'

export const GET = toolRoute<{ tool: string; sessionId: string }>(async (request, source, { sessionId }) => {
  // Parse offset/limit query params
  const { searchParams } = new URL(request.url)
  const rawOffset = searchParams.get('offset')
  const rawLimit = searchParams.get('limit')
  const rawOrder = searchParams.get('order')
  if (rawOrder !== null && rawOrder !== 'asc' && rawOrder !== 'desc') {
    return NextResponse.json(
      { error: 'Invalid order parameter, must be "asc" or "desc"' },
      { status: 400 },
    )
  }
  const offset = rawOffset ? parseInt(rawOffset, 10) : undefined
  const limit = rawLimit ? parseInt(rawLimit, 10) : undefined

  // Validate offset/limit
  if (offset !== undefined && (isNaN(offset) || offset < 0)) {
    return NextResponse.json(
      { error: 'Invalid offset parameter, must be non-negative integer' },
      { status: 400 },
    )
  }
  if (limit !== undefined && (isNaN(limit) || limit < 0)) {
    return NextResponse.json(
      { error: 'Invalid limit parameter, must be non-negative integer' },
      { status: 400 },
    )
  }

  // Cap limit to prevent resource exhaustion (100 max at BFF layer)
  const cappedLimit =
    limit !== undefined ? Math.min(limit, 100) : undefined

  const result = await createSourceAdapter(source).getSessionTurns(sessionId, {
    offset,
    limit: cappedLimit,
    ...(rawOrder === 'desc' && { order: 'desc' as const }),
  })
  return NextResponse.json(result)
})
