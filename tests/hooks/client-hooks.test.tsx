// @vitest-environment jsdom

/**
 * Tests for client hooks exported from lib/agent-tools/client-hooks.tsx.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'

import { useState } from 'react'
import {
  AgentToolProvider,
  clearToolApiCacheForTests,
  SESSION_REFRESH_EVENT,
  useAgentTool,
  notifySessionsRefresh,
  useIngestLiveUpdates,
  useOverviewAggregates,
  useSSE,
  useSessionEvents,
  type SSEEvent,
  useSessionTurns,
  useSessionDetail,
  mergeTurns,
  useToolSessions,
} from '@/lib/agent-tools/client-hooks'
import { OVERVIEW_REFRESH_THROTTLE_MS, throttleWait } from '@/lib/agent-tools/client/overview-hooks'
import { ViewActiveContext } from '@/lib/agent-tools/client/view-active'
import { isSessionEvent } from '@/lib/agent-tools/client/live-updates'
import type { TraceSession, TraceTurn } from '@/types/trace'

const fetchMock = vi.fn()

beforeEach(() => {
  clearToolApiCacheForTests()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      sessions: [],
      pagination: { total: 0, limit: 50, offset: 0, hasMore: false },
    }),
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  clearToolApiCacheForTests()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('useSSE', () => {
  it('is an exported function from client-hooks', () => {
    expect(typeof useSSE).toBe('function')
  })

  it('has the expected signature (toolId param required, onEvent optional)', () => {
    // Verify the function accepts the right arity
    expect(useSSE.length).toBeGreaterThanOrEqual(1)
  })

  it('sends a reconnected event after the stream comes back, not on the first open', async () => {
    vi.useFakeTimers()
    const sources: FakeEventSource[] = []
    class FakeEventSource {
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      onmessage: ((msg: MessageEvent) => void) | null = null
      constructor() { sources.push(this) }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource)
    const onEvent = vi.fn()

    function Probe() {
      useSSE('claude-code', onEvent)
      return null
    }
    render(<Probe />)

    act(() => sources[0].onopen?.())
    expect(onEvent).not.toHaveBeenCalled()

    act(() => sources[0].onerror?.())
    await act(async () => { vi.advanceTimersByTime(3000) })
    act(() => sources[1].onopen?.())
    expect(onEvent).toHaveBeenCalledWith({ event: 'reconnected', data: {} })

    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
})

type MockEventListener = (event: MessageEvent) => void

class MockEventSource {
  static instances: MockEventSource[] = []

  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: (() => void) | null = null
  listeners = new Map<string, MockEventListener[]>()
  closed = false

  constructor(public url: string) {
    MockEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: MockEventListener) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  close() {
    this.closed = true
  }

  emit(type: string, data: Record<string, unknown>) {
    const event = { data: JSON.stringify(data) } as MessageEvent
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }
}

describe('useIngestLiveUpdates', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    MockEventSource.instances = []
    vi.stubGlobal('EventSource', MockEventSource)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('dispatches a coalesced refresh for matching SSE events and refreshes indexing status', async () => {
    const listener = vi.fn()
    window.addEventListener(SESSION_REFRESH_EVENT, listener)
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        ready: false,
        sync: {
          phase: 'indexing',
          currentSource: 'claude-code',
          scheduler: { active: true, activeSourceType: 'claude-code' },
        },
      }),
    })

    let latest: ReturnType<typeof useIngestLiveUpdates> | undefined
    function Consumer() {
      latest = useIngestLiveUpdates('claude-code')
      return null
    }

    render(<Consumer />)

    await act(async () => {
      await Promise.resolve()
    })

    expect(fetchMock).toHaveBeenCalledWith('/api/agent-tools/claude-code/health')
    expect(latest?.indexing).toBe(true)
    expect(latest?.currentSource).toBe('claude-code')
    expect(MockEventSource.instances[0]?.url).toBe('/api/agent-tools/claude-code/events')

    act(() => {
      MockEventSource.instances[0].emit('session_updated', { source: 'claude-code', sessionId: 's1' })
      vi.advanceTimersByTime(349)
    })
    expect(listener).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(1)
    })

    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener(SESSION_REFRESH_EVENT, listener)
  })

  it('sends the refresh event when a claude pane starts or ends (panes_changed)', async () => {
    const listener = vi.fn()
    window.addEventListener(SESSION_REFRESH_EVENT, listener)
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ok', ready: true, sync: { phase: 'idle' } }),
    })
    function Consumer() {
      useIngestLiveUpdates('claude-code')
      return null
    }
    render(<Consumer />)
    await act(async () => { await Promise.resolve() })

    await act(async () => {
      MockEventSource.instances[0].emit('panes_changed', {})
      vi.advanceTimersByTime(350)
    })
    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener(SESSION_REFRESH_EVENT, listener)
  })

  it('re-sends each event of its tool as a session event, and the replay filter keeps one session', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ok', ready: true, sync: { phase: 'idle' } }),
    })
    const seen: SSEEvent[] = []
    function Consumer() {
      useIngestLiveUpdates('claude-code')
      useSessionEvents('s1', (event) => seen.push(event))
      return null
    }
    render(<Consumer />)
    await act(async () => { await Promise.resolve() })

    act(() => {
      MockEventSource.instances[0].emit('session_updated', { source: 'claude-code', sessionId: 's1' })
      MockEventSource.instances[0].emit('session_updated', { source: 'claude-code', sessionId: 's2' })
      MockEventSource.instances[0].emit('session_updated', { source: 'other-source', sessionId: 's1' })
    })

    expect(MockEventSource.instances).toHaveLength(1)
    expect(seen).toEqual([{ event: 'session_updated', data: { source: 'claude-code', sessionId: 's1' } }])
  })

  it('ignores source-specific SSE events from another source', async () => {
    const listener = vi.fn()
    window.addEventListener(SESSION_REFRESH_EVENT, listener)
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ok', ready: true, sync: { phase: 'idle' } }),
    })

    function Consumer() {
      useIngestLiveUpdates('claude-code')
      return null
    }

    render(<Consumer />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(MockEventSource.instances).toHaveLength(1)

    act(() => {
      MockEventSource.instances[0].emit('session_updated', { source: 'other-source', sessionId: 's1' })
      vi.advanceTimersByTime(350)
    })

    expect(listener).not.toHaveBeenCalled()
    window.removeEventListener(SESSION_REFRESH_EVENT, listener)
  })
})

describe('session refresh event', () => {
  it('refetches tool sessions when the global refresh event is dispatched', async () => {
    function Consumer() {
      useToolSessions('claude-code', { limit: '40', sort: 'updated_at', order: 'desc' })
      return null
    }

    render(<Consumer />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    window.dispatchEvent(new Event(SESSION_REFRESH_EVENT))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('dispatches the documented session refresh event name', () => {
    const listener = vi.fn()
    window.addEventListener(SESSION_REFRESH_EVENT, listener)

    notifySessionsRefresh()

    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener(SESSION_REFRESH_EVENT, listener)
  })

  it('refetches cached overview data when the global refresh event is dispatched', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ totalSessions: 1 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ totalSessions: 2 }),
      })

    let latest: ReturnType<typeof useOverviewAggregates> | undefined
    function Consumer() {
      latest = useOverviewAggregates('claude-code', '30d')
      return null
    }

    render(<Consumer />)

    await waitFor(() => expect(latest?.loading).toBe(false))
    expect(latest?.aggregates).toEqual({ totalSessions: 1 })

    // Overview hooks refetch at most once per throttle window, at its end.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    notifySessionsRefresh()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_THROTTLE_MS) })
    vi.useRealTimers()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(latest?.aggregates).toEqual({ totalSessions: 2 })
  })
})

describe('refresh policy', () => {
  function setHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  }

  afterEach(() => {
    setHidden(false)
  })

  it('throttleWait gives the time left in the throttle window, never below 0', () => {
    expect(throttleWait(1_000, 1_000, 10_000)).toBe(10_000)
    expect(throttleWait(1_000, 8_000, 10_000)).toBe(3_000)
    expect(throttleWait(1_000, 20_000, 10_000)).toBe(0)
  })

  it('skips session list refreshes while the browser tab is hidden and fetches once when it shows', async () => {
    function Consumer() {
      useToolSessions('claude-code', { limit: '40' })
      return null
    }
    render(<Consumer />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    setHidden(true)
    notifySessionsRefresh()
    notifySessionsRefresh()
    await act(async () => { await Promise.resolve() })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    setHidden(false)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('does not fetch while its view is hidden, and fetches once when it shows', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ totalSessions: 3 }) })
    let latest: ReturnType<typeof useOverviewAggregates> | undefined
    function Consumer() {
      latest = useOverviewAggregates('claude-code', '7d')
      return null
    }
    const { rerender } = render(<ViewActiveContext.Provider value={false}><Consumer /></ViewActiveContext.Provider>)
    notifySessionsRefresh()
    await act(async () => { await Promise.resolve() })
    expect(fetchMock).not.toHaveBeenCalled()

    rerender(<ViewActiveContext.Provider value={true}><Consumer /></ViewActiveContext.Provider>)
    await waitFor(() => expect(latest?.aggregates).toEqual({ totalSessions: 3 }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

// ============================================================================
// Ingest indexing state (504 → indexing + auto-retry, distinct from 502)
// ============================================================================

function statusResponse(status: number, body: unknown) {
  return { ok: false, status, json: async () => body }
}

function okSessionsResponse(sessions: TraceSession[]) {
  return {
    ok: true,
    json: async () => ({
      sessions,
      pagination: { total: sessions.length, limit: 100, offset: 0, hasMore: false },
    }),
  }
}

describe('ingest indexing state', () => {
  it('surfaces an indexing state (not an error) when a tool fetch returns 504', async () => {
    fetchMock.mockResolvedValue(
      statusResponse(504, { error: 'Ingest service is still indexing. Retry shortly.' }),
    )

    let latest: ReturnType<typeof useToolSessions> | undefined
    function Consumer() {
      latest = useToolSessions('claude-code', { limit: '40', sort: 'updated_at', order: 'desc' })
      return null
    }

    render(<Consumer />)

    await waitFor(() => expect(latest?.indexing).toBe(true))
    expect(latest?.error).toBeNull()
  })

  it('clears the indexing state once a later tool fetch succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(statusResponse(504, { error: 'Ingest service is still indexing.' }))
      .mockResolvedValue(
        okSessionsResponse([
          sessionFixture('s1', 'claude-code', { startedAt: '2026-05-10T00:00:00.000Z' }),
        ]),
      )

    let latest: ReturnType<typeof useToolSessions> | undefined
    function Consumer() {
      latest = useToolSessions('claude-code', { limit: '40', sort: 'updated_at', order: 'desc' })
      return null
    }

    render(<Consumer />)

    await waitFor(() => expect(latest?.indexing).toBe(true))

    act(() => notifySessionsRefresh())

    await waitFor(() => expect(latest?.indexing).toBe(false))
    expect(latest?.sessions).toHaveLength(1)
    expect(latest?.error).toBeNull()
  })

  it('surfaces a hard error (not indexing) when a tool fetch returns 502', async () => {
    fetchMock.mockResolvedValue(
      statusResponse(502, { error: 'Ingest service unreachable' }),
    )

    let latest: ReturnType<typeof useToolSessions> | undefined
    function Consumer() {
      latest = useToolSessions('claude-code', { limit: '40', sort: 'updated_at', order: 'desc' })
      return null
    }

    render(<Consumer />)

    await waitFor(() => expect(latest?.error).toBe('Ingest service unreachable'))
    expect(latest?.indexing).toBe(false)
  })
})

// ============================================================================
// Fixtures
// ============================================================================

function sessionFixture(
  id: string,
  source: TraceSession['source'],
  timestamps: {
    startedAt: string
    endedAt?: string | null
    updatedAt?: string | null
  },
): TraceSession {
  return {
    id,
    source,
    project: 'project',
    name: id,
    startedAt: timestamps.startedAt,
    endedAt: timestamps.endedAt ?? null,
    updatedAt: timestamps.updatedAt ?? undefined,
    status: 'idle',
    metrics: {
      messageCount: 1,
      userMessageCount: 1,
      hasToolCalls: false,
      parserMalformedLines: 0,
      isTruncated: false,
    },
    turns: [],
  }
}

type SessionTurnsHookResult = ReturnType<typeof useSessionTurns>

// ============================================================================
// useSessionTurns
// ============================================================================

function turnFixture(id: string, index: number): TraceTurn {
  return {
    id,
    sessionId: 'session-1',
    index,
    userMessage: null,
    assistantMessages: [],
    activities: [],
    startedAt: null,
    endedAt: null,
    durationMs: null,
  }
}

describe('useSessionTurns', () => {
  it('loads more turns through BFF pagination and appends without duplicates', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          turns: [turnFixture('turn-1', 0)],
          pagination: { total: 2, limit: 1, offset: 0, hasMore: true },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          turns: [turnFixture('turn-1', 0), turnFixture('turn-2', 1)],
          pagination: { total: 2, limit: 1, offset: 1, hasMore: false },
        }),
      })

    let latest: SessionTurnsHookResult | undefined

    function Consumer() {
      latest = useSessionTurns('claude-code', 'session-1', { limit: 1 })
      return null
    }

    render(<Consumer />)

    await waitFor(() => expect(latest?.loading).toBe(false))

    await act(async () => {
      await latest?.loadMore()
    })

    await waitFor(() => expect(latest?.isLoadingMore).toBe(false))

    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(urls).toHaveLength(2)
    expect(urls[0]).toMatch(/^\/api\/agent-tools\/claude-code\/sessions\/session-1\/turns\?/)
    expect(urls[0]).toContain('limit=1')
    expect(urls[1]).toContain('/api/agent-tools/claude-code/sessions/session-1/turns?')
    expect(urls[1]).toContain('offset=1')
    expect(urls[1]).toContain('limit=1')
    expect(latest?.turns.map((turn) => turn.id)).toEqual(['turn-1', 'turn-2'])
    expect(latest?.pagination?.hasMore).toBe(false)
  })

  it('in desc order loads older pages after the shown turns and refreshes from the newest', async () => {
    const page = (turns: TraceTurn[], pagination: object) => ({ ok: true, json: async () => ({ turns, pagination }) })
    fetchMock
      // first page: the two newest of three turns
      .mockResolvedValueOnce(page([turnFixture('t3', 2), turnFixture('t2', 1)], { total: 3, limit: 2, offset: 0, hasMore: true }))
      // live refresh: a fourth turn arrived
      .mockResolvedValueOnce(page([turnFixture('t4', 3), turnFixture('t3', 2)], { total: 4, limit: 100, offset: 0, hasMore: false }))
      // load more: the oldest turn
      .mockResolvedValueOnce(page([turnFixture('t1', 0)], { total: 4, limit: 2, offset: 3, hasMore: false }))

    let latest: SessionTurnsHookResult | undefined
    function Consumer() {
      latest = useSessionTurns('claude-code', 'session-1', { limit: 2, order: 'desc' })
      return null
    }
    render(<Consumer />)
    await waitFor(() => expect(latest?.loading).toBe(false))

    await act(async () => { await latest?.refreshTail() })
    // three of four shown, so there is still an older turn to load
    expect(latest?.pagination?.hasMore).toBe(true)

    await act(async () => { await latest?.loadMore() })

    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(urls[0]).toContain('order=desc')
    expect(urls[1]).toContain('offset=0')
    expect(urls[1]).toContain('order=desc')
    // the next page starts after the three shown turns, not at offset + limit
    expect(urls[2]).toContain('offset=3')
    expect(urls[2]).toContain('order=desc')
    expect(latest?.turns.map((turn) => turn.id).sort()).toEqual(['t1', 't2', 't3', 't4'])
  })
})

describe('AgentToolProvider', () => {
  it('keeps the same context value when its parent re-renders', () => {
    const values: unknown[] = []
    function Consumer() {
      values.push(useAgentTool())
      return null
    }
    let rerender: () => void = () => {}
    function Parent() {
      const [count, setCount] = useState(0)
      rerender = () => setCount(count + 1)
      return (
        <AgentToolProvider toolId="claude-code">
          <Consumer key={count} />
        </AgentToolProvider>
      )
    }

    render(<Parent />)
    act(() => rerender())

    expect(values).toHaveLength(2)
    expect(values[1]).toBe(values[0])
  })
})

describe('useSessionTurns refetch', () => {
  it('loads the first page again with a loading state, replacing the shown turns', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ turns: [turnFixture('turn-1', 0)], pagination: { total: 1, limit: 100, offset: 0, hasMore: false } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ turns: [turnFixture('turn-9', 0)], pagination: { total: 1, limit: 100, offset: 0, hasMore: false } }),
      })

    let latest: SessionTurnsHookResult | undefined
    function Consumer() {
      latest = useSessionTurns('claude-code', 'session-1', { limit: 100 })
      return null
    }
    render(<Consumer />)
    await waitFor(() => expect(latest?.turns).toHaveLength(1))

    act(() => latest?.refetch())
    expect(latest?.loading).toBe(true)

    await waitFor(() => expect(latest?.turns.map((turn) => turn.id)).toEqual(['turn-9']))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1][0])).toBe(String(fetchMock.mock.calls[0][0]))
  })
})

describe('useSessionDetail refresh', () => {
  it('refetches the session without a loading state', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => sessionFixture('session-1', 'claude-code', { startedAt: '2026-01-01T00:00:00.000Z' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...sessionFixture('session-1', 'claude-code', { startedAt: '2026-01-01T00:00:00.000Z' }), status: 'active' }) })

    let latest: ReturnType<typeof useSessionDetail> | undefined
    const loadingStates: boolean[] = []

    function Consumer() {
      latest = useSessionDetail('claude-code', 'session-1')
      loadingStates.push(latest.loading)
      return null
    }

    render(<Consumer />)
    await waitFor(() => expect(latest?.session?.status).toBe('idle'))
    const rendersBeforeRefresh = loadingStates.length

    act(() => latest?.refresh())

    await waitFor(() => expect(latest?.session?.status).toBe('active'))
    expect(loadingStates.slice(rendersBeforeRefresh)).not.toContain(true)
  })
})

describe('isSessionEvent', () => {
  it('keeps the events of one session and the reconnected event', () => {
    expect(isSessionEvent({ event: 'session_updated', data: { sessionId: 's1' } }, 's1')).toBe(true)
    expect(isSessionEvent({ event: 'session_updated', data: { sessionId: 's2' } }, 's1')).toBe(false)
    expect(isSessionEvent({ event: 'sync_complete', data: {} }, 's1')).toBe(false)
    expect(isSessionEvent({ event: 'reconnected', data: {} }, 's1')).toBe(true)
  })
})

describe('mergeTurns', () => {
  it('replaces turns with a known id and appends new ones in order', () => {
    const grown = { ...turnFixture('turn-2', 1), durationMs: 99 }
    const merged = mergeTurns(
      [turnFixture('turn-1', 0), turnFixture('turn-2', 1)],
      [grown, turnFixture('turn-3', 2)],
    )

    expect(merged.map((turn) => turn.id)).toEqual(['turn-1', 'turn-2', 'turn-3'])
    expect(merged[1].durationMs).toBe(99)
  })

  it('keeps the shown turns when the fetch is empty', () => {
    const shown = [turnFixture('turn-1', 0)]
    expect(mergeTurns(shown, [])).toEqual(shown)
  })
})

describe('useSessionTurns refreshTail', () => {
  it('fetches from the last shown turn and merges, keeping earlier turns', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          turns: [turnFixture('turn-1', 0), turnFixture('turn-2', 1)],
          pagination: { total: 2, limit: 100, offset: 0, hasMore: false },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          turns: [{ ...turnFixture('turn-2', 1), durationMs: 5 }, turnFixture('turn-3', 2)],
          pagination: { total: 3, limit: 100, offset: 1, hasMore: false },
        }),
      })

    let latest: SessionTurnsHookResult | undefined

    function Consumer() {
      latest = useSessionTurns('claude-code', 'session-1', { limit: 100 })
      return null
    }

    render(<Consumer />)
    await waitFor(() => expect(latest?.turns).toHaveLength(2))

    await act(async () => {
      await latest?.refreshTail()
    })

    const refreshUrl = String(fetchMock.mock.calls[1][0])
    expect(refreshUrl).toContain('/api/agent-tools/claude-code/sessions/session-1/turns?')
    expect(refreshUrl).toContain('offset=1')
    expect(latest?.turns.map((turn) => turn.id)).toEqual(['turn-1', 'turn-2', 'turn-3'])
    expect(latest?.turns[1].durationMs).toBe(5)
    expect(latest?.pagination?.total).toBe(3)
    expect(latest?.loading).toBe(false)
  })

  it('keeps the shown turns when the refresh fails', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          turns: [turnFixture('turn-1', 0)],
          pagination: { total: 1, limit: 100, offset: 0, hasMore: false },
        }),
      })
      .mockRejectedValueOnce(new Error('network down'))

    let latest: SessionTurnsHookResult | undefined

    function Consumer() {
      latest = useSessionTurns('claude-code', 'session-1', { limit: 100 })
      return null
    }

    render(<Consumer />)
    await waitFor(() => expect(latest?.turns).toHaveLength(1))

    await act(async () => {
      await latest?.refreshTail()
    })

    expect(latest?.turns.map((turn) => turn.id)).toEqual(['turn-1'])
    expect(latest?.error).toBeNull()
  })
})
