/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/sessions/[sessionId]/terminal
 *
 * Whether the dashboard can attach a terminal to the session
 * (TerminalAvailability). Only for requests from the dashboard's own page
 * on a loopback host; adds the control token for ingest.
 *
 * The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { fetchIngest, requireSourceScopedSession } from '@/lib/agent-tools/server-adapter'
import { controlHeaders, isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'
import type { TerminalAvailability } from '@/types/terminal'

export const GET = toolRoute<{ tool: string; sessionId: string }>(async (request, source, { sessionId }) => {
  if (!isTrustedControlRequest(request.headers, request.method)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  await requireSourceScopedSession(sessionId, source)
  const data = await fetchIngest<TerminalAvailability>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/terminal`,
    { cache: 'no-store', headers: controlHeaders() },
  )
  return NextResponse.json(data)
})
