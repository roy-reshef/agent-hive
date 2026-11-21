/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/terminal/[terminalId]
 *
 * Sends one TerminalMessage (keys to type, or a new size) to an open
 * terminal. Ingest validates the message.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest.
 *
 * The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { IngestHttpError, fetchIngest } from '@/lib/agent-tools/server-adapter'
import { controlHeaders, isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'

/** Terminal ids are UUIDs. */
const TERMINAL_ID_REGEX = /^[0-9a-f-]{36}$/

export const POST = toolRoute<{ tool: string; terminalId: string }>(async (request, _source, { terminalId }) => {
  if (!isTrustedControlRequest(request.headers, request.method)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (!TERMINAL_ID_REGEX.test(terminalId)) {
    return NextResponse.json({ error: 'Invalid terminal ID' }, { status: 400 })
  }
  const body: unknown = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid terminal message' }, { status: 400 })
  try {
    const data = await fetchIngest(`/api/v1/terminal/${terminalId}`, {
      method: 'POST',
      body,
      cache: 'no-store',
      headers: controlHeaders(),
    })
    return NextResponse.json(data)
  } catch (err) {
    // The terminal closed (stream ended or reconnected); the page gets a new id.
    // Ingest answers 404 here only for an unknown terminal id.
    if (err instanceof IngestHttpError && err.status === 404) {
      return NextResponse.json({ error: 'Unknown terminal' }, { status: 404 })
    }
    throw err
  }
})
