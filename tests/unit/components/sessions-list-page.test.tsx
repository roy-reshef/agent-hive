// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SESSIONS_PERIOD_STORAGE_KEY, SessionsListPage } from '@/components/sessions/sessions-list-page'
import { useProfileStore } from '@/stores/profile-store'
import type { TraceSession } from '@/types/trace'

const push = vi.fn()

const search = vi.hoisted(() => ({ value: '' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(search.value),
}))

const hookMocks = vi.hoisted(() => ({
  useAgentTool: vi.fn(() => ({ toolId: 'claude-code', href: (p: string) => `/claude-code${p}` })),
  useToolSessions: vi.fn(),
  useProfiles: vi.fn(() => ({ profiles: [] as unknown[], loading: false })),
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  ...hookMocks,
}))

/** Build a session with sane defaults; each test overrides only what it checks. */
function session(over: Partial<TraceSession> & { id: string }): TraceSession {
  return {
    source: 'claude-code',
    project: '/home/u/dev/agent-hive',
    startedAt: '2026-11-01T10:00:00Z',
    endedAt: null,
    updatedAt: new Date().toISOString(),
    status: 'idle',
    metrics: {
      messageCount: 4,
      userMessageCount: 2,
      inputTokens: 1500,
      outputTokens: 300,
      totalTokens: 1800,
      hasToolCalls: true,
      parserMalformedLines: 0,
      isTruncated: false,
    },
    turns: [],
    ...over,
  }
}

/** Make useToolSessions return these sessions, as a loaded page. */
function withSessions(sessions: TraceSession[]) {
  hookMocks.useToolSessions.mockReturnValue({
    sessions,
    pagination: { total: sessions.length, hasMore: false, offset: 0, limit: 100 },
    loading: false,
    error: null,
    indexing: false,
    refetch: vi.fn(),
    isLoadingMore: false,
    loadMore: vi.fn(),
  })
}

describe('SessionsListPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProfileStore.setState({ profile: null })
    // The period is saved in localStorage: start each test on Today.
    window.localStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('shows sentence-case column headers and no provider column', () => {
    withSessions([session({ id: 's1' })])
    const { container } = render(<SessionsListPage />)

    const headers = Array.from(container.querySelectorAll('.sl-thead .sl-th')).map((el) => el.textContent)
    expect(headers).toEqual(['Session', 'Status', 'Project', 'Model', 'Turns', 'Tools', 'In / out', 'Cache read / write', 'Duration', 'Cost', 'Updated'])
    expect(screen.queryByText('CLAUDE')).toBeNull()
    expect(screen.queryByText('Claude Code')).toBeNull()
  })

  // WHY no tokens or cost: a period's tokens and cost are in the Token usage tab.
  // WHY no turns: row turns are whole sessions, so their sum is not the period's turns.
  it('counts only sessions in the subline, without turns, tokens or cost', () => {
    withSessions([
      session({ id: 's1', totalTurns: 10, metrics: { ...session({ id: 'x' }).metrics, totalTokens: 1_200_000_000 } }),
      session({ id: 's2', totalTurns: 20, metrics: { ...session({ id: 'x' }).metrics, totalTokens: 600_000_000 } }),
    ])
    const { container } = render(<SessionsListPage />)

    expect(container.querySelector('.sl-subline')?.textContent).toBe('2 sessions')
    // In / out cell of a row: 1500 input, 300 output tokens.
    expect(screen.getAllByText('1.5K / 300')).toHaveLength(2)
  })

  // WHY: most of the cost of a long session is cache reads; without them the cost looked wrong.
  it('shows the cache tokens of a row and splits its cost in the hover text', () => {
    withSessions([session({
      id: 's1',
      metrics: { ...session({ id: 'x' }).metrics, cacheReadTokens: 1_656_676_837, cacheWriteTokens: 16_732_301 },
      estimatedCost: 509.66,
      estimatedCostParts: { input: 0.04, output: 94.62, cacheRead: 331.34, cacheWrite: 83.66 },
    })])
    render(<SessionsListPage />)

    expect(screen.getAllByText('1.7B / 16.7M')).toHaveLength(1)
    expect(screen.getByText('$509.66').getAttribute('title')).toContain('Cache read: $331.34')
  })

  // WHY: the list has its own period control, no date boxes, and keeps the
  // period when you open a session and come back.
  it('asks ingest for the sessions of the page period and saves the period', () => {
    withSessions([session({ id: 's1' })])
    const { container } = render(<SessionsListPage />)

    expect(hookMocks.useToolSessions.mock.lastCall?.[1]).toMatchObject({ window: 'today' })
    fireEvent.click(within(screen.getByRole('group', { name: 'Live or period' })).getByRole('button', { name: '30D' }))
    expect(hookMocks.useToolSessions.mock.lastCall?.[1]).toMatchObject({ window: '30d' })
    expect(window.localStorage.getItem(SESSIONS_PERIOD_STORAGE_KEY)).toBe('30d')
    expect(container.querySelector('input[type="date"]')).toBeNull()
  })

  it('opens the Live list when the URL says ?scope=live', () => {
    search.value = 'scope=live'
    withSessions([session({ id: 'live', status: 'active' })])
    render(<SessionsListPage />)
    search.value = ''

    expect(screen.getByRole('button', { name: 'Live' }).getAttribute('aria-pressed')).toBe('true')
    expect(hookMocks.useToolSessions.mock.lastCall?.[1]).toMatchObject({ status: 'active' })
  })

  it('shows a one-row legend of the status colours and chips above the table', () => {
    withSessions([session({ id: 's1' })])
    const { container } = render(<SessionsListPage />)

    const legend = screen.getByLabelText('Legend')
    expect(legend.classList.contains('legend')).toBe(true)
    for (const text of ['Live', 'Idle', 'Error', 'Compacted', 'tool calls', 'subagents']) {
      expect(legend.textContent).toContain(text)
    }
    expect(legend.textContent).not.toContain('project')
    // the legend sits before the table card
    expect(legend.nextElementSibling).toBe(container.querySelector('.sl-table-card'))
  })

  it('shows the project as a plain chip, without a colour dot', () => {
    withSessions([session({ id: 's1' })])
    const { container } = render(<SessionsListPage />)

    const chip = container.querySelector('.sl-row .sl-project')
    expect(chip?.querySelector('.dot')).toBeNull()
    expect(chip?.getAttribute('style')).toBeNull()
  })

  it('labels each status in sentence case and pulses only Live', () => {
    withSessions([
      session({ id: 'live', status: 'active' }),
      session({ id: 'idle' }),
      session({ id: 'trunc', metrics: { ...session({ id: 'x' }).metrics, isTruncated: true } }),
      session({ id: 'err', status: 'error' }),
    ])
    const { container } = render(<SessionsListPage />)

    const pills = Array.from(container.querySelectorAll('.sl-row .status-pill'))
    expect(pills.map((p) => p.textContent)).toEqual(['Live', 'Idle', 'Idle', 'Error'])
    expect(pills.map((p) => p.classList.contains('is-pulsing'))).toEqual([true, false, false, false])
    // compaction is a chip next to the status, not a status
    expect(container.querySelectorAll('.sl-row .sl-compacted')).toHaveLength(1)
  })

  it('toggles sort order from the header and shows the arrow only on the sorted column', () => {
    withSessions([session({ id: 's1' })])
    render(<SessionsListPage />)

    const updated = screen.getByRole('button', { name: 'Updated' })
    const turns = screen.getByRole('button', { name: 'Turns' })
    expect(updated.querySelector('svg')).not.toBeNull()
    expect(turns.querySelector('svg')).toBeNull()

    fireEvent.click(turns)
    expect(hookMocks.useToolSessions).toHaveBeenLastCalledWith('claude-code', expect.objectContaining({ sort: 'turns', order: 'desc', limit: '1000' }))
    fireEvent.click(screen.getByRole('button', { name: 'Turns' }))
    expect(hookMocks.useToolSessions).toHaveBeenLastCalledWith('claude-code', expect.objectContaining({ sort: 'turns', order: 'asc' }))
  })

  // WHY: Recent is gone (a period shows the recent sessions); Live is one more
  // option of the period control and asks for active sessions with no period.
  it('offers Live, Today, 7D and 30D in one control, with no Recent', () => {
    withSessions([session({ id: 's1' })])
    render(<SessionsListPage />)
    const control = screen.getByRole('group', { name: 'Live or period' })

    expect(within(control).getAllByRole('button').map((b) => b.textContent)).toEqual(['Live', 'Today', '7D', '30D'])
    expect(screen.queryByRole('button', { name: 'Recent' })).toBeNull()
    expect(within(control).getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('lists live sessions with no period, and returns to the saved period after Live', () => {
    window.localStorage.setItem(SESSIONS_PERIOD_STORAGE_KEY, '7d')
    withSessions([session({ id: 's1' })])
    render(<SessionsListPage />)
    const control = screen.getByRole('group', { name: 'Live or period' })

    fireEvent.click(within(control).getByRole('button', { name: 'Live' }))

    expect(within(control).getByRole('button', { name: 'Live' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(control).getByRole('button', { name: '7D' }).getAttribute('aria-pressed')).toBe('false')
    const liveQuery = hookMocks.useToolSessions.mock.lastCall?.[1]
    expect(liveQuery).toMatchObject({ status: 'active' })
    expect(liveQuery).not.toHaveProperty('window')
    expect(window.localStorage.getItem(SESSIONS_PERIOD_STORAGE_KEY)).toBe('7d')

    fireEvent.click(within(control).getByRole('button', { name: '30D' }))

    const periodQuery = hookMocks.useToolSessions.mock.lastCall?.[1]
    expect(periodQuery).toMatchObject({ window: '30d' })
    expect(periodQuery).not.toHaveProperty('status')
  })

  it('groups rows by project behind a switch, with collapsible group headers', () => {
    withSessions([
      session({ id: 'a1', displayTitle: 'First alpha', project: '/p/alpha' }),
      session({ id: 'a2', displayTitle: 'Second alpha', project: '/p/alpha' }),
      session({ id: 'b1', displayTitle: 'Only beta', project: '/p/beta' }),
    ])
    render(<SessionsListPage />)

    const toggle = screen.getByRole('switch', { name: 'Group by project' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')

    // Groups start collapsed: headers only, no rows.
    expect(screen.queryByText('First alpha')).toBeNull()
    const alpha = screen.getByRole('button', { name: /alpha/ })
    expect(alpha.getAttribute('aria-expanded')).toBe('false')
    expect(within(alpha).getByText('2')).toBeTruthy()

    fireEvent.click(alpha)
    expect(alpha.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('First alpha')).toBeTruthy()
    expect(screen.queryByText('Only beta')).toBeNull()
  })

  it('opens a session on row click, has no Rescan button, and tags rows with the profile when all profiles show', () => {
    hookMocks.useProfiles.mockReturnValue({ profiles: [{ name: 'personal' }, { name: 'org' }], loading: false })
    withSessions([session({ id: 's1', displayTitle: 'Fix the parser', profile: 'personal' })])
    render(<SessionsListPage />)

    expect(screen.getByText('personal').classList.contains('tag')).toBe(true)

    fireEvent.click(screen.getByText('Fix the parser'))
    expect(push).toHaveBeenCalledWith('/claude-code/sessions/s1')

    expect(screen.queryByRole('button', { name: 'Rescan' })).toBeNull()
  })
})
