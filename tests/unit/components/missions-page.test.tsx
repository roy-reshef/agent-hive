// @vitest-environment jsdom

/**
 * Missions page: one card per mission, the ones that need you first; each
 * card shows its state, the recap, your last prompt, the last reply and what
 * changed since your last look; the name links to the terminal; no missions
 * says how to make one.
 */

import { cleanup, render, screen, within } from '@testing-library/react'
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

import { MissionsPage } from '@/components/missions/missions-page'
import { SEEN_STORAGE_KEY } from '@/lib/hive/seen-sessions'

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const mission = (sessionId: string, fields: Partial<Mission> = {}): Mission => ({
  name: sessionId, profile: 'personal', sessionId, project: '/work/app', branch: 'main', sessions: 1,
  updatedAt: ago(1), recap: null, lastAsk: null, lastAnswer: null, turnTimes: [], edits: [], ...fields,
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
    window.localStorage.clear()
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
      { sessionId: 'build', name: 'build', project: '/work/app', state: 'tool', stateSince: ago(1) },
      { sessionId: 'backlog', name: 'backlog', project: '/work/app', state: 'waiting', waitingReason: 'permission',
        stateSince: ago(12), currentTool: { name: 'Bash' }, pane: { id: '%1', createdAt: null } },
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
    const news = build.getByText('Since you last looked: 1 prompt, 1 file changed')
    expect(news.getAttribute('title')).toBe('/work/app/a.ts')
    expect(build.getByText('3 sessions')).toBeTruthy()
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
