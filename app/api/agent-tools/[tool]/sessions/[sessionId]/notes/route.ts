/**
 * BFF API Proxy: GET and PUT /api/agent-tools/[tool]/sessions/[sessionId]/notes
 *
 * The note of a session (SessionNote), which the notes panel reads and saves.
 *
 * WHY isTrustedControlRequest on both methods: a note can hold text copied
 * from a terminal (paths, tokens). Only the dashboard's own page on a
 * loopback host may read or write it. No control token: notes also work
 * where terminal control is off (`pnpm dev`).
 *
 * The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { fetchSessionChild } from '@/lib/agent-tools/server-adapter'
import { isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'
import { NOTE_MAX_BYTES, noteBytes, type SessionNote } from '@/types/notes'

type Params = { tool: string; sessionId: string }

export const GET = toolRoute<Params>(async (request, source, { sessionId }) => {
  if (!isTrustedControlRequest(request.headers, request.method)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const data = await fetchSessionChild<SessionNote>(sessionId, source, '/notes', undefined, { cache: 'no-store' })
  return NextResponse.json(data)
})

export const PUT = toolRoute<Params>(async (request, source, { sessionId }) => {
  if (!isTrustedControlRequest(request.headers, request.method)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const payload = (await request.json().catch(() => null)) as { body?: unknown } | null
  const body = payload?.body
  if (typeof body !== 'string') {
    return NextResponse.json({ error: 'Invalid note' }, { status: 400 })
  }
  // Checked here too: fetchIngest turns an ingest 413 into a 502.
  if (noteBytes(body) > NOTE_MAX_BYTES) {
    return NextResponse.json({ error: 'Note too large' }, { status: 413 })
  }
  const data = await fetchSessionChild<SessionNote>(sessionId, source, '/notes', undefined, {
    method: 'PUT',
    body: { body },
    cache: 'no-store',
  })
  return NextResponse.json(data)
})
