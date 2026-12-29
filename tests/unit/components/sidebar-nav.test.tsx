// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import definition from '@/lib/agent-tools/claude-code/definition'

const push = vi.fn()
const nav = vi.hoisted(() => ({ pathname: '/claude-code/sessions' }))
/** The live agents of every profile, as the all-profiles feed would hold them. */
const all = vi.hoisted(() => ({ agents: [] as unknown[] }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => nav.pathname,
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({
    definition,
    capabilities: definition.capabilities,
    href: (route: string) => `/claude-code${route}`,
  }),
  useAllLiveAgents: () => ({ agents: all.agents }),
  useProfiles: () => ({ profiles: [], loading: false }),
}))

import { SidebarNav } from '@/components/shell/sidebar-nav'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { PANEL_OPEN_STORAGE_KEY } from '@/components/hive/hive-panel'
import type { LiveAgent } from '@/types/hive'

/** The live agents of the shell's hive feed, and of the all-profiles feed (the same with "All"). */
const setAgents = (agents: Array<Record<string, unknown>>) => {
  useHiveFeed.setState({ agents: agents as unknown as LiveAgent[] })
  all.agents = agents
}

describe('SidebarNav', () => {
  afterEach(() => {
    cleanup()
    push.mockClear()
    useHiveFeed.setState(useHiveFeed.getInitialState(), true)
    nav.pathname = '/claude-code/sessions'
    all.agents = []
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('shows an icon button per nav item, named by its title, plus the panel buttons, Settings and Help', () => {
    render(<SidebarNav />)
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    // Missions is the top item: the home page, with what needs you first. There is no Overview.
    expect(names).toEqual(['Missions', 'Hive', 'Sessions', 'Bottom panel', 'Message center', 'Settings', 'Help'])
    expect(screen.getByRole('button', { name: 'Hive' }).querySelector('svg')).not.toBeNull()
  })

  it('marks the item of the current route as active and navigates on click', () => {
    render(<SidebarNav />)
    expect(screen.getByRole('button', { name: 'Sessions' }).classList.contains('is-active')).toBe(true)
    expect(screen.getByRole('button', { name: 'Hive' }).classList.contains('is-active')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Hive' }))
    expect(push).toHaveBeenCalledWith('/claude-code/hive')
  })

  it('opens the settings page, and marks Settings as active on any settings section', () => {
    nav.pathname = '/claude-code/settings/notifications'
    render(<SidebarNav />)
    const settings = screen.getByRole('button', { name: 'Settings' })
    expect(settings.classList.contains('is-active')).toBe(true)
    expect(screen.getByRole('button', { name: 'Sessions' }).classList.contains('is-active')).toBe(false)
    fireEvent.click(settings)
    expect(push).toHaveBeenCalledWith('/claude-code/settings')
  })

  it('shows a dot on Missions when a live agent waits for you, and none otherwise', () => {
    setAgents([{ state: 'tool' }])
    render(<SidebarNav />)
    expect(screen.getByRole('button', { name: 'Missions' }).querySelector('.sidebar-nav-dot')).toBeNull()
    cleanup()

    setAgents([{ state: 'waiting' }, { state: 'waiting' }])
    render(<SidebarNav />)
    expect(screen.getByRole('button', { name: 'Missions' }).querySelector('.sidebar-nav-dot')).not.toBeNull()
    expect(screen.getByLabelText('2 need you')).toBeTruthy()
  })

  it('puts the count in the tab title, and takes it out when nothing needs you', () => {
    document.title = 'AgentHive'
    setAgents([{ sessionId: 'q', state: 'waiting', waitingReason: 'question' }])
    const { rerender } = render(<SidebarNav />)
    expect(document.title).toBe('(1) AgentHive')
    setAgents([{ sessionId: 'q', state: 'thinking' }])
    rerender(<SidebarNav />)
    expect(document.title).toBe('AgentHive')
  })

  it('leaves a muted session out of the dot and the tab title', () => {
    document.title = 'AgentHive'
    window.localStorage.setItem('agenthive:muted-sessions', JSON.stringify({ q: 1 }))
    setAgents([{ sessionId: 'q', state: 'waiting', waitingReason: 'question' }])
    render(<SidebarNav />)
    expect(screen.getByRole('button', { name: 'Missions' }).querySelector('.sidebar-nav-dot')).toBeNull()
    expect(document.title).toBe('AgentHive')
  })

  it('counts the agents of every profile in the dot, also when the filter shows one profile', () => {
    useHiveFeed.setState({ agents: [] })
    all.agents = [{ sessionId: 'other', state: 'waiting', waitingReason: 'question' }]
    render(<SidebarNav />)
    expect(screen.getByLabelText('1 need you')).toBeTruthy()
  })

  it('does not count the finished turn of the open session page, and stores it as seen', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    nav.pathname = '/claude-code/sessions/a'
    setAgents([
      { sessionId: 'a', state: 'waiting', waitingReason: 'turn_done', stateSince: '2026-11-15T08:00:00.000Z' },
      { sessionId: 'b', state: 'waiting', waitingReason: 'question', stateSince: '2026-11-15T08:00:00.000Z' },
    ])
    render(<SidebarNav />)
    expect(screen.getByLabelText('1 need you')).toBeTruthy()
    expect(Object.keys(JSON.parse(window.localStorage.getItem('agenthive:seen-sessions') ?? '{}'))).toEqual(['a'])
  })

  it('counts the finished turn of the open session page while its window has no focus', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    nav.pathname = '/claude-code/sessions/a'
    setAgents([
      { sessionId: 'a', state: 'waiting', waitingReason: 'turn_done', stateSince: '2026-11-15T08:00:00.000Z' },
    ])
    render(<SidebarNav />)
    expect(screen.getByLabelText('1 need you')).toBeTruthy()
    expect(window.localStorage.getItem('agenthive:seen-sessions')).toBeNull()
  })

  it('reports your first look at each phase of the open session agent, only while you see the page', () => {
    const fetchSpy = vi.fn(async () => Response.json({ seenAt: '2026-11-15T09:00:00.000Z' }))
    vi.stubGlobal('fetch', fetchSpy)
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    nav.pathname = '/claude-code/sessions/a'
    setAgents([{ sessionId: 'a', state: 'waiting', waitingReason: 'turn_done', stateSince: '2026-11-15T08:00:00.000Z' }])
    // Other parts of the nav read from the BFF too: count the looks only.
    const looks = () => (fetchSpy.mock.calls as unknown as Array<[string, RequestInit]>).filter(([url]) => url.endsWith('/seen'))
    const { rerender } = render(<SidebarNav />)
    expect(looks()).toEqual([])

    focus.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(looks()).toHaveLength(1)
    expect(looks()[0]).toEqual([expect.stringMatching(/\/sessions\/a\/seen$/), { method: 'POST' }])

    rerender(<SidebarNav />)
    expect(looks()).toHaveLength(1)

    act(() => setAgents([{ sessionId: 'a', state: 'waiting', waitingReason: 'turn_done', stateSince: '2026-11-15T09:00:00.000Z' }]))
    rerender(<SidebarNav />)
    expect(looks()).toHaveLength(2)
    vi.unstubAllGlobals()
  })

  it('lists the agent icons between the nav items and Help', () => {
    setAgents([{
      sessionId: 'a', name: 'ongoing', project: '/p/app', state: 'thinking', stateSince: null,
      pane: { id: '%1', createdAt: null },
    }])
    const { container } = render(<SidebarNav />)
    const icon = screen.getByRole('link', { name: 'ongoing: thinking' })
    const all = [...container.querySelectorAll('button, a')]
    expect(all.indexOf(icon)).toBe(all.indexOf(screen.getByRole('button', { name: 'Sessions' })) + 1)
    expect(all[all.length - 1]).toBe(screen.getByRole('button', { name: 'Help' }))
  })

  it('puts the panel buttons and then Settings right above Help, pressed while the panel is open, and toggles it', () => {
    const { container } = render(<SidebarNav />)
    const toggle = screen.getByRole('button', { name: 'Bottom panel' })
    const all = [...container.querySelectorAll('button, a')]
    const help = all.indexOf(screen.getByRole('button', { name: 'Help' }))
    expect(all.indexOf(screen.getByRole('button', { name: 'Settings' }))).toBe(help - 1)
    expect(all.indexOf(screen.getByRole('button', { name: 'Message center' }))).toBe(help - 2)
    expect(all.indexOf(toggle)).toBe(help - 3)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(toggle.getAttribute('title')).toBe('Hide the bottom panel')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(toggle.getAttribute('title')).toBe('Show the bottom panel')
    expect(window.localStorage.getItem(PANEL_OPEN_STORAGE_KEY)).toBe('false')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
  })
})
