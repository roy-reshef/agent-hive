// @vitest-environment jsdom

/**
 * Shell panel tests
 *
 * WHY: the bottom panel shows on every page. A chat line opens the bee card
 * on the Hive and the session page elsewhere, and the nav button must open
 * and close the panel.
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'

const push = vi.fn()
const nav = vi.hoisted(() => ({ pathname: '/claude-code/sessions' }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => nav.pathname,
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', definition: claudeDefinition, href: (route: string) => `/claude-code${route}` }),
  useHourlyTokens: () => ({ hourlyTokens: [], date: null, loading: false, error: null }),
  useDailyTokens: () => ({ dailyTokens: [], loading: false, error: null }),
  useOverviewAggregates: () => ({ aggregates: null, loading: true }),
  useTopModels: () => ({ models: [], loading: false, error: null }),
  useAttentionMetrics: () => ({ metrics: null, loading: false, error: null }),
  useTopProjects: () => ({ projects: [], loading: false, error: null }),
}))

import { chatLineHref, PanelToggle, ShellPanel } from '@/components/shell/shell-panel'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { createHiveModel, type HiveEvent } from '@/components/hive/hive-model'
import type { LiveAgent } from '@/types/hive'

describe('chatLineHref', () => {
  it('selects the bee on the Hive and opens the session page elsewhere', () => {
    expect(chatLineHref('/claude-code/hive', '/claude-code/hive', '/claude-code/sessions/s1')).toBeNull()
    expect(chatLineHref('/claude-code/hive/x', '/claude-code/hive', '/claude-code/sessions/s1')).toBeNull()
    expect(chatLineHref('/claude-code/sessions', '/claude-code/hive', '/claude-code/sessions/s1')).toBe('/claude-code/sessions/s1')
    expect(chatLineHref('/claude-code/hivemind', '/claude-code/hive', '/claude-code/sessions/s1')).toBe('/claude-code/sessions/s1')
  })
})

const line: HiveEvent = { id: 1, at: 0, sessionId: 'a b', who: 'bee', kind: 'live', text: 'went live' }

/** The panel and its nav button, as the shell shows them. */
function Shell() {
  const columnRef = useRef<HTMLDivElement>(null)
  return (
    <div ref={columnRef}>
      <PanelToggle />
      <ShellPanel containerRef={columnRef} />
    </div>
  )
}

describe('ShellPanel', () => {
  afterEach(() => {
    cleanup()
    push.mockClear()
    nav.pathname = '/claude-code/sessions'
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    window.localStorage.clear()
  })

  it('opens the session page from a chat line outside the Hive', () => {
    useHiveFeed.setState({ model: { ...createHiveModel(), events: [line] } })
    render(<Shell />)
    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }))
    fireEvent.click(screen.getByText('went live'))
    expect(push).toHaveBeenCalledWith('/claude-code/sessions/a%20b')
    expect(useHiveFeed.getState().selected).toBeNull()
  })

  it('selects the bee from a chat line on the Hive', () => {
    nav.pathname = '/claude-code/hive'
    useHiveFeed.setState({ model: { ...createHiveModel(), events: [line] } })
    render(<Shell />)
    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }))
    fireEvent.click(screen.getByText('went live'))
    expect(useHiveFeed.getState().selected).toBe('a b')
    expect(push).not.toHaveBeenCalled()
  })

  it('closes and opens the panel from the nav button', () => {
    render(<Shell />)
    const panel = () => screen.getByText('No token usage recorded today.').closest('section')
    expect(panel()?.hasAttribute('hidden')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Bottom panel' }))
    expect(panel()?.hasAttribute('hidden')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Bottom panel' }))
    expect(panel()?.hasAttribute('hidden')).toBe(false)
  })

  it('counts the agents that wait for your answer on the nav button while the panel is closed', () => {
    const agent = (sessionId: string, waitingReason: LiveAgent['waitingReason']): LiveAgent => ({
      sessionId, project: '/work/app', name: sessionId, turns: 1, startedAt: null, updatedAt: null,
      state: 'waiting', waitingReason, stateSince: null, recentTools: [], skills: [], workers: 0, workerAgents: [],
      lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
    })
    useHiveFeed.setState({ agents: [agent('a', 'permission'), agent('b', 'question'), agent('c', 'turn_done')] })
    render(<Shell />)
    const button = screen.getByRole('button', { name: 'Bottom panel' })
    expect(button.querySelector('.sidebar-nav-badge')).toBeNull()

    fireEvent.click(button)
    expect(within(button).getByText('2')).toBeTruthy()
    expect(button.getAttribute('title')).toBe('Show the bottom panel: 2 agents wait for your answer')

    fireEvent.click(button)
    expect(button.querySelector('.sidebar-nav-badge')).toBeNull()
    expect(button.getAttribute('title')).toBe('Hide the bottom panel')
  })
})
