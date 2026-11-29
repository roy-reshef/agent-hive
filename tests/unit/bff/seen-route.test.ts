/**
 * Tests for the BFF seen route.
 *
 * WHY: the metrics log is the user's own data, so only the dashboard's own
 * page may add to it. The route must scope the ingest request to its source
 * and pass POST on. fetch is stubbed: a fake ingest.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { POST } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/seen/route'

const URL_BASE = 'http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/seen'
const OWN_PAGE = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }
const params = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }

const request = (headers: Record<string, string>) => new Request(URL_BASE, { method: 'POST', headers }) as unknown as NextRequest

/** A fake ingest that logs the look. */
function stubIngest() {
  const fetchSpy = vi.fn(async () => Response.json({ seenAt: '2026-11-29T10:00:00.000Z' }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

afterEach(() => vi.unstubAllGlobals())

describe('seen route', () => {
  it('logs a look through ingest, scoped by source', async () => {
    const fetchSpy = stubIngest()
    expect(await (await POST(request(OWN_PAGE), params)).json()).toEqual({ seenAt: '2026-11-29T10:00:00.000Z' })
    const [[url, init]] = fetchSpy.mock.calls as unknown as Array<[string, RequestInit]>
    expect(url).toMatch(/\/api\/v1\/sessions\/s-1\/seen\?source=claude-code$/)
    expect(init.method).toBe('POST')
  })

  it('refuses a request from another site', async () => {
    const fetchSpy = stubIngest()
    expect((await POST(request({ host: '127.0.0.1:3030', origin: 'http://evil.example' }), params)).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
