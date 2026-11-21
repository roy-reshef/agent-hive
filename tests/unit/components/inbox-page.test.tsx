// @vitest-environment jsdom

/**
 * Inbox page: the agents that need you, longest wait first, each a link to
 * its terminal; late waits marked; the times move without a reload; an empty
 * inbox says so.
 */

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const NOW = Date.parse('2026-11-21T12:00:00.000Z')
const feed = vi.hoisted(() => ({ agents: [] as unknown[], generatedAt: null as string | null, loading: false, error: null as string | null }))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
  useAllLiveAgents: () => feed,
}))

import { InboxPage, INBOX_TICK_MS } from '@/components/inbox/inbox-page'

const ago = (ms: number) => new Date(NOW - ms).toISOString()
const bash = { id: 't', name: 'Bash', family: 'Shell', input: 'npm test', status: 'pending', at: null }

describe('InboxPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    feed.generatedAt = new Date(NOW).toISOString()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    feed.agents = []
    feed.loading = false
    feed.error = null
    window.localStorage.clear()
  })

  it('lists the agents that need you, longest wait first, each linked to its terminal', () => {
    feed.agents = [
      { sessionId: 'q', name: 'backlog', project: '/w/backlog', profile: 'default', state: 'waiting', waitingReason: 'question', stateSince: ago(30_000), pane: { id: '%2', createdAt: null } },
      { sessionId: 'p', name: 'pest control', project: '/w/app', profile: 'personal', state: 'waiting', waitingReason: 'permission', stateSince: ago(12 * 60_000), currentTool: bash, pane: { id: '%1', createdAt: null } },
      { sessionId: 'w', name: 'busy', project: '/w/app', state: 'tool', stateSince: ago(5_000) },
      { sessionId: 'i', name: 'idle', project: '/w/app', state: 'waiting', waitingReason: 'interrupted', stateSince: ago(60_000) },
    ]
    render(<InboxPage />)
    const links = screen.getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      'PCpest controlapprove Bashnpm testapp · personal12 min',
      'BAbacklogasks you a questionbacklog · default30 s',
    ])
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/claude-code/sessions/p?terminal=1',
      '/claude-code/sessions/q?terminal=1',
    ])
    expect(links[0].classList.contains('is-late')).toBe(true)
    expect(links[1].classList.contains('is-late')).toBe(false)
    expect(screen.getByText('2 need you · 1 working')).toBeTruthy()
  })

  it('opens the session page of an agent that has no agenthive pane', () => {
    feed.agents = [{ sessionId: 'x', name: 'outside', project: '/w/x', state: 'waiting', waitingReason: 'question', stateSince: ago(1_000) }]
    render(<InboxPage />)
    expect(screen.getByRole('link').getAttribute('href')).toBe('/claude-code/sessions/x')
  })

  it('moves the wait times without a new snapshot', () => {
    feed.agents = [{ sessionId: 'q', name: 'backlog', project: '/w/b', state: 'waiting', waitingReason: 'question', stateSince: ago(30_000) }]
    render(<InboxPage />)
    expect(screen.getByText('30 s')).toBeTruthy()
    // 30 s + 60 s = 90 s, which shows as minutes.
    act(() => vi.advanceTimersByTime(4 * INBOX_TICK_MS))
    expect(screen.getByText('2 min')).toBeTruthy()
  })

  it('says so when nothing needs you', () => {
    feed.agents = [{ sessionId: 'w', name: 'busy', project: '/w/app', state: 'thinking', stateSince: ago(5_000) }]
    render(<InboxPage />)
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByText('Nothing needs you.')).toBeTruthy()
    expect(screen.getByText('1 agent works.')).toBeTruthy()
  })

  it('shows nothing while the first snapshot loads, and says when it failed', () => {
    feed.loading = true
    const { container } = render(<InboxPage />)
    expect(container.querySelector('.inbox-empty')).toBeNull()
    cleanup()
    feed.loading = false
    feed.error = 'Failed to load live agents'
    render(<InboxPage />)
    expect(screen.getByText('The live agents did not load.')).toBeTruthy()
  })
})
