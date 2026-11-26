// @vitest-environment jsdom

/**
 * Missions page: one card per mission, the ones that need you first; each
 * card shows its state, the recap, your last prompt, the last reply and what
 * changed since your last look, with the changed files for the open card;
 * the name links to the terminal; no missions says how to make one. Above
 * the cards, the timeline has a lane for each mission with work in the span.
 * The header's profile filter applies to the cards and the lanes.
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mission } from '@/types/missions'

const NOW = Date.parse('2026-11-22T12:00:00.000Z')
const feed = vi.hoisted(() => ({ agents: [] as unknown[], generatedAt: null as string | null, loading: false, error: null as string | null }))
const missions = vi.hoisted(() => ({ data: null as { missions: unknown[] } | null, loading: false, error: null as string | null }))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
  useAllLiveAgents: () => feed,
}))
vi.mock('@/lib/agent-tools/client/polling', () => ({
  usePolledToolApi: () => missions,
}))

import { formatClock } from '@/components/shell/header-clock'
import { TIMELINE_SPAN_STORAGE_KEY } from '@/components/missions/mission-timeline'
import { filesText, MISSION_FILES_SHOWN, MissionsPage } from '@/components/missions/missions-page'
import { SEEN_STORAGE_KEY } from '@/lib/hive/seen-sessions'
import { useProfileStore } from '@/stores/profile-store'

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const mission = (sessionId: string, fields: Partial<Mission> = {}): Mission => ({
  name: sessionId, profile: 'personal', sessionId, project: '/work/app', branch: 'main', sessions: 1,
  updatedAt: ago(1), recap: null, lastAsk: null, lastAnswer: null, turnTimes: [], edits: [], timeline: { turns: [], jobs: [] }, ...fields,
})

describe('MissionsPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    feed.generatedAt = new Date(NOW).toISOString()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    feed.agents = []
    missions.data = null
    missions.loading = false
    missions.error = null
    useProfileStore.setState({ profile: null })
    window.localStorage.clear()
  })

  it('shows an unnamed session while it needs you, with its title or its folder', () => {
    missions.data = { missions: [
      mission('asks', { name: 'Feedback workflow', unnamed: true }),
      mission('quiet', { name: '', project: '/work/pest-control', unnamed: true }),
      mission('busy', { name: 'Busy', unnamed: true }),
    ] }
    feed.agents = [
      { sessionId: 'asks', name: '', project: '/work/app', state: 'waiting', waitingReason: 'question', stateSince: ago(2), jobs: [] },
      { sessionId: 'quiet', name: '', project: '/work/pest-control', state: 'waiting', waitingReason: 'permission', stateSince: ago(1), jobs: [] },
      { sessionId: 'busy', name: '', project: '/work/api', state: 'tool', stateSince: ago(1), jobs: [] },
    ]
    render(<MissionsPage />)
    const cards = screen.getAllByRole('listitem')
    expect(cards.map((card) => within(card).getAllByRole('link')[0].textContent)).toEqual(['Feedback workflow', 'pest-control'])
  })

  it('warns on the cards of two live agents in the same folder', () => {
    missions.data = { missions: [mission('build'), mission('backlog'), mission('api', { project: '/work/api' })] }
    feed.agents = [
      { sessionId: 'build', name: 'build', project: '/work/app', state: 'tool', stateSince: ago(1), jobs: [] },
      { sessionId: 'backlog', name: 'backlog', project: '/work/app', state: 'tool', stateSince: ago(1), jobs: [] },
      { sessionId: 'api', name: 'api', project: '/work/api', state: 'tool', stateSince: ago(1), jobs: [] },
    ]
    render(<MissionsPage />)
    const cards = screen.getAllByRole('listitem')
    expect(cards.map((card) => card.querySelector('.mission-collision')?.textContent ?? '')).toEqual([
      'same folder as backlog', 'same folder as build', '',
    ])
  })

  it('puts the mission that needs you first, with its state, its facts and what changed', () => {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify({ build: NOW - 30 * 60_000 }))
    missions.data = {
      missions: [
        mission('build', {
          sessions: 3,
          recap: { text: 'You want the fix. Your next step: run the tests.', at: ago(40) },
          lastAsk: { text: 'run the tests', at: ago(20) },
          lastAnswer: { text: 'All 12 tests pass.', at: ago(10) },
          turnTimes: [ago(20), ago(60)],
          edits: [{ path: '/work/app/a.ts', at: ago(10) }, { path: '/work/app/b.ts', at: ago(50) }],
        }),
        mission('backlog', { profile: 'default', branch: null }),
      ],
    }
    feed.agents = [
      { sessionId: 'build', name: 'build', project: '/work/app', state: 'tool', stateSince: ago(1), jobs: [] },
      { sessionId: 'backlog', name: 'backlog', project: '/work/app', state: 'waiting', waitingReason: 'permission',
        stateSince: ago(12), currentTool: { name: 'Bash' }, pane: { id: '%1', createdAt: null }, jobs: [] },
    ]
    render(<MissionsPage />)

    const cards = screen.getAllByRole('listitem')
    expect(cards.map((card) => within(card).getAllByRole('link')[0].textContent)).toEqual(['backlog', 'build'])
    expect(screen.getByText('1 need you · 1 working · 2 missions')).toBeTruthy()

    // The waiting mission: its state with the wait, late; the name opens its terminal.
    const backlog = within(cards[0])
    expect(backlog.getByText('approve Bash · 12 min').className).toContain('is-late')
    expect(backlog.getByRole('link', { name: 'backlog' }).getAttribute('href')).toBe('/claude-code/sessions/backlog?terminal=1')
    expect(backlog.getByText('Not opened yet: 0 prompts, 0 files changed')).toBeTruthy()

    // The working mission: no pane, so the name opens its session page.
    const build = within(cards[1])
    expect(build.getByRole('link', { name: 'build' }).getAttribute('href')).toBe('/claude-code/sessions/build')
    expect(build.getByText('working')).toBeTruthy()
    expect(build.getByText('personal · app · main')).toBeTruthy()
    expect(build.getByText('You want the fix. Your next step: run the tests.')).toBeTruthy()
    expect(build.getByText('40 min ago · 1 prompt after it')).toBeTruthy()
    expect(build.getByText('run the tests')).toBeTruthy()
    expect(build.getByText('All 12 tests pass.')).toBeTruthy()
    expect(build.getByText('Since you last looked: 1 prompt, 1 file changed')).toBeTruthy()
    // The open card lists the files changed since your last look.
    expect(build.getByText('Files')).toBeTruthy()
    expect(build.getByText('/work/app/a.ts')).toBeTruthy()
    expect(build.getByText('3 sessions')).toBeTruthy()
  })

  it('lists the changed files, one a line, at most MISSION_FILES_SHOWN', () => {
    expect(filesText(['src/a.ts', '~/b.md'])).toBe('src/a.ts\n~/b.md')
    const many = Array.from({ length: MISSION_FILES_SHOWN + 3 }, (_, i) => `/work/app/f${i}.ts`)
    const lines = filesText(many).split('\n')
    expect(lines).toHaveLength(MISSION_FILES_SHOWN + 1)
    expect(lines.at(-1)).toBe('and 3 more')
  })

  it('shows a timeline lane for each mission with work in the span, linked like its card', () => {
    missions.data = {
      missions: [
        mission('build', { timeline: { turns: [{ start: ago(30), end: ago(20), byYou: true, text: 'fix it' }], jobs: [] } }),
        mission('old', { timeline: { turns: [{ start: ago(600), end: ago(590), byYou: true, text: 'plan' }], jobs: [] } }),
      ],
    }
    feed.agents = [{ sessionId: 'build', name: 'build', project: '/work/app', state: 'waiting', stateSince: ago(20),
      pane: { id: '%1', createdAt: null }, jobs: [] }]
    render(<MissionsPage />)

    const timeline = within(screen.getByRole('region', { name: 'Timeline' }))
    // The 8 h span by default: the 10 h old work is out of it, so that mission has no lane.
    expect(timeline.getAllByRole('link').map((lane) => lane.getAttribute('href'))).toEqual(['/claude-code/sessions/build?terminal=1'])
    const clock = (minutes: number) => formatClock(new Date(NOW - minutes * 60_000))
    expect(timeline.getByTitle(`${clock(30)}-${clock(20)} · You: fix it`)).toBeTruthy()

    fireEvent.click(timeline.getByRole('button', { name: '24h' }))
    expect(timeline.getAllByRole('link')).toHaveLength(2)
    expect(window.localStorage.getItem(TIMELINE_SPAN_STORAGE_KEY)).toBe('24h')
  })

  it('shows only the missions of the profile picked in the header, in the cards and the timeline', () => {
    const work = { turns: [{ start: ago(30), end: ago(20), byYou: true, text: 'go' }], jobs: [] }
    missions.data = { missions: [mission('mine', { timeline: work }), mission('theirs', { profile: 'org', timeline: work })] }
    useProfileStore.setState({ profile: 'org' })
    render(<MissionsPage />)
    const cards = within(screen.getByRole('list', { name: 'Missions' }))
    expect(cards.getAllByRole('listitem').map((card) => within(card).getAllByRole('link')[0].textContent)).toEqual(['theirs'])
    const lanes = within(screen.getByRole('region', { name: 'Timeline' })).getAllByRole('link')
    expect(lanes.map((lane) => lane.textContent)).toEqual(['theirs'])
    expect(screen.getByText('0 need you · 0 working · 1 mission')).toBeTruthy()
    cleanup()

    useProfileStore.setState({ profile: 'other' })
    render(<MissionsPage />)
    expect(screen.getByText('No missions in the other profile.')).toBeTruthy()
  })

  it('says how to make a mission when there is none, and when the list did not load', () => {
    missions.data = { missions: [] }
    render(<MissionsPage />)
    expect(screen.getByText('No missions.')).toBeTruthy()
    expect(screen.getByText('Name a session with /rename to make it a mission.')).toBeTruthy()
    cleanup()
    missions.data = null
    missions.error = 'Failed to load the missions'
    render(<MissionsPage />)
    expect(screen.getByText('The missions did not load.')).toBeTruthy()
  })

  it('says when nothing is new since your last look', () => {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify({ quiet: NOW }))
    missions.data = { missions: [mission('quiet', { turnTimes: [ago(5)] })] }
    render(<MissionsPage />)
    expect(screen.getByText('Nothing new since you last looked')).toBeTruthy()
    expect(screen.getByText('not running')).toBeTruthy()
  })
})
