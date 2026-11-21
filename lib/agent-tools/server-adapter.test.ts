import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildSourceScopedSessionParams,
  createSourceAdapter,
  fetchIngest,
  fetchSessionChild,
  IngestHttpError,
  requestIngest,
  getSourceScopedSession,
  requireSourceScopedSession,
  sanitizeError,
  SessionValidationError,
} from './server-adapter'
import type { TraceSession } from '@/types/trace'

function session(source: TraceSession['source']): TraceSession {
  return {
    id: 'session-1',
    source,
    project: 'default',
    startedAt: '2026-05-07T00:00:00.000Z',
    endedAt: null,
    status: 'idle',
    metrics: {
      messageCount: 1,
      userMessageCount: 1,
      totalTokens: 0,
      hasToolCalls: false,
      parserMalformedLines: 0,
      isTruncated: false,
    },
    turns: [],
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('buildSourceScopedSessionParams', () => {
  it('forces adapter-owned source after caller query params', () => {
    const params = buildSourceScopedSessionParams('claude-code', {
      source: 'other-source',
      status: 'idle',
      limit: '250',
    })

    expect(params.get('source')).toBe('claude-code')
    expect(params.get('status')).toBe('idle')
    expect(params.get('limit')).toBe('100')
  })
})

describe('sanitizeError', () => {
  it('maps an ingest timeout to a 504 "still indexing" response', () => {
    const result = sanitizeError(new Error('Ingest service request timed out'))
    expect(result.code).toBe(504)
    expect(result.error).toMatch(/still indexing/i)
  })

  it('maps any other ingest failure to a 502 "unreachable" response', () => {
    const result = sanitizeError(new Error('ECONNREFUSED'))
    expect(result.code).toBe(502)
    expect(result.error).toBe('Ingest service unreachable')
  })

  it('passes through validation error codes', () => {
    const result = sanitizeError(new SessionValidationError('bad id', 400))
    expect(result.code).toBe(400)
    expect(result.error).toBe('bad id')
  })
})

describe('source-scoped session helpers', () => {
  // Ingest can still return a row from a source that is no longer registered.
  const otherSource = 'other-source' as TraceSession['source']

  it('returns the session when it belongs to the requested source', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(session('claude-code'))))

    await expect(getSourceScopedSession('session-1', 'claude-code')).resolves.toMatchObject({
      id: 'session-1',
      source: 'claude-code',
    })
  })

  it('returns null when the session belongs to a different source', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(session(otherSource))))

    await expect(getSourceScopedSession('session-1', 'claude-code')).resolves.toBeNull()
  })

  it('returns null when ingest answers 404 for the session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'Session not found' }, 404)))

    await expect(getSourceScopedSession('session-1', 'claude-code')).resolves.toBeNull()
  })

  it('rethrows other ingest refusals', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'Invalid session ID format' }, 400)))

    await expect(getSourceScopedSession('session-1', 'claude-code')).rejects.toBeInstanceOf(IngestHttpError)
  })

  it('throws a 404 validation error before child-resource fetches for wrong-source sessions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(session(otherSource))))

    await expect(requireSourceScopedSession('session-1', 'claude-code')).rejects.toMatchObject({
      code: 404,
    } satisfies Partial<SessionValidationError>)
  })
})

describe('fetchIngest', () => {
  it('rejects successful upstream responses with empty bodies', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 200 })))

    await expect(fetchIngest('/health')).rejects.toThrow('empty response body')
  })

  it('rejects successful upstream responses with invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 200 })))

    await expect(fetchIngest('/health')).rejects.toThrow('invalid JSON')
  })

  it('uses JSON error messages from non-2xx upstream responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'Upstream failed' }, 500)))

    await expect(fetchIngest('/health')).rejects.toThrow('Upstream failed')
  })

  it('throws IngestHttpError with the status and the upstream error text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'Unknown terminal' }, 404)))

    await expect(fetchIngest('/api/v1/terminal/x')).rejects.toMatchObject({
      name: 'IngestHttpError',
      status: 404,
      upstreamError: 'Unknown terminal',
      message: 'Unknown terminal',
    })
  })

  it('names the status in the message when ingest sends no error text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('oops', { status: 503 })))

    const err = await fetchIngest('/health').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IngestHttpError)
    expect((err as IngestHttpError).upstreamError).toBeUndefined()
    expect((err as IngestHttpError).message).toBe('Ingest returned 503')
  })
})

describe('requestIngest', () => {
  it('returns the status of a 2xx answer with its data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ name: 'claude-app-ab12' }, 201)))

    await expect(requestIngest('/api/v1/agents', { method: 'POST', body: {} })).resolves.toEqual({
      status: 201,
      data: { name: 'claude-app-ab12' },
    })
  })
})

describe('IngestHttpError in sanitizeError', () => {
  it('still maps to 502, so routes that do not pass refusals on keep their code', () => {
    expect(sanitizeError(new IngestHttpError(400, 'Invalid role filter'))).toEqual({
      error: 'Ingest service unreachable',
      code: 502,
    })
  })
})

describe('createSourceAdapter', () => {
  const otherSource = 'other-source' as TraceSession['source']

  it('reports the source it was built for as toolId', () => {
    expect(createSourceAdapter('claude-code').toolId).toBe('claude-code')
  })

  it('checks health on the ingest /health endpoint', async () => {
    const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () => jsonResponse({ status: 'ok' }))
    vi.stubGlobal('fetch', fetchSpy)

    await expect(createSourceAdapter('claude-code').health()).resolves.toEqual({ status: 'ok' })
    expect(new URL(fetchSpy.mock.calls[0][0]).pathname).toBe('/health')
  })

  it('scopes session lists to its source, even when the caller asks for another', async () => {
    const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () =>
      jsonResponse({ sessions: [], pagination: { total: 0, limit: 50, offset: 0, hasMore: false } }),
    )
    vi.stubGlobal('fetch', fetchSpy)

    await createSourceAdapter('claude-code').listSessions({ source: 'other-source', status: 'idle' })

    const url = new URL(fetchSpy.mock.calls[0][0])
    expect(url.pathname).toBe('/api/v1/sessions')
    expect(url.searchParams.get('source')).toBe('claude-code')
    expect(url.searchParams.get('status')).toBe('idle')
  })

  it('returns null for a session that belongs to another source', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(session(otherSource))))

    await expect(createSourceAdapter('claude-code').getSession('session-1')).resolves.toBeNull()
  })

  it('answers 404 when ingest scopes the session out (another source, or unknown)', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ error: 'Session not found' }, 404))
    vi.stubGlobal('fetch', fetchSpy)

    await expect(createSourceAdapter('claude-code').getSessionTurns('session-1')).rejects.toMatchObject({
      code: 404,
      message: 'Session not found',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe('fetchSessionChild', () => {
  it('rejects a bad session id without calling ingest', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await expect(fetchSessionChild('bad id', 'claude-code', '/turns')).rejects.toMatchObject({ code: 400 })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('keeps other ingest errors as they are', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'boom' }, 500)))
    await expect(fetchSessionChild('s-1', 'claude-code', '/turns')).rejects.not.toMatchObject({ code: 404 })
  })
})
