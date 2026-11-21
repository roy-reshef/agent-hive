/**
 * Tests for the BFF route building blocks: lib/agent-tools/bff-route.ts.
 *
 * WHY: every [tool] route checks its tool id and maps its errors through
 * toolRoute, so a fault here would open or break every route. fetch is
 * stubbed: a fake ingest.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { jsonError, overviewRoute, proxyIngestJson, sourceScopedQuery, sseResponse, toolRoute } from '@/lib/agent-tools/bff-route'
import { GET as getLiveAgents } from '@/app/api/agent-tools/[tool]/live-agents/route'
import { GET as getPlanUsage } from '@/app/api/agent-tools/[tool]/plan-usage/route'
import { GET as getProfiles } from '@/app/api/agent-tools/[tool]/profiles/route'
import { INGEST_OVERVIEW_FETCH_TIMEOUT_MS, SessionValidationError } from '@/lib/agent-tools/server-adapter'

const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

beforeEach(() => {
  vi.stubEnv('INGEST_URL', 'http://127.0.0.1:8078')
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const request = (url = 'http://127.0.0.1:3030/api/agent-tools/claude-code/x') => new NextRequest(url)
const params = <P>(value: P) => ({ params: Promise.resolve(value) })

describe('toolRoute', () => {
  it('calls the handler with the checked provider id and all params', async () => {
    const handler = vi.fn(async () => Response.json({ ok: true }))
    const res = await toolRoute(handler)(request(), params({ tool: 'claude-code', sessionId: 's1' }))
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledWith(expect.any(NextRequest), 'claude-code', { tool: 'claude-code', sessionId: 's1' })
  })

  it('answers 400 for an unknown tool and does not call the handler', async () => {
    const handler = vi.fn(async () => Response.json({}))
    const res = await toolRoute(handler)(request(), params({ tool: 'other' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/^Invalid source tool ID/)
    expect(handler).not.toHaveBeenCalled()
  })

  it('maps thrown errors through sanitizeError', async () => {
    const notFound = toolRoute(async () => { throw new SessionValidationError('Session not found', 404) })
    const broken = toolRoute(async () => { throw new Error('/secret/path stack') })
    expect((await notFound(request(), params({ tool: 'claude-code' }))).status).toBe(404)
    const res = await broken(request(), params({ tool: 'claude-code' }))
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'Ingest service unreachable' })
  })
})

describe('proxyIngestJson', () => {
  it('passes the ingest answer on, uncached by default', async () => {
    fetchSpy.mockResolvedValue(Response.json({ profiles: [] }))
    const res = await proxyIngestJson('/api/v1/profiles')
    expect(await res.json()).toEqual({ profiles: [] })
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/profiles')
    expect(init?.cache).toBe('no-store')
  })
})

describe('sourceScopedQuery', () => {
  it('puts the provider first and drops a source from the forwarded params', () => {
    expect(sourceScopedQuery('claude-code', new URLSearchParams('window=7d&source=other&profile=a b'))).toBe(
      'source=claude-code&window=7d&profile=a+b',
    )
    expect(sourceScopedQuery('claude-code', { profile: 'org' })).toBe('source=claude-code&profile=org')
    expect(sourceScopedQuery('claude-code')).toBe('source=claude-code')
  })
})

describe('source scope of the provider-wide routes', () => {
  it('sends the provider as source on live-agents, plan-usage and profiles', async () => {
    fetchSpy.mockImplementation(async () => Response.json({}))
    const tool = params({ tool: 'claude-code' })
    await getLiveAgents(request('http://127.0.0.1:3030/api/agent-tools/claude-code/live-agents?profile=org&source=x'), tool)
    await getPlanUsage(request('http://127.0.0.1:3030/api/agent-tools/claude-code/plan-usage'), params({ tool: 'claude-code' }))
    await getProfiles(request(), params({ tool: 'claude-code' }))
    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:8078/api/v1/live-agents?source=claude-code&profile=org',
      'http://127.0.0.1:8078/api/v1/plan-usage?source=claude-code',
      'http://127.0.0.1:8078/api/v1/profiles?source=claude-code',
    ])
  })
})

describe('overviewRoute', () => {
  it('drops a source in the browser query, so it cannot widen the scope', async () => {
    fetchSpy.mockResolvedValue(Response.json({}))
    await overviewRoute('daily-tokens')(
      request('http://127.0.0.1:3030/api/agent-tools/claude-code/overview/daily-tokens?days=7&source=other'),
      params({ tool: 'claude-code' }),
    )
    expect(fetchSpy.mock.calls[0][0]).toBe('http://127.0.0.1:8078/api/v1/overview/daily-tokens?source=claude-code&days=7')
  })

  it('forwards the query with the provider id as source', async () => {
    fetchSpy.mockResolvedValue(Response.json({ totalSessions: 1 }))
    const GET = overviewRoute('aggregates')
    const res = await GET(request('http://127.0.0.1:3030/api/agent-tools/claude-code/overview/aggregates?window=7d'), params({ tool: 'claude-code' }))
    expect(await res.json()).toEqual({ totalSessions: 1 })
    expect(fetchSpy.mock.calls[0][0]).toBe('http://127.0.0.1:8078/api/v1/overview/aggregates?source=claude-code&window=7d')
  })

  it('gives ingest the longer overview timeout', async () => {
    vi.useFakeTimers()
    fetchSpy.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    }))
    const pending = overviewRoute('top-models')(request(), params({ tool: 'claude-code' }))
    await vi.advanceTimersByTimeAsync(INGEST_OVERVIEW_FETCH_TIMEOUT_MS - 1)
    expect(fetchSpy.mock.calls[0][1]?.signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await pending).status).toBe(504)
    vi.useRealTimers()
  })
})

describe('jsonError and sseResponse', () => {
  it('builds a JSON error with its status', async () => {
    const res = jsonError('Forbidden', 403)
    expect(res.status).toBe(403)
    expect(res.headers.get('Content-Type')).toContain('application/json')
    expect(await res.json()).toEqual({ error: 'Forbidden' })
  })

  it('passes an SSE body on with no-cache headers', () => {
    const res = sseResponse(new ReadableStream<Uint8Array>())
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/event-stream')
    expect(res.headers.get('Cache-Control')).toBe('no-cache')
    expect(res.headers.get('X-Accel-Buffering')).toBe('no')
  })
})
