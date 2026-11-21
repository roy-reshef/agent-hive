/**
 * Tests for BFF SSE proxy:
 *   - app/api/agent-tools/[tool]/events/route.ts
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const fetchMock = vi.fn()

function makeRequest(url: string): NextRequest {
  return new NextRequest(url)
}

function sseResponse(): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: connected\ndata: {}\n\n'))
    },
  })

  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

describe('app/api/agent-tools/[tool]/events/route.ts', () => {
  beforeEach(() => {
    fetchMock.mockResolvedValue(sseResponse())
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('subscribes to global ingest events', async () => {
    const { GET } = await import('@/app/api/agent-tools/[tool]/events/route')

    const req = makeRequest('http://localhost/api/agent-tools/claude-code/events')
    const res = await GET(req, { params: Promise.resolve({ tool: 'claude-code' }) })

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/event-stream')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/v1/events')
    expect(String(url)).not.toContain('/api/v1/sessions/')
    expect(options.headers).toMatchObject({ Accept: 'text/event-stream' })
    expect(options.cache).toBe('no-store')
  })

  it('stays on the global stream when a sessionId is given (one stream per browser tab)', async () => {
    const { GET } = await import('@/app/api/agent-tools/[tool]/events/route')

    const req = makeRequest('http://localhost/api/agent-tools/claude-code/events?sessionId=abc-123')
    await GET(req, { params: Promise.resolve({ tool: 'claude-code' }) })

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/v1/events')
    expect(String(url)).not.toContain('/api/v1/sessions/')
  })
})
