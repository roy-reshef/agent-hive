// @vitest-environment jsdom

/**
 * Hive feed tests
 *
 * WHY: the feed is the one reader of /live-agents for the nav, the Hive and
 * the Chat tab. A snapshot must go into the model once, the flowers must keep
 * their order, and the model must advance on its own timer.
 */

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LiveAgent, LiveTool } from '@/types/hive'

const live = vi.hoisted(() => ({
  agents: [] as LiveAgent[],
  generatedAt: null as string | null,
  loading: false,
  error: null as string | null,
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code' }),
  useLiveAgents: () => ({ ...live }),
}))

import { addServers, HIVE_TICK_MS, HUD_CLOCK_MS, HiveFeed, nextHudNow, useHiveFeed } from '@/components/hive/hive-feed'

const tool = (server?: string): LiveTool => ({
  id: `t-${server ?? 'none'}`, name: 'Read', family: server ? 'MCP' : 'Read', server, input: '', status: 'success', at: null,
})

const agent = (sessionId: string, servers: Array<string | undefined> = []): LiveAgent => ({
  sessionId, project: '/work/agent-hive', name: `bee ${sessionId}`, profile: 'personal', model: 'claude-opus-5-5',
  branch: 'main', turns: 1, startedAt: null, updatedAt: null, state: 'thinking', stateSince: null,
  recentTools: servers.map(tool), skills: [], workers: 0, contextTokens: undefined, contextWindow: undefined,
  lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [], workerAgents: [],
})

describe('nextHudNow', () => {
  it('follows a model change at once, else at most once a second', () => {
    expect(nextHudNow(1_000, 1_250, true)).toBe(1_250)
    expect(nextHudNow(1_000, 1_250, false)).toBe(1_000)
    expect(nextHudNow(1_000, 1_999, false)).toBe(1_000)
    expect(nextHudNow(1_000, 2_000, false)).toBe(2_000)
  })
})

describe('addServers', () => {
  it('adds new servers at the end, in first-use order, once each', () => {
    const agents = [agent('a', ['datadog', undefined, 'linear']), agent('b', ['linear', 'github'])]
    expect(addServers(['github'], agents)).toEqual(['github', 'datadog', 'linear'])
  })

  it('returns the same array when no server is new', () => {
    const servers = ['datadog']
    expect(addServers(servers, [agent('a', ['datadog', undefined])])).toBe(servers)
  })
})

describe('HiveFeed', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    live.agents = []
    live.generatedAt = null
    live.loading = false
    live.error = null
  })

  it('puts each snapshot into the store and the model, with its flowers', () => {
    live.agents = [agent('a', ['datadog'])]
    live.generatedAt = '2026-11-17T10:00:00.000Z'
    render(<HiveFeed />)

    const state = useHiveFeed.getState()
    expect(state.agents.map((a) => a.sessionId)).toEqual(['a'])
    expect(state.generatedAt).toBe('2026-11-17T10:00:00.000Z')
    expect([...state.model.bees.keys()]).toEqual(['a'])
    expect(state.model.events.map((e) => e.text)).toContain('went live')
    expect(state.servers).toEqual(['datadog'])
    expect(state.now).toBeGreaterThan(0)
  })

  it('does not apply the same snapshot again when only the error changes', () => {
    live.agents = [agent('a')]
    const { rerender } = render(<HiveFeed />)
    const events = useHiveFeed.getState().model.events

    live.error = 'Failed to load live agents'
    rerender(<HiveFeed />)
    expect(useHiveFeed.getState().error).toBe('Failed to load live agents')
    expect(useHiveFeed.getState().model.events).toBe(events)
  })

  it('advances the model time on its timer', () => {
    vi.useFakeTimers()
    render(<HiveFeed />)
    const before = useHiveFeed.getState().now

    act(() => { vi.advanceTimersByTime(HIVE_TICK_MS) })
    expect(useHiveFeed.getState().now).toBeGreaterThanOrEqual(before + HIVE_TICK_MS)
  })

  it('moves the HUD time once a second while the model stays the same', () => {
    vi.useFakeTimers()
    render(<HiveFeed />)
    const start = useHiveFeed.getState().hudNow

    act(() => { vi.advanceTimersByTime(HIVE_TICK_MS) })
    expect(useHiveFeed.getState().hudNow).toBe(start)
    act(() => { vi.advanceTimersByTime(HUD_CLOCK_MS) })
    expect(useHiveFeed.getState().hudNow).toBeGreaterThanOrEqual(start + HUD_CLOCK_MS)
  })

  it('keeps the model when it unmounts, so the log lasts while you change pages', () => {
    live.agents = [agent('a')]
    render(<HiveFeed />)
    cleanup()
    expect(useHiveFeed.getState().model.events.length).toBeGreaterThan(0)
  })
})
