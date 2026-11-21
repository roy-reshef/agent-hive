/**
 * Tests for the BFF terminal stream routes (the claude pane and the session shell).
 *
 * WHY: both streams type into the user's machine. Both must refuse a
 * request from another page, add the control token, ask ingest for the
 * right stream, and pass an ingest refusal on with its status, so the
 * EventSource stops. fetch is stubbed, so the routes run against a fake ingest.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET as getShellStream } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/shell/stream/route'
import { GET as getTerminalStream } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/terminal/stream/route'
import { CONTROL_TOKEN_HEADER } from '@/types/terminal'

const TOKEN = '0123456789abcdef0123456789abcdef'
const OWN_PAGE = { host: '127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }
const params = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }

function request(kind: 'shell' | 'terminal', headers: Record<string, string>): NextRequest {
  return new NextRequest(`http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/${kind}/stream?cols=100&rows=30`, { headers })
}

/** A fake ingest that answers each stream with `status` (200: an SSE body). */
function stubIngest(status = 200) {
  const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => status === 200
    ? new Response('event: ready\ndata: {}\n\n', { status, headers: { 'Content-Type': 'text/event-stream' } })
    : new Response(JSON.stringify({ error: 'The session directory is gone' }), { status }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

beforeEach(() => {
  vi.stubEnv('AGENTHIVE_CONTROL_TOKEN', TOKEN)
  vi.stubEnv('INGEST_URL', 'http://127.0.0.1:8078')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('terminal stream routes', () => {
  it('asks ingest for the shell stream with the token and the size', async () => {
    const fetchSpy = stubIngest()
    const res = await getShellStream(request('shell', OWN_PAGE), params)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    expect(fetchSpy.mock.calls[0][0]).toBe('http://127.0.0.1:8078/api/v1/sessions/s-1/shell/stream?cols=100&rows=30')
    expect((fetchSpy.mock.calls[0][1]?.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
  })

  it('keeps the claude pane on its own path', async () => {
    const fetchSpy = stubIngest()
    await getTerminalStream(request('terminal', OWN_PAGE), params)
    expect(fetchSpy.mock.calls[0][0]).toBe('http://127.0.0.1:8078/api/v1/sessions/s-1/terminal/stream?cols=100&rows=30')
  })

  it('refuses another site without calling ingest', async () => {
    const fetchSpy = stubIngest()
    const res = await getShellStream(request('shell', { host: '127.0.0.1:3030', 'sec-fetch-site': 'cross-site' }), params)
    expect(res.status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('passes an ingest refusal on with its status and text', async () => {
    stubIngest(404)
    const res = await getShellStream(request('shell', OWN_PAGE), params)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'The session directory is gone' })
  })
})
