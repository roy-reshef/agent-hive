// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'

import { TraceThread, deriveDisplayStatus, newestFirst } from '@/components/replay/trace-thread'
import type { TraceSession, TraceToolCall, TraceTurn } from '@/types/trace'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

const profileMock = vi.hoisted(() => ({ profiles: [{ name: 'personal' }, { name: 'org' }] }))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', definition: claudeDefinition, href: (path: string) => `/claude-code${path}` }),
  useSessionTurns: () => ({ turns: [], loading: false, error: null }),
  useProfiles: () => ({ profiles: profileMock.profiles, loading: false }),
}))

const source = { sourceType: 'claude-code', sourceFile: 'a.jsonl' } as const

/** A session with the given status; the other fields only need to be valid. */
function makeSession(overrides: Partial<TraceSession> = {}): TraceSession {
  return {
    id: 'session-1',
    source: 'claude-code',
    project: '/home/me/dev/agent-hive',
    startedAt: '2026-11-09T09:29:17Z',
    endedAt: null,
    status: 'idle',
    model: 'claude-opus-5-5',
    displayTitle: 'Fix the docker image',
    sourceSessionId: '81f954bf-0d19-4642',
    metrics: { messageCount: 2, userMessageCount: 1, hasToolCalls: true, parserMalformedLines: 0, isTruncated: false },
    turns: [],
    inputTokens: 2800,
    outputTokens: 1_400_000,
    ...overrides,
  }
}

function makeTool(name: string, category: TraceToolCall['category'], input: object): TraceToolCall {
  return {
    type: 'tool_call',
    id: `tool-${name}`,
    name,
    category,
    inputJson: JSON.stringify(input),
    resultEvents: [{ type: 'result_event', content: 'ok', isPartial: false }],
    status: 'success',
    messageOrdinal: 1,
  }
}

function makeTurn(index: number, userText: string): TraceTurn {
  return {
    id: `turn-${index}`,
    sessionId: 'session-1',
    index,
    userMessage: { id: `u-${index}`, ordinal: 0, role: 'user', content: userText, sourceMetadata: source },
    assistantMessages: [
      { id: `a-${index}`, ordinal: 1, role: 'assistant', content: 'I reproduced the failure.', sourceMetadata: source },
    ],
    activities: [
      makeTool('Bash', 'Bash', { command: 'docker images | grep agent-hive' }),
      makeTool('Read', 'Read', { file_path: '/home/me/dev/agent-hive/Dockerfile' }),
    ],
    startedAt: '2026-11-09T09:29:17Z',
    endedAt: null,
    durationMs: 546_400,
    tokenUsage: { inputTokens: 2191, outputTokens: 161_100 },
  }
}

function renderThread(session: TraceSession, onBack = vi.fn()) {
  const view = render(
    <TraceThread
      session={session}
      turns={[makeTurn(0, "I'm trying to execute this"), makeTurn(1, 'now tell me how')]}
      sessionId="session-1"
      onBackToSessions={onBack}
      hasMore={false}
      loadingMore={false}
      onLoadMore={vi.fn()}
    />,
  )
  return { ...view, onBack }
}

// jsdom has no Element.scrollTo; the turn stepper scrolls the turns column with it.
if (!Element.prototype.scrollTo) {
  Element.prototype.scrollTo = () => {}
}

afterEach(() => {
  cleanup()
})

describe('deriveDisplayStatus', () => {
  it('returns null while there is no session', () => {
    expect(deriveDisplayStatus(null)).toBeNull()
  })

  it('marks a running session Live and pulsing, even when its log was cut', () => {
    const status = deriveDisplayStatus(makeSession({
      status: 'active',
      metrics: { ...makeSession().metrics, isTruncated: true },
    }))
    expect(status).toEqual({ label: 'Live', color: 'var(--status-success)', pulse: true })
  })

  it('maps error and aborted sessions to their labels, and a compacted idle session to Idle', () => {
    expect(deriveDisplayStatus(makeSession({ status: 'error' }))?.label).toBe('Error')
    expect(deriveDisplayStatus(makeSession({ status: 'aborted' }))?.color).toBe('var(--destructive)')
    const compacted = deriveDisplayStatus(makeSession({ metrics: { ...makeSession().metrics, isTruncated: true } }))
    expect(compacted?.label).toBe('Idle')
  })

  it('shows Idle in the muted colour for any other session', () => {
    expect(deriveDisplayStatus(makeSession({ status: 'idle' }))).toEqual({
      label: 'Idle',
      color: 'var(--muted-foreground)',
      pulse: false,
    })
    expect(deriveDisplayStatus(makeSession({ status: 'unknown' }))?.label).toBe('Idle')
  })
})

describe('TraceThread', () => {
  it('renders the header: back button, title, short id chip, path, model, stats and status pill', () => {
    const { onBack } = renderThread(makeSession({ status: 'active' }))

    fireEvent.click(screen.getByRole('button', { name: /Sessions/ }))
    expect(onBack).toHaveBeenCalledTimes(1)

    expect(screen.getByRole('heading', { name: 'Fix the docker image' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy session ID 81f954bf-0d19-4642' })).toHaveTextContent('81f954bf')
    expect(screen.getByText('/home/me/dev/agent-hive')).toBeInTheDocument()
    expect(screen.getByText('claude-opus-5-5')).toBeInTheDocument()
    // "Turns" is the stat box label and the turn list card title.
    expect(screen.getAllByText('Turns')).toHaveLength(2)
    expect(screen.getByText('1.4M')).toBeInTheDocument()

    const pill = screen.getByText('Live')
    expect(pill).toHaveClass('status-pill', 'is-pulsing')
  })

  // WHY: the top row tells which profile the session uses, in the color of its left bar icon.
  it('tints the header in the color of the session profile', () => {
    const { container } = renderThread(makeSession({ profile: 'org' }))
    const head = container.querySelector<HTMLElement>('.trace-thread-head')!
    expect(head).toHaveClass('has-profile')
    expect(head.style.getPropertyValue('--profile')).toBe('var(--cat-cyan)')
  })

  it('does not tint the header with a single profile', () => {
    profileMock.profiles = [{ name: 'personal' }]
    try {
      const { container } = renderThread(makeSession({ profile: 'personal' }))
      expect(container.querySelector('.trace-thread-head')).not.toHaveClass('has-profile')
    } finally {
      profileMock.profiles = [{ name: 'personal' }, { name: 'org' }]
    }
  })

  // WHY: most of the cost of a long session is cache reads; without them the cost looked wrong.
  it('shows the cache tokens and splits the cost in the hover text', () => {
    renderThread(makeSession({
      metrics: { ...makeSession().metrics, cacheReadTokens: 1_656_676_837, cacheWriteTokens: 16_732_301 },
      estimatedCost: 509.66,
      estimatedCostParts: { input: 0.04, output: 94.62, cacheRead: 331.34, cacheWrite: 83.66 },
    }))

    expect(screen.getByText('1.7B / 16.7M').closest('.trace-thread-stat')).toHaveTextContent('Cache')
    const costStat = screen.getByText('$509.66').closest('.trace-thread-stat')
    expect(costStat?.getAttribute('title')).toContain('Output: $94.62')
  })

  it('renders each turn as a card with You and Claude labels and tool rows with kind pills', () => {
    renderThread(makeSession())

    expect(screen.getAllByText('You')).toHaveLength(2)
    expect(screen.getAllByText('Claude')).toHaveLength(2)

    // Bash rows show the command; Read rows show the file relative to the project.
    expect(screen.getAllByText('Bash')[0]).toHaveClass('activity-row-kind')
    expect(screen.getAllByText('docker images | grep agent-hive')).toHaveLength(2)
    expect(screen.getAllByText('Dockerfile')).toHaveLength(2)

    // The head row shows the token arrows as characters, not escape text.
    expect(screen.getAllByText(/2\.2k↑ \/ 161\.1k↓/)).toHaveLength(2)
  })

  it('shows the newest turn first, focused, with the start of the session at the bottom', () => {
    const { container } = renderThread(makeSession())

    const items = screen.getAllByRole('button', { name: /^0[12]/ })
    expect(items.map((item) => item.textContent?.slice(0, 2))).toEqual(['02', '01'])
    expect(items[0]).toHaveClass('is-selected')
    expect(Array.from(container.querySelectorAll('[data-turn]')).map((el) => el.getAttribute('data-turn'))).toEqual(['1', '0'])
    expect(container.querySelector('.trace-thread-pos')).toHaveTextContent('02 of 2')
    expect(container.querySelector('.trace-thread-end')).toHaveTextContent('Start of session')
  })

  it('moves down to the older turn on the j key and back up on k', () => {
    const { container } = renderThread(makeSession())
    const items = screen.getAllByRole('button', { name: /^0[12]/ })

    fireEvent.keyDown(window, { key: 'j' })

    expect(items[1]).toHaveClass('is-selected')
    expect(items[0]).not.toHaveClass('is-selected')
    expect(container.querySelector('.trace-thread-pos')).toHaveTextContent('01 of 2')
    expect(container.querySelector('[data-turn="0"]')).toHaveClass('card', 'trace-turn', 'is-focused')

    fireEvent.click(screen.getByTitle('Newer turn (k)'))
    expect(container.querySelector('.trace-thread-pos')).toHaveTextContent('02 of 2')
  })

  it('opens and closes the inspector for the focused turn', () => {
    renderThread(makeSession())

    fireEvent.click(screen.getByTitle('Inspector'))
    expect(screen.getByText('Inspect turn 02')).toBeInTheDocument()

    fireEvent.click(screen.getByTitle('Close inspector'))
    expect(screen.queryByText('Inspect turn 02')).toBeNull()
  })
})

describe('newestFirst', () => {
  it('sorts by turn number, highest first, whatever order the pages came in', () => {
    const turns = [makeTurn(5, 'e'), makeTurn(6, 'f'), makeTurn(9, 'i'), makeTurn(7, 'g')]
    expect(newestFirst(turns).map((t) => t.index)).toEqual([9, 7, 6, 5])
    expect(turns.map((t) => t.index)).toEqual([5, 6, 9, 7])
  })
})
