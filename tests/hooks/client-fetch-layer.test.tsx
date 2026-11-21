// @vitest-environment jsdom

/**
 * Tests for the client fetch layer: toolUrl, the size-limited cache, the
 * shared poll, the debounced value and the stale-response guard of the
 * session list.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'

import { clearToolApiCacheForTests, fetchToolApi, setLimited, toolUrl } from '@/lib/agent-tools/client/api'
import { clearPollsForTests, joinPoll, startPoll, usePolledToolApi, type PolledState } from '@/lib/agent-tools/client/polling'
import { SESSION_REFRESH_EVENT } from '@/lib/agent-tools/client/live-updates'
import { useToolSessions } from '@/lib/agent-tools/client/session-hooks'
import { useDebouncedValue } from '@/lib/use-debounced-value'

const fetchMock = vi.fn()

beforeEach(() => {
  clearToolApiCacheForTests()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  clearPollsForTests()
  clearToolApiCacheForTests()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function ok(body: unknown) {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) }
}

describe('toolUrl', () => {
  it('builds the BFF route of a tool, with an optional query', () => {
    expect(toolUrl('claude-code', '/sessions')).toBe('/api/agent-tools/claude-code/sessions')
    expect(toolUrl('claude-code', '/dirs', { path: '~/dev web' })).toBe('/api/agent-tools/claude-code/dirs?path=%7E%2Fdev+web')
  })

  it('keeps the trailing ? for an empty query, as the data hooks always sent', () => {
    expect(toolUrl('claude-code', '/live-agents', {})).toBe('/api/agent-tools/claude-code/live-agents?')
  })
})

describe('fetchToolApi', () => {
  it('passes fetch options through when given', async () => {
    fetchMock.mockResolvedValue(ok({ available: true }))
    const controller = new AbortController()
    await fetchToolApi('claude-code', '/agents', undefined, { cache: 'no-store', signal: controller.signal })
    expect(fetchMock).toHaveBeenCalledWith('/api/agent-tools/claude-code/agents', { cache: 'no-store', signal: controller.signal })
  })

  it('calls fetch with the URL alone when no options are given', async () => {
    fetchMock.mockResolvedValue(ok({}))
    await fetchToolApi('claude-code', '/health')
    expect(fetchMock.mock.calls[0]).toEqual(['/api/agent-tools/claude-code/health'])
  })
})

describe('setLimited', () => {
  it('drops the oldest entries above the limit', () => {
    const map = new Map<string, number>()
    for (const [i, key] of ['a', 'b', 'c', 'd'].entries()) setLimited(map, key, i, 3)
    expect([...map.keys()]).toEqual(['b', 'c', 'd'])
  })

  it('moves a key that is set again to the newest place', () => {
    const map = new Map<string, number>([['a', 1], ['b', 2]])
    setLimited(map, 'a', 3, 2)
    setLimited(map, 'c', 4, 2)
    expect([...map.entries()]).toEqual([['a', 3], ['c', 4]])
  })
})

describe('startPoll', () => {
  it('reads at once, then again an interval after each answer', async () => {
    vi.useFakeTimers()
    const read = vi.fn(async () => 1)
    const states: PolledState<number>[] = []
    const stop = startPoll(read, { intervalMs: 1000, fallbackError: 'x' }, (state) => states.push(state))

    await act(async () => { await Promise.resolve() })
    expect(read).toHaveBeenCalledTimes(1)
    expect(states.at(-1)).toEqual({ data: 1, loading: false, error: null })

    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(read).toHaveBeenCalledTimes(2)
    stop()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('keeps the last data on a failed read and stops when keepPolling says no', async () => {
    vi.useFakeTimers()
    const read = vi.fn<(signal: AbortSignal) => Promise<{ ready: boolean }>>()
      .mockResolvedValueOnce({ ready: false })
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ ready: true })
    const states: PolledState<{ ready: boolean }>[] = []
    startPoll(read, { intervalMs: 100, fallbackError: 'x', keepPolling: (d) => !d.ready }, (s) => states.push(s))

    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(read).toHaveBeenCalledTimes(3)
    expect(states[1]).toEqual({ data: { ready: false }, loading: false, error: 'down' })
    expect(states.at(-1)?.data).toEqual({ ready: true })
  })

  it('reads again on the refresh event when asked to, and aborts the older read', async () => {
    const signals: AbortSignal[] = []
    const read = vi.fn((signal: AbortSignal) => {
      signals.push(signal)
      return new Promise<number>(() => {})
    })
    const stop = startPoll(read, { intervalMs: 1000, fallbackError: 'x', refreshOnEvent: true }, () => {})
    window.dispatchEvent(new Event(SESSION_REFRESH_EVENT))
    expect(read).toHaveBeenCalledTimes(2)
    expect(signals[0].aborted).toBe(true)
    stop()
    expect(signals[1].aborted).toBe(true)
  })
})

describe('joinPoll', () => {
  it('runs one poll per key for many listeners, and stops it when the last one leaves', () => {
    const stop = vi.fn()
    const start = vi.fn(() => stop)
    const leaveA = joinPoll('k', start, () => {})
    const leaveB = joinPoll('k', start, () => {})
    expect(start).toHaveBeenCalledTimes(1)
    leaveA()
    expect(stop).not.toHaveBeenCalled()
    leaveB()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('gives a new listener the state the poll already has', () => {
    let publish: (state: PolledState<unknown>) => void = () => {}
    joinPoll('k2', (p) => { publish = p; return () => {} }, () => {})
    publish({ data: 5, loading: false, error: null })
    const late = vi.fn()
    joinPoll('k2', () => () => {}, late)
    expect(late).toHaveBeenCalledWith({ data: 5, loading: false, error: null })
  })
})

describe('usePolledToolApi', () => {
  it('shares one request between two components on the same URL', async () => {
    fetchMock.mockResolvedValue(ok({ profiles: [] }))
    const options = { intervalMs: 60_000, fallbackError: 'x' }
    const seen: Array<PolledState<unknown>> = []
    function Consumer() {
      seen.push(usePolledToolApi('claude-code', '/plan-usage', {}, options))
      return null
    }
    render(<><Consumer /><Consumer /></>)
    await waitFor(() => expect(seen.at(-1)?.data).toEqual({ profiles: [] }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/agent-tools/claude-code/plan-usage?')
  })
})

describe('useDebouncedValue', () => {
  it('returns the first value at once and a new value only after the pause', () => {
    vi.useFakeTimers()
    let latest = ''
    function Probe({ value }: { value: string }) {
      latest = useDebouncedValue(value, 300)
      return null
    }
    const { rerender } = render(<Probe value="a" />)
    expect(latest).toBe('a')
    rerender(<Probe value="ab" />)
    act(() => { vi.advanceTimersByTime(299) })
    expect(latest).toBe('a')
    act(() => { vi.advanceTimersByTime(1) })
    expect(latest).toBe('ab')
  })
})

describe('useToolSessions stale responses', () => {
  it('ignores the answer of an older query that arrives after the newer one', async () => {
    let resolveOld: (value: unknown) => void = () => {}
    fetchMock.mockImplementation((url: string) => {
      if (url.includes('q=old')) return new Promise((resolve) => { resolveOld = resolve })
      return Promise.resolve(ok({ sessions: [{ id: 'new' }], pagination: { total: 1, limit: 100, offset: 0, hasMore: false } }))
    })

    let latest: ReturnType<typeof useToolSessions> | undefined
    function Consumer({ q }: { q: string }) {
      latest = useToolSessions('claude-code', { q })
      return null
    }
    const { rerender } = render(<Consumer q="old" />)
    rerender(<Consumer q="new" />)
    await waitFor(() => expect(latest?.sessions.map((s) => s.id)).toEqual(['new']))

    await act(async () => {
      resolveOld(ok({ sessions: [{ id: 'old' }], pagination: { total: 1, limit: 100, offset: 0, hasMore: false } }))
      await Promise.resolve()
    })
    expect(latest?.sessions.map((s) => s.id)).toEqual(['new'])
    expect(latest?.loading).toBe(false)
  })
})
