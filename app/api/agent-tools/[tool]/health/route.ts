/**
 * BFF API Proxy — GET /api/agent-tools/[tool]/health
 *
 * Proxies health check to the ingest service.
 * All source tools share the same ingest health endpoint.
 *
 * BFF proxy — frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { createSourceAdapter } from '@/lib/agent-tools/server-adapter'

export const GET = toolRoute(async (_request, source) => {
  return NextResponse.json(await createSourceAdapter(source).health())
})
