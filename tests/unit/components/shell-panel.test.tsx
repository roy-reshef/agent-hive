// @vitest-environment jsdom

/**
 * Shell panel tests
 *
 * WHY: the bottom panel shows on every page, and the nav button must open
 * and close it. The agents that need you are in the Message center, not here.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', definition: claudeDefinition, href: (route: string) => `/claude-code${route}` }),
  useHourlyTokens: () => ({ hourlyTokens: [], date: null, loading: false, error: null }),
  useDailyTokens: () => ({ dailyTokens: [], loading: false, error: null }),
  useOverviewAggregates: () => ({ aggregates: null, loading: true }),
  useTopModels: () => ({ models: [], loading: false, error: null }),
  useAttentionMetrics: () => ({ metrics: null, loading: false, error: null }),
  useTopProjects: () => ({ projects: [], loading: false, error: null }),
}))

import { PanelToggle, ShellPanel } from '@/components/shell/shell-panel'
import { useHiveFeed } from '@/components/hive/hive-feed'
import type { LiveAgent } from '@/types/hive'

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
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    window.localStorage.clear()
  })

  it('has no Chat tab: the agents that need you are in the Message center', () => {
    render(<Shell />)
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Token usage', 'Models & projects', 'Metrics', 'Jobs', 'Reminders'])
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

  it('shows no count on the nav button, also while an agent waits for you', () => {
    const agent: LiveAgent = {
      sessionId: 'a', project: '/work/app', name: 'a', turns: 1, startedAt: null, updatedAt: null,
      state: 'waiting', waitingReason: 'question', stateSince: null, recentTools: [], skills: [], workers: 0, workerAgents: [],
      lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
    }
    useHiveFeed.setState({ agents: [agent] })
    render(<Shell />)
    const button = screen.getByRole('button', { name: 'Bottom panel' })
    fireEvent.click(button)
    expect(button.querySelector('.sidebar-nav-badge')).toBeNull()
    expect(button.getAttribute('title')).toBe('Show the bottom panel')
  })
})
