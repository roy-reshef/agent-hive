/**
 * Tests for the BFF reminder routes.
 *
 * WHY: a reminder holds your own text, so only the dashboard's own page may
 * read or change it; the method and the body must reach ingest, and ingest's
 * reason ("Invalid reminder") must reach the page with its status; only an
 * id of digits may go into the ingest path. fetch is stubbed: a fake ingest.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/agent-tools/[tool]/reminders/route'
import { DELETE, PATCH } from '@/app/api/agent-tools/[tool]/reminders/[id]/route'

const BASE = 'http://127.0.0.1:3030/api/agent-tools/claude-code/reminders'
const OWN_PAGE = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }
const CROSS = { host: '127.0.0.1:3030', origin: 'http://evil.example' }
const toolParams = { params: Promise.resolve({ tool: 'claude-code' }) }
const idParams = (id: string) => ({ params: Promise.resolve({ tool: 'claude-code', id }) })

/** A browser request. */
function request(url: string, method: string, headers: Record<string, string>, body?: unknown): NextRequest {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as unknown as NextRequest
}

afterEach(() => vi.unstubAllGlobals())

describe('reminder routes', () => {
  it('let only the own page read or change reminders', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ reminders: [] }))
    vi.stubGlobal('fetch', fetchSpy)
    expect((await GET(request(BASE, 'GET', CROSS), toolParams)).status).toBe(403)
    expect((await POST(request(BASE, 'POST', CROSS, { title: 'x' }), toolParams)).status).toBe(403)
    expect((await PATCH(request(`${BASE}/1`, 'PATCH', CROSS, { done: true }), idParams('1'))).status).toBe(403)
    expect((await DELETE(request(`${BASE}/1`, 'DELETE', CROSS), idParams('1'))).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()

    expect(await (await GET(request(BASE, 'GET', OWN_PAGE), toolParams)).json()).toEqual({ reminders: [] })
  })

  it('pass the method and the body on, and ingest\'s reason with its status', async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? Response.json({ error: 'Invalid reminder' }, { status: 400 })
        : Response.json({ id: 1, title: 'Check PR' }))
    vi.stubGlobal('fetch', fetchSpy)

    const refused = await POST(request(BASE, 'POST', OWN_PAGE, { title: '' }), toolParams)
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ error: 'Invalid reminder' })

    const patched = await PATCH(request(`${BASE}/1`, 'PATCH', OWN_PAGE, { done: true }), idParams('1'))
    expect(patched.status).toBe(200)
    const [url, init] = fetchSpy.mock.calls[1]
    expect(url).toMatch(/\/api\/v1\/reminders\/1$/)
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({ done: true })
  })

  it('refuse an id that is not digits before they call ingest', async () => {
    const fetchSpy = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', fetchSpy)
    expect((await PATCH(request(`${BASE}/x`, 'PATCH', OWN_PAGE, { done: true }), idParams('../sessions'))).status).toBe(400)
    expect((await DELETE(request(`${BASE}/x`, 'DELETE', OWN_PAGE), idParams('1?x=1'))).status).toBe(400)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
