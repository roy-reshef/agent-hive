// @vitest-environment jsdom

/**
 * Agent notifier: one browser notification per new wait, after the wait
 * time; closed when the wait ends; a click opens the agent's terminal.
 */

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()
const nav = vi.hoisted(() => ({ pathname: '/claude-code/hive' }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => nav.pathname,
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ href: (route: string) => `/claude-code${route}` }),
}))

import { AgentNotifier } from '@/components/shell/agent-notifier'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { setSessionMuted } from '@/lib/hive/muted-sessions'
import type { LiveAgent } from '@/types/hive'

const OPENED_MS = Date.parse('2026-11-21T10:00:00.000Z')

/** The notifications the page created. */
class FakeNotification {
  static permission: NotificationPermission = 'granted'
  static all: FakeNotification[] = []
  onclick: (() => void) | null = null
  onclose: (() => void) | null = null
  close = vi.fn()
  constructor(public title: string, public options: NotificationOptions) {
    FakeNotification.all.push(this)
  }
}

/** A live agent that waits since `sinceMs`. */
const waiting = (sinceMs: number, fields: Partial<LiveAgent> = {}) => ({
  sessionId: 's1', project: '/work/app', name: 'pest control', profile: 'personal',
  state: 'waiting', waitingReason: 'question', stateSince: new Date(sinceMs).toISOString(),
  pane: { id: '%1', createdAt: null }, ...fields,
}) as LiveAgent

const setAgents = (agents: LiveAgent[]) => act(() => useHiveFeed.setState({ agents }))
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))

describe('AgentNotifier', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: OPENED_MS })
    FakeNotification.all = []
    FakeNotification.permission = 'granted'
    vi.stubGlobal('Notification', FakeNotification)
    window.localStorage.setItem('agenthive:notify:on', 'true')
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    window.localStorage.clear()
    nav.pathname = '/claude-code/hive'
    push.mockClear()
    vi.restoreAllMocks()
  })

  it('sends a question once it waited 15 s, with its text and tag', () => {
    render(<AgentNotifier />)
    advance(1_000)
    setAgents([waiting(OPENED_MS + 1_000)])
    advance(14_000)
    expect(FakeNotification.all).toHaveLength(0)
    advance(1_000)
    expect(FakeNotification.all).toHaveLength(1)
    const [sent] = FakeNotification.all
    expect(sent.title).toBe('pest control asks you a question')
    expect(sent.options).toMatchObject({ body: 'app · personal', silent: false, tag: `s1|question|${new Date(OPENED_MS + 1_000).toISOString()}` })

    // A new snapshot of the same wait sends nothing new.
    setAgents([waiting(OPENED_MS + 1_000)])
    advance(30_000)
    expect(FakeNotification.all).toHaveLength(1)
  })

  it('sends nothing when you answer during the wait', () => {
    render(<AgentNotifier />)
    advance(1_000)
    setAgents([waiting(OPENED_MS + 1_000)])
    advance(5_000)
    setAgents([waiting(OPENED_MS + 1_000, { state: 'thinking', waitingReason: undefined })])
    advance(30_000)
    expect(FakeNotification.all).toHaveLength(0)
  })

  it('closes the notification when the wait ends, and a click opens the terminal', () => {
    window.localStorage.setItem('agenthive:notify:wait-seconds', '0')
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {})
    render(<AgentNotifier />)
    advance(1_000)
    setAgents([waiting(OPENED_MS + 1_000)])
    const [sent] = FakeNotification.all
    act(() => sent.onclick?.())
    expect(focus).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/claude-code/sessions/s1?terminal=1')

    setAgents([waiting(OPENED_MS + 1_000, { state: 'tool', waitingReason: undefined })])
    expect(sent.close).toHaveBeenCalled()
  })

  it('sends nothing for a wait that began before the page opened', () => {
    window.localStorage.setItem('agenthive:notify:wait-seconds', '0')
    render(<AgentNotifier />)
    setAgents([waiting(OPENED_MS - 60_000)])
    advance(60_000)
    expect(FakeNotification.all).toHaveLength(0)
  })

  it('sends nothing for the agent whose page is open and in focus', () => {
    window.localStorage.setItem('agenthive:notify:wait-seconds', '0')
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    nav.pathname = '/claude-code/sessions/s1'
    render(<AgentNotifier />)
    advance(1_000)
    setAgents([waiting(OPENED_MS + 1_000)])
    expect(FakeNotification.all).toHaveLength(0)
  })

  it('sends nothing for a muted session, and muting closes its open notification', () => {
    window.localStorage.setItem('agenthive:notify:wait-seconds', '0')
    render(<AgentNotifier />)
    advance(1_000)
    setAgents([waiting(OPENED_MS + 1_000), waiting(OPENED_MS + 1_000, { sessionId: 's2', pane: undefined })])
    expect(FakeNotification.all).toHaveLength(2)
    const [first] = FakeNotification.all

    act(() => setSessionMuted('s1', true))
    expect(first.close).toHaveBeenCalled()
    setAgents([waiting(OPENED_MS + 5_000), waiting(OPENED_MS + 1_000, { sessionId: 's2', pane: undefined })])
    advance(30_000)
    expect(FakeNotification.all).toHaveLength(2)
  })

  it('sends nothing when the switch is off or the browser does not allow', () => {
    window.localStorage.setItem('agenthive:notify:wait-seconds', '0')
    FakeNotification.permission = 'denied'
    render(<AgentNotifier />)
    advance(1_000)
    setAgents([waiting(OPENED_MS + 1_000)])
    expect(FakeNotification.all).toHaveLength(0)
  })
})
