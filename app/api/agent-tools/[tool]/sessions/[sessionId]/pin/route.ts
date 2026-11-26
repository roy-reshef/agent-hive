/**
 * BFF API Proxy: PUT and DELETE /api/agent-tools/[tool]/sessions/[sessionId]/pin
 *
 * Pin or unpin the mission of a session (PinState): the pin button of a
 * Missions card and of the pinned shelf.
 *
 * WHY isTrustedControlRequest: a pin changes what retention deletes, so only
 * the dashboard's own page on a loopback host may change it. No control
 * token: pins also work where terminal control is off (`pnpm dev`).
 *
 * The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { fetchSessionChild } from '@/lib/agent-tools/server-adapter'
import { isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'
import type { PinState } from '@/types/missions'

type Params = { tool: string; sessionId: string }

/**
 * The route of one pin change: PUT pins, DELETE unpins.
 *
 * @param method - The ingest method
 */
function pinRoute(method: 'PUT' | 'DELETE') {
  return toolRoute<Params>(async (request, source, { sessionId }) => {
    if (!isTrustedControlRequest(request.headers, request.method)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    const data = await fetchSessionChild<PinState>(sessionId, source, '/pin', undefined, { method, cache: 'no-store' })
    return NextResponse.json(data)
  })
}

export const PUT = pinRoute('PUT')
export const DELETE = pinRoute('DELETE')
