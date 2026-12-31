// @vitest-environment jsdom

/**
 * Message center tests
 *
 * WHY: the right panel is where you see, from any page, which agents need
 * you and what they said, and answer them. It must list the same agents as
 * the red ring (longest wait first, no muted ones, no finished turn you saw),
 * show the end of each reply, keep its width inside the limits, change the
 * width only when a drag ends, and count the agents on its nav button while
 * it is closed.
 */

import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DialogView, LiveAgent } from '@/types/hive'

const push = vi.fn()
const nav = vi.hoisted(() => ({ pathname: '/claude-code/sessions' }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => nav.pathname,
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
}))

import {
  agentMessages,
  CENTER_DEFAULT_PX,
  CENTER_MIN_PX,
  CENTER_OPEN_STORAGE_KEY,
  CENTER_WIDTH_STORAGE_KEY,
  clampCenterWidth,
  MessageCenter,
  MessageCenterToggle,
  messageLineHref,
  reasonText,
  rulesText,
} from '@/components/shell/message-center'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { createHiveModel, type HiveEvent } from '@/components/hive/hive-model'
import { useSeenSessions } from '@/lib/hive/seen-sessions'

const dialog: DialogView = {
  kind: 'permission', text: 'Bash command\nnpm test', options: [{ key: '1', label: 'Yes' }], answerable: true, signature: '0123456789abcdef',
}

const agent = (over: Partial<LiveAgent>): LiveAgent => ({
  sessionId: 's1', project: '/work/app', name: 'machosh', turns: 1, startedAt: null, updatedAt: null,
  state: 'waiting', waitingReason: 'permission', stateSince: '2026-11-28T10:00:00.000Z', recentTools: [], skills: [],
  workers: 0, workerAgents: [], lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
  pane: { id: '%1', createdAt: null }, ...over,
})

const needs = (id: number, sessionId: string, who: string, text: string): HiveEvent => ({ id, at: 0, sessionId, who, kind: 'needs', text })

describe('clampCenterWidth', () => {
  it('keeps the width between the minimum and half the window', () => {
    expect(clampCenterWidth(400, 1600)).toBe(400)
    expect(clampCenterWidth(100, 1600)).toBe(CENTER_MIN_PX)
    expect(clampCenterWidth(1200, 1600)).toBe(800)
    expect(clampCenterWidth(300.6, 1600)).toBe(301)
  })

  it('uses the minimum on a window too narrow for both limits', () => {
    expect(clampCenterWidth(400, 300)).toBe(CENTER_MIN_PX)
  })
})

describe('agentMessages', () => {
  it('keeps the agents that need you, longest wait first, and leaves out muted, working and seen ones', () => {
    const agents = [
      agent({ sessionId: 'new', stateSince: '2026-11-28T10:05:00.000Z' }),
      agent({ sessionId: 'old', waitingReason: 'question', stateSince: '2026-11-28T10:01:00.000Z' }),
      agent({ sessionId: 'done', waitingReason: 'turn_done', stateSince: '2026-11-28T10:03:00.000Z' }),
      agent({ sessionId: 'seen', waitingReason: 'turn_done', stateSince: '2026-11-28T10:02:00.000Z' }),
      agent({ sessionId: 'stopped', waitingReason: 'interrupted' }),
      agent({ sessionId: 'busy', state: 'tool', waitingReason: undefined }),
      agent({ sessionId: 'muted' }),
      agent({ sessionId: 'no-time', stateSince: null }),
    ]
    const seen = { seen: Date.parse('2026-11-28T10:04:00.000Z') }
    expect(agentMessages(agents, seen, { muted: 1 }).map((m) => [m.agent.sessionId, m.reason])).toEqual([
      ['old', 'question'], ['done', 'turn_done'], ['new', 'permission'], ['no-time', 'permission'],
    ])
  })
})

describe('reasonText', () => {
  it('names the tool to approve, the question, or the finished turn', () => {
    expect(reasonText({ currentTool: { name: 'Bash' } as LiveAgent['currentTool'] }, 'permission')).toBe('approve Bash')
    expect(reasonText({}, 'permission')).toBe('approve a tool')
    expect(reasonText({}, 'question')).toBe('asks you a question')
    expect(reasonText({}, 'turn_done')).toBe('turn done')
  })
})

describe('rulesText', () => {
  const factory = (count: number) => ({
    id: 'a-1', key: 'A', title: 'T', plan: 'ready' as const, repos: [], loops: { planCritic: 0, codeCritic: 0, checkFails: 0 },
    rules: Array.from({ length: count }, (_, i) => ({ id: i, agent: 'coder', rule: 'R.' })),
  })

  it('says how many proposed rules wait on the session page, and nothing when none does', () => {
    expect(rulesText({})).toBeNull()
    expect(rulesText({ factory: factory(0) })).toBeNull()
    expect(rulesText({ factory: factory(1) })).toBe('1 proposed rule waits for you on the session page.')
    expect(rulesText({ factory: factory(3) })).toBe('3 proposed rules wait for you on the session page.')
  })
})

describe('messageLineHref', () => {
  it('selects the bee on the Hive and opens the session page elsewhere', () => {
    expect(messageLineHref('/claude-code/hive', '/claude-code/hive', '/claude-code/sessions/s1')).toBeNull()
    expect(messageLineHref('/claude-code/hive/x', '/claude-code/hive', '/claude-code/sessions/s1')).toBeNull()
    expect(messageLineHref('/claude-code/sessions', '/claude-code/hive', '/claude-code/sessions/s1')).toBe('/claude-code/sessions/s1')
    expect(messageLineHref('/claude-code/hivemind', '/claude-code/hive', '/claude-code/sessions/s1')).toBe('/claude-code/sessions/s1')
  })
})

describe('MessageCenter', () => {
  afterEach(() => {
    cleanup()
    push.mockClear()
    nav.pathname = '/claude-code/sessions'
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('says so when no agent needs you', () => {
    useHiveFeed.setState({ agents: [agent({ state: 'tool', waitingReason: undefined })] })
    render(<MessageCenter />)
    const panel = screen.getByRole('complementary', { name: 'Message center' })
    expect(within(panel).getByText('Needs you (0)')).toBeTruthy()
    expect(within(panel).getByText('No agent needs you.')).toBeTruthy()
    expect(within(panel).queryByRole('region', { name: 'Earlier' })).toBeNull()
  })

  it('shows each agent with the end of its reply, and its dialog to answer', () => {
    useHiveFeed.setState({ agents: [agent({ dialog, lastReply: 'Tests pass.\nShall I run them again?' })] })
    render(<MessageCenter />)
    const card = screen.getByRole('article', { name: 'machosh: approve a tool' })
    expect(card.querySelector('.message-card-reply')?.textContent).toBe('Tests pass.\nShall I run them again?')
    expect(within(card).getByRole('button', { name: '1. Yes' })).toBeTruthy()
    expect(within(card).getByRole('link', { name: 'Open terminal' }).getAttribute('href')).toBe('/claude-code/sessions/s1?terminal=1')
  })

  it('shows a finished turn with its reply and a link, and no dialog note', () => {
    useHiveFeed.setState({ agents: [agent({ waitingReason: 'turn_done', lastReply: 'Done. Pushed to main.', pane: undefined })] })
    render(<MessageCenter />)
    const card = screen.getByRole('article', { name: 'machosh: turn done' })
    expect(within(card).getByText('Done. Pushed to main.')).toBeTruthy()
    expect(within(card).getByRole('link', { name: 'Open session' }).getAttribute('href')).toBe('/claude-code/sessions/s1')
    expect(card.querySelector('.dialog-answer-note')).toBeNull()
  })

  it('leaves out the finished turn of the session page you look at', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    nav.pathname = '/claude-code/sessions/s1'
    useHiveFeed.setState({ agents: [agent({ waitingReason: 'turn_done' }), agent({ sessionId: 's2', name: 'other', waitingReason: 'turn_done' })] })
    render(<MessageCenter />)
    expect(screen.queryByRole('article', { name: 'machosh: turn done' })).toBeNull()
    expect(screen.getByRole('article', { name: 'other: turn done' })).toBeTruthy()
  })

  it('drops a finished turn when the left nav marks its session as seen, also after you leave its page', () => {
    useHiveFeed.setState({ agents: [agent({ waitingReason: 'turn_done', stateSince: '2026-11-28T10:00:00.000Z' })] })
    render(<MessageCenter />)
    expect(screen.getByRole('article', { name: 'machosh: turn done' })).toBeTruthy()
    // The left nav marks the open session page as seen with its own reader of the map.
    const nav = renderHook(() => useSeenSessions())
    act(() => nav.result.current.markSeen('s1'))
    expect(screen.queryByRole('article', { name: 'machosh: turn done' })).toBeNull()
    expect(screen.getByText('No agent needs you.')).toBeTruthy()
  })

  it('shows an earlier line in amber while its agent needs you, and gray after', () => {
    useHiveFeed.setState({
      agents: [agent({ sessionId: 'waits', name: 'waits', waitingReason: 'question' })],
      model: { ...createHiveModel(), events: [needs(1, 'done', 'done', 'needs you: turn done'), needs(2, 'waits', 'waits', 'needs you: asked a question')] },
    })
    render(<MessageCenter />)
    expect(screen.getByText('needs you: asked a question').closest('button')?.classList.contains('is-done')).toBe(false)
    expect(screen.getByText('needs you: turn done').closest('button')?.classList.contains('is-done')).toBe(true)
  })

  it('lists the earlier "needs you" lines, newest first, and opens the session of a line', () => {
    useHiveFeed.setState({
      model: {
        ...createHiveModel(),
        events: [
          needs(1, 'a b', 'first', 'needs you: turn done'),
          { id: 2, at: 0, sessionId: 'a b', who: 'first', kind: 'tool', text: 'Bash npm test' },
          needs(3, 's2', 'second', 'needs you: asked a question'),
        ],
      },
    })
    render(<MessageCenter />)
    const earlier = screen.getByRole('region', { name: 'Earlier' })
    expect(within(earlier).getAllByRole('button').map((line) => line.textContent)).toEqual([
      expect.stringContaining('secondneeds you: asked a question'),
      expect.stringContaining('firstneeds you: turn done'),
    ])
    expect(within(earlier).queryByText('Bash npm test')).toBeNull()
    fireEvent.click(within(earlier).getByText('needs you: turn done'))
    expect(push).toHaveBeenCalledWith('/claude-code/sessions/a%20b')
  })

  it('selects the bee from an earlier line on the Hive', () => {
    nav.pathname = '/claude-code/hive'
    useHiveFeed.setState({ model: { ...createHiveModel(), events: [needs(1, 's1', 'machosh', 'needs you: turn done')] } })
    render(<MessageCenter />)
    fireEvent.click(screen.getByText('needs you: turn done'))
    expect(useHiveFeed.getState().selected).toBe('s1')
    expect(push).not.toHaveBeenCalled()
  })

  it('changes the width only when the drag ends, and shows a guide line while it goes on', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 })
    const { container } = render(<MessageCenter />)
    const panel = screen.getByRole('complementary', { name: 'Message center' })
    const handle = screen.getByRole('separator', { name: 'Message center width' })
    // jsdom has no pointer capture.
    handle.setPointerCapture = () => {}
    expect(panel.style.getPropertyValue('--mc-w')).toBe(`${CENTER_DEFAULT_PX}px`)

    fireEvent.pointerDown(handle, { clientX: 1240, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 1140, pointerId: 1 })
    expect(panel.style.getPropertyValue('--mc-w')).toBe(`${CENTER_DEFAULT_PX}px`)
    const guide = container.querySelector<HTMLElement>('.message-center-guide')
    expect(guide?.style.getPropertyValue('--mc-guide')).toBe('-100px')

    fireEvent.pointerUp(handle, { clientX: 1140, pointerId: 1 })
    expect(panel.style.getPropertyValue('--mc-w')).toBe(`${CENTER_DEFAULT_PX + 100}px`)
    expect(window.localStorage.getItem(CENTER_WIDTH_STORAGE_KEY)).toBe(String(CENTER_DEFAULT_PX + 100))
    expect(container.querySelector('.message-center-guide')).toBeNull()
  })

  it('keeps the old width when the drag is cancelled', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 })
    render(<MessageCenter />)
    const handle = screen.getByRole('separator', { name: 'Message center width' })
    handle.setPointerCapture = () => {}
    fireEvent.pointerDown(handle, { clientX: 1240, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 1000, pointerId: 1 })
    fireEvent.pointerCancel(handle, { pointerId: 1 })
    expect(handle.getAttribute('aria-valuenow')).toBe(String(CENTER_DEFAULT_PX))
  })

  it('changes the width with the arrow keys, inside the limits', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 })
    render(<MessageCenter />)
    const handle = screen.getByRole('separator', { name: 'Message center width' })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(handle.getAttribute('aria-valuenow')).toBe(String(CENTER_DEFAULT_PX + 16))
    for (let i = 0; i < 20; i += 1) fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(handle.getAttribute('aria-valuenow')).toBe(String(CENTER_MIN_PX))
  })
})

describe('MessageCenterToggle', () => {
  afterEach(() => {
    cleanup()
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    window.localStorage.clear()
  })

  it('opens and closes the panel, and counts the agents that need you while it is closed', () => {
    useHiveFeed.setState({ agents: [agent({}), agent({ sessionId: 's2', waitingReason: 'turn_done' }), agent({ sessionId: 's3', state: 'tool', waitingReason: undefined })] })
    render(<><MessageCenterToggle /><MessageCenter /></>)
    const button = screen.getByRole('button', { name: 'Message center' })
    const panel = screen.getByRole('complementary', { name: 'Message center', hidden: true })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.querySelector('.sidebar-nav-badge')).toBeNull()
    expect(button.getAttribute('title')).toBe('Hide the Message center')

    fireEvent.click(button)
    expect(panel.hasAttribute('hidden')).toBe(true)
    expect(window.localStorage.getItem(CENTER_OPEN_STORAGE_KEY)).toBe('false')
    expect(within(button).getByText('2')).toBeTruthy()
    expect(button.getAttribute('title')).toBe('Show the Message center: 2 agents need you')

    fireEvent.click(button)
    expect(panel.hasAttribute('hidden')).toBe(false)
    expect(button.querySelector('.sidebar-nav-badge')).toBeNull()
  })
})
