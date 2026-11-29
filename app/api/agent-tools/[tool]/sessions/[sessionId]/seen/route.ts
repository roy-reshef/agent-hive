/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/sessions/[sessionId]/seen
 *
 * Logs that you look at a session page now, for the metrics (time from a
 * finished turn to your look). The page sends it once for each phase of the
 * agent you look at (lib/hive/seen-sessions.ts).
 *
 * WHY isTrustedControlRequest: the log is the user's own data, so only the
 * dashboard's own page on a loopback host may add to it. No control token:
 * looks also count where terminal control is off (`pnpm dev`).
 *
 * The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { fetchSessionChild } from '@/lib/agent-tools/server-adapter'
import { isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'

type Params = { tool: string; sessionId: string }

export const POST = toolRoute<Params>(async (request, source, { sessionId }) => {
  if (!isTrustedControlRequest(request.headers, request.method)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const data = await fetchSessionChild<{ seenAt: string }>(sessionId, source, '/seen', undefined, { method: 'POST', cache: 'no-store' })
  return NextResponse.json(data)
})
