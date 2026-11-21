/**
 * Tests for the BFF notes route.
 *
 * WHY: a note can hold text copied from a terminal, so only the dashboard's
 * own page may read or write it. The route must scope the ingest request to
 * its source, and refuse a note over the size limit itself (a 413
 * from ingest would reach the browser as a 502). fetch is stubbed, so the
 * real server adapter runs against a fake ingest.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { GET, PUT } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/notes/route'
import { NOTE_MAX_BYTES } from '@/types/notes'

const URL_BASE = 'http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/notes'
const OWN_PAGE = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function request(method: string, headers: Record<string, string>, body?: unknown): NextRequest {
  return new Request(URL_BASE, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as unknown as NextRequest
}

const params = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }

/**
 * A fake ingest for a session of `source`: the notes path answers 404 for a
 * request scoped to another source, else echoes the PUT body.
 */
function stubIngest(source = 'claude-code') {
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (new URL(url).searchParams.get('source') !== source) return jsonResponse({ error: 'Session not found' }, 404)
    const body = init?.body ? (JSON.parse(String(init.body)) as { body: string }).body : 'stored'
    return jsonResponse({ sessionId: 's-1', body, updatedAt: '2026-11-15T10:00:00.000Z' })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('notes route', () => {
  it('reads the note for the own page', async () => {
    stubIngest()
    const res = await GET(request('GET', { host: '127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ body: 'stored' })
  })

  it('saves the note in one call, scoped by source', async () => {
    const fetchSpy = stubIngest()
    const res = await PUT(request('PUT', OWN_PAGE, { body: 'memo' }), params)

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ body: 'memo' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [save] = fetchSpy.mock.calls
    expect(save[0]).toMatch(/\/api\/v1\/sessions\/s-1\/notes\?source=claude-code$/)
    expect(save[1]?.method).toBe('PUT')
  })

  it('refuses another site and a non-loopback host, without calling ingest', async () => {
    const fetchSpy = stubIngest()
    const otherSite = { ...OWN_PAGE, origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' }
    expect((await PUT(request('PUT', otherSite, { body: 'x' }), params)).status).toBe(403)
    expect((await GET(request('GET', { host: 'evil.example:3030' }), params)).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('refuses a body that is not a note', async () => {
    stubIngest()
    expect((await PUT(request('PUT', OWN_PAGE, { body: 42 }), params)).status).toBe(400)
  })

  it('refuses a note over the size limit itself, without calling ingest', async () => {
    const fetchSpy = stubIngest()
    const res = await PUT(request('PUT', OWN_PAGE, { body: 'a'.repeat(NOTE_MAX_BYTES + 1) }), params)
    expect(res.status).toBe(413)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 404 for a session of another source', async () => {
    stubIngest('other-tool')
    expect((await PUT(request('PUT', OWN_PAGE, { body: 'x' }), params)).status).toBe(404)
    expect((await GET(request('GET', OWN_PAGE), params)).status).toBe(404)
  })
})
