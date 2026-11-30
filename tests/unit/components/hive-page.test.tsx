// @vitest-environment jsdom

/**
 * Hive page tests
 *
 * WHY: the HUD, log and card are what you read when the 3D scene is busy. The
 * scene needs WebGL, so it is mocked; these tests check the page around it.
 * The page renders with the shell's hive feed and bottom panel, as in the app.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'
import type { LiveAgent } from '@/types/hive'
import type { TerminalAvailability } from '@/types/terminal'

const live = vi.hoisted(() => ({ agents: [] as LiveAgent[], loading: false, error: null as string | null }))
const scene = vi.hoisted(() => ({ created: 0 }))

const plan = vi.hoisted(() => ({ profiles: [] as Array<{ usage: { fiveHour: { percent: number } | null } | null }> }))

// The bee card's terminal availability; null means "still checking", as on the first render.
const terminal = vi.hoisted(() => ({ availability: null as TerminalAvailability | null }))
vi.mock('@/components/terminal/terminal-toggle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/terminal/terminal-toggle')>()),
  useTerminalAvailability: () => terminal.availability,
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', definition: claudeDefinition, href: (route: string) => `/claude-code${route}` }),
  useLiveAgents: () => ({ ...live, generatedAt: null }),
  usePlanUsage: () => ({ profiles: plan.profiles, loading: false, error: null }),
  useProfiles: () => ({ profiles: [{ name: 'personal' }, { name: 'org' }], loading: false }),
  useHourlyTokens: () => ({ hourlyTokens: [], date: null, loading: false, error: null }),
  useDailyTokens: () => ({ dailyTokens: [], loading: false, error: null }),
  useOverviewAggregates: () => ({ aggregates: null, loading: true }),
  useTopModels: () => ({ models: [], loading: false, error: null }),
  useAttentionMetrics: () => ({ metrics: null, loading: false, error: null }),
  useTopProjects: () => ({ projects: [], loading: false, error: null }),
}))

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/claude-code/hive',
}))

vi.mock('@/components/hive/scene/hive-scene', () => ({
  createHiveScene: () => {
    scene.created += 1
    return { setReducedMotion: vi.fn(), setPaused: vi.fn(), dispose: vi.fn() }
  },
}))

import { fiveHourPercent, formatCount, HivePage } from '@/components/hive/hive-page'
import { sinceText } from '@/components/hive/hive-model'
import { HiveFeed, useHiveFeed } from '@/components/hive/hive-feed'
import { ShellPanel } from '@/components/shell/shell-panel'

/** The Hive page as the shell shows it: with the hive feed and the bottom panel. */
function HiveInShell() {
  const columnRef = useRef<HTMLDivElement>(null)
  return (
    <div ref={columnRef}>
      <HiveFeed />
      <HivePage />
      <ShellPanel containerRef={columnRef} />
    </div>
  )
}

const agent = (overrides: Partial<LiveAgent> = {}): LiveAgent => ({
  sessionId: 's1', project: '/work/agent-hive', name: 'add the hive', profile: 'personal', model: 'claude-opus-5-5',
  branch: 'main', turns: 4, startedAt: null, updatedAt: null, state: 'thinking', stateSince: null,
  recentTools: [{ id: 't1', name: 'mcp__datadog__q', family: 'MCP', server: 'datadog', input: 'q', status: 'success', at: null }],
  skills: ['loop'], workers: 1, contextTokens: 12_400, contextWindow: 200_000, lastCompactionAt: null, outputTokensLastMinute: 1500,
  backgroundJobs: 0, wakeAt: null, jobs: [],
  workerAgents: [{ sessionId: 'w1', name: 'find the flaky test', state: 'thinking', stateSince: null, recentTools: [] }],
  ...overrides,
})

describe('HivePage', () => {
  beforeEach(() => {
    // jsdom has no matchMedia; the page reads prefers-reduced-motion.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
        addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
      }),
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    push.mockClear()
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    window.localStorage.clear()
    terminal.availability = null
    live.agents = []
    live.loading = false
    live.error = null
    plan.profiles = []
  })

  it('shows the counters, the log and the flowers', async () => {
    plan.profiles = [{ usage: { fiveHour: { percent: 40 } } }, { usage: { fiveHour: { percent: 92 } } }]
    live.agents = [agent(), agent({ sessionId: 's2', project: '/work/machosh', name: 'handle RES-95', state: 'waiting', waitingReason: 'question', workers: 0, workerAgents: [], profile: 'org' })]
    render(<HiveInShell />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }))

    expect(screen.getByText('bees out').previousSibling?.textContent).toBe('2')
    expect(screen.getByText('need you').parentElement?.classList.contains('is-alert')).toBe(true)
    expect(screen.getByText('workers').previousSibling?.textContent).toBe('1')
    // The plan usage is in the app header, not in the Hive counters.
    expect(screen.queryByText('5h limit')).toBeNull()
    expect(screen.getByText('needs you: asked a question').previousSibling?.textContent).toBe('handle RES-95')
    expect(screen.getAllByText('datadog').length).toBeGreaterThan(0)
    // The legend: no Toolbox section, and no profile colors (the header profile picker shows them).
    const legend = screen.getByRole('complementary', { name: 'Hive legend' })
    expect(within(legend).queryByText('Toolbox')).toBeNull()
    expect(within(legend).queryByText('Profiles (bee colors)')).toBeNull()
    expect(screen.getByRole('button', { name: 'Legend' })).toBeTruthy()
    expect(scene.created).toBe(1)
  })

  it('opens the bee card from a log line, with a link to the replay', async () => {
    live.agents = [agent()]
    render(<HiveInShell />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }))
    fireEvent.click(screen.getByText('went live'))
    const card = screen.getByRole('dialog', { name: 'Bee add the hive' })
    expect(card.textContent).toContain('Projectagent-hive')
    expect(card.textContent).toContain('12.4k tokens of 200.0k (6%)')
    expect(card.textContent).toContain('find the flaky test')
    expect(card.textContent).toContain('loop')
    expect(screen.getByRole('link', { name: 'Open replay' }).getAttribute('href')).toBe('/claude-code/sessions/s1')
    expect((screen.getByRole('button', { name: 'Terminal' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says under the disabled Terminal button why the bee has no terminal', async () => {
    terminal.availability = { available: false, reason: 'not_in_tmux' }
    live.agents = [agent()]
    render(<HiveInShell />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }))
    fireEvent.click(screen.getByText('went live'))
    const card = screen.getByRole('dialog', { name: 'Bee add the hive' })
    expect((within(card).getByRole('button', { name: 'Terminal' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(card).getByText('Not in agenthive tmux')).toBeTruthy()
  })

  it('links Terminal to the session page with the terminal open, without a reason', async () => {
    terminal.availability = { available: true }
    live.agents = [agent()]
    render(<HiveInShell />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }))
    fireEvent.click(screen.getByText('went live'))
    const card = screen.getByRole('dialog', { name: 'Bee add the hive' })
    expect(within(card).getByRole('link', { name: 'Terminal' }).getAttribute('href')).toBe('/claude-code/sessions/s1?terminal=1')
    expect(within(card).queryByText('Not in agenthive tmux')).toBeNull()
  })

  it('closes the bee card when you leave the Hive, and keeps the log', async () => {
    live.agents = [agent()]
    render(<HiveInShell />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }))
    fireEvent.click(screen.getByText('went live'))
    expect(useHiveFeed.getState().selected).toBe('s1')
    expect(push).not.toHaveBeenCalled()
    cleanup()

    expect(useHiveFeed.getState().selected).toBeNull()
    expect(useHiveFeed.getState().model.events.map((e) => e.text)).toContain('went live')
  })

  it('opens on the Token usage tab, with the unread "needs you" count on Chat', async () => {
    live.agents = [agent({ state: 'waiting', waitingReason: 'question' })]
    render(<HiveInShell />)
    await act(async () => {})

    expect(screen.getByRole('tab', { name: 'Token usage' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('No token usage recorded today.')).toBeTruthy()
    expect(screen.getByLabelText('Hive log').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true)
    expect(screen.getByRole('tab', { name: 'Models & projects' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /Chat/ }).textContent).toBe('Chat1')
  })

  it('says all bees are home when no session is live', async () => {
    render(<HiveInShell />)
    await act(async () => {})
    expect(screen.getByRole('status').textContent).toContain('All bees are home.')
  })
})

describe('formatCount and sinceText', () => {
  it('formats counts compactly', () => {
    expect(formatCount(950)).toBe('950')
    expect(formatCount(12_400)).toBe('12.4k')
    expect(formatCount(3_100_000)).toBe('3.1M')
  })

  it('says how long ago in seconds, minutes or hours', () => {
    const now = Date.parse('2026-11-11T12:00:00Z')
    expect(sinceText('2026-11-11T11:59:15Z', now)).toBe('45 s')
    expect(sinceText('2026-11-11T11:57:00Z', now)).toBe('3 min')
    expect(sinceText('2026-11-11T10:00:00Z', now)).toBe('2 h')
    expect(sinceText(null, now)).toBe('')
  })
})

describe('fiveHourPercent', () => {
  it('takes the highest 5-hour usage, or null without data', () => {
    expect(fiveHourPercent([{ usage: { fiveHour: { percent: 12 } } }, { usage: null }, { usage: { fiveHour: { percent: 55 } } }])).toBe(55)
    expect(fiveHourPercent([{ usage: { fiveHour: null } }])).toBeNull()
    expect(fiveHourPercent([])).toBeNull()
  })
})
