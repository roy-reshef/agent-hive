/**
 * BFF API Proxy — GET /api/agent-tools/[tool]/sessions/[sessionId]
 *
 * Proxies single session detail request to the ingest service.
 * Validates sessionId format before proxying.
 *
 * BFF proxy — frontend never calls ingest directly.
 * Caching: no-store — always fetch fresh detail data (per UI-SPEC).
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { createSourceAdapter } from '@/lib/agent-tools/server-adapter'

export const GET = toolRoute<{ tool: string; sessionId: string }>(async (_request, source, { sessionId }) => {
  const result = await createSourceAdapter(source).getSession(sessionId)
  if (!result) {
    return NextResponse.json(
      { error: 'Session not found', sessionId },
      { status: 404 },
    )
  }
  return NextResponse.json(result)
})
