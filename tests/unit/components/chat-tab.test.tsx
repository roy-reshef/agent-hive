// @vitest-environment jsdom

/**
 * Chat tab tests
 *
 * WHY: the tab is where you answer another agent without leaving your own
 * session. It must list every agent that waits for your answer, longest wait
 * first, leave out muted ones, and show the column only while one waits.
 */

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DialogView, LiveAgent } from '@/types/hive'

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
}))
vi.mock('@/components/hive/hive-page', () => ({ HiveLog: () => <div aria-label="Hive log" /> }))

import { ChatTab, waitText, waitingAgents } from '@/components/hive/chat-tab'
import { useHiveFeed } from '@/components/hive/hive-feed'

const dialog: DialogView = {
  kind: 'permission', text: 'Bash command\nnpm test', options: [{ key: '1', label: 'Yes' }], answerable: true, signature: '0123456789abcdef',
}

const agent = (over: Partial<LiveAgent>): LiveAgent => ({
  sessionId: 's1', project: '/work/app', name: 'machosh', turns: 1, startedAt: null, updatedAt: null,
  state: 'waiting', waitingReason: 'permission', stateSince: '2026-11-28T10:00:00.000Z', recentTools: [], skills: [],
  workers: 0, workerAgents: [], lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
  pane: { id: '%1', createdAt: null }, ...over,
})

describe('waitingAgents', () => {
  it('keeps the agents with a question or a permission prompt, longest wait first, and leaves out muted ones', () => {
    const agents = [
      agent({ sessionId: 'new', stateSince: '2026-11-28T10:05:00.000Z' }),
      agent({ sessionId: 'old', waitingReason: 'question', stateSince: '2026-11-28T10:01:00.000Z' }),
      agent({ sessionId: 'done', waitingReason: 'turn_done' }),
      agent({ sessionId: 'busy', state: 'tool', waitingReason: undefined }),
      agent({ sessionId: 'muted' }),
      agent({ sessionId: 'no-time', stateSince: null }),
    ]
    expect(waitingAgents(agents, { muted: 1 }).map((a) => a.sessionId)).toEqual(['old', 'new', 'no-time'])
  })
})

describe('waitText', () => {
  it('names the tool to approve, or the question', () => {
    expect(waitText({ waitingReason: 'permission', currentTool: { name: 'Bash' } as LiveAgent['currentTool'] })).toBe('approve Bash')
    expect(waitText({ waitingReason: 'permission' })).toBe('approve a tool')
    expect(waitText({ waitingReason: 'question' })).toBe('asks you a question')
  })
})

describe('ChatTab', () => {
  afterEach(() => {
    cleanup()
    useHiveFeed.setState({ agents: [] })
    window.localStorage.clear()
  })

  it('shows only the log while no agent waits for you', () => {
    useHiveFeed.setState({ agents: [agent({ state: 'tool', waitingReason: undefined })] })
    render(<ChatTab events={[]} onSelect={() => {}} />)
    expect(screen.queryByRole('region', { name: 'Waiting for you' })).toBeNull()
    expect(screen.getByLabelText('Hive log')).toBeTruthy()
  })

  it('shows each waiting agent with its dialog and a link to its terminal', () => {
    useHiveFeed.setState({ agents: [agent({ dialog })] })
    render(<ChatTab events={[]} onSelect={() => {}} />)
    const column = screen.getByRole('region', { name: 'Waiting for you' })
    expect(within(column).getByText('Waiting for you (1)')).toBeTruthy()
    const item = within(column).getByRole('article', { name: 'machosh: approve a tool' })
    expect(within(item).getByRole('button', { name: '1. Yes' })).toBeTruthy()
    expect(within(item).getByRole('link', { name: 'Open terminal' }).getAttribute('href')).toBe('/claude-code/sessions/s1?terminal=1')
  })

  it('puts up to 3 waiting agents side by side, and more in a new row', () => {
    const columns = (count: number) => {
      useHiveFeed.setState({ agents: Array.from({ length: count }, (_, i) => agent({ sessionId: `s${i}`, name: `agent ${i}` })) })
      const { unmount } = render(<ChatTab events={[]} onSelect={() => {}} />)
      const value = screen.getByRole('region', { name: 'Waiting for you' }).style.getPropertyValue('--waiting-columns')
      unmount()
      return value
    }
    expect(columns(1)).toBe('1')
    expect(columns(2)).toBe('2')
    expect(columns(5)).toBe('3')
  })

  it('says why it cannot answer an agent outside agenthive tmux, and links its session', () => {
    useHiveFeed.setState({ agents: [agent({ pane: undefined })] })
    render(<ChatTab events={[]} onSelect={() => {}} />)
    const item = screen.getByRole('article')
    expect(within(item).getByText(/outside agenthive tmux/)).toBeTruthy()
    expect(within(item).getByRole('link', { name: 'Open session' }).getAttribute('href')).toBe('/claude-code/sessions/s1')
    expect(within(item).queryByRole('button')).toBeNull()
  })
})
