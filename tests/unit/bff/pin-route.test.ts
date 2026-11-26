/**
 * Tests for the BFF pin route.
 *
 * WHY: a pin changes what retention deletes, so only the dashboard's own page
 * may change it. The route must scope the ingest request to its source and
 * pass PUT (pin) and DELETE (unpin) on. fetch is stubbed: a fake ingest.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { DELETE, PUT } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/pin/route'

const URL_BASE = 'http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/pin'
const OWN_PAGE = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }
const params = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }

const request = (method: string, headers: Record<string, string>) =>
  new Request(URL_BASE, { method, headers }) as unknown as NextRequest

/** A fake ingest that answers the pin state for the method. */
function stubIngest() {
  const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) =>
    Response.json({ pinned: init?.method === 'PUT' }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

afterEach(() => vi.unstubAllGlobals())

describe('pin route', () => {
  it('pins and unpins through ingest, scoped by source', async () => {
    const fetchSpy = stubIngest()
    expect(await (await PUT(request('PUT', OWN_PAGE), params)).json()).toEqual({ pinned: true })
    expect(await (await DELETE(request('DELETE', OWN_PAGE), params)).json()).toEqual({ pinned: false })
    const [[pinUrl, pinInit], [, unpinInit]] = fetchSpy.mock.calls
    expect(pinUrl).toMatch(/\/api\/v1\/sessions\/s-1\/pin\?source=claude-code$/)
    expect(pinInit?.method).toBe('PUT')
    expect(unpinInit?.method).toBe('DELETE')
  })

  it('refuses a request from another site', async () => {
    const fetchSpy = stubIngest()
    const cross = { host: '127.0.0.1:3030', origin: 'http://evil.example' }
    expect((await PUT(request('PUT', cross), params)).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
