// @vitest-environment jsdom

/**
 * Sidebar agents test
 *
 * WHY: the icons are how you see every agent while you work in one terminal.
 * Each must show its state and link to its terminal.
 */

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { attentionText, factoryText, SidebarAgents } from '@/components/shell/sidebar-agents'
import type { LiveAgent } from '@/types/hive'

const NOW = Date.parse('2026-11-15T08:10:00.000Z')

// A folder of its own for each session, still labeled "app": agents in one folder get the collision mark.
const agent = (over: Partial<LiveAgent>): LiveAgent => ({
  sessionId: 's', project: `/home/me/dev/${over.sessionId ?? 's'}/app`, name: '', profile: 'personal', turns: 1,
  startedAt: null, updatedAt: null, state: 'thinking', stateSince: '2026-11-15T08:07:00.000Z',
  recentTools: [], skills: [], workers: 0, workerAgents: [], lastCompactionAt: null,
  outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [], ...over,
})

const renderAgents = (agents: LiveAgent[], activeSessionId: string | null = null, profiles?: string[], muted = {}) =>
  render(
    <SidebarAgents
      agents={agents}
      seen={{}}
      muted={muted}
      activeSessionId={activeSessionId}
      sessionHref={(id) => `/claude-code/sessions/${encodeURIComponent(id)}`}
      toolHref={(path) => `/claude-code${path}`}
      nowMs={NOW}
      profiles={profiles}
    />,
  )

/** The --profile color of each icon tile, in order, with its has-profile class; '' for a tile without one. */
const iconColors = () =>
  [...document.querySelectorAll<HTMLElement>('.sidebar-agent')].map((el) =>
    `${el.style.getPropertyValue('--profile')}${el.classList.contains('has-profile') ? ' has-profile' : ''}`)

describe('SidebarAgents', () => {
  afterEach(() => cleanup())

  it('puts each icon on a tile in the color of its profile', () => {
    renderAgents([
      agent({ sessionId: 'a', profile: 'personal', pane: { id: '%1', createdAt: '2026-11-15T07:00:00.000Z' } }),
      agent({ sessionId: 'b', profile: 'org', pane: { id: '%2', createdAt: '2026-11-15T08:00:00.000Z' } }),
      agent({ sessionId: 'c', profile: undefined, pane: { id: '%3', createdAt: '2026-11-15T09:00:00.000Z' } }),
    ], null, ['personal', 'org'])
    expect(iconColors()).toEqual(['var(--accent) has-profile', 'var(--cat-cyan) has-profile', ''])
  })

  it('colors no tile with a single profile', () => {
    renderAgents([agent({ pane: { id: '%1', createdAt: null } })], null, ['personal'])
    expect(iconColors()).toEqual([''])
  })

  it('shows nothing when no agent runs in agenthive tmux', () => {
    const { container } = renderAgents([agent({ pane: undefined })])
    expect(container.innerHTML).toBe('')
  })

  it('marks the loop agent of a work item, with the item and where its plan is in words', () => {
    renderAgents([agent({
      sessionId: 'f', name: '## Work item', pane: { id: '%1', createdAt: null },
      factory: { id: 'RES-1-ab12', key: 'RES-1', title: 'Add a button', plan: 'open', repos: [{ path: 'app', kind: 'existing', ready: false }],
        rules: [], loops: { planCritic: 0, codeCritic: 0, checkFails: 0 },
      },
    })])
    const link = screen.getByRole('link')
    expect(link.textContent).toBe('AA')
    expect(link.getAttribute('title')).toBe('RES-1: Add a button\napp · personal\nwork item, plan not approved\nthinking for 3 min')
    expect(link.getAttribute('aria-label')).toBe('RES-1: Add a button: work item, plan not approved, thinking')
    expect(document.querySelector('.sidebar-agent-factory')).not.toBeNull()
  })

  it('says where the plan of a work item is in words', () => {
    expect(factoryText({ plan: 'none' })).toBe('work item')
    expect(factoryText({ plan: 'preparing' })).toBe('work item, making worktrees')
    expect(factoryText({ plan: 'ready' })).toBe('work item, worktrees ready')
    expect(factoryText({ plan: 'error' })).toBe('work item, a worktree failed')
  })

  it('shows one icon per pane, oldest first, linked to its terminal', () => {
    renderAgents([
      agent({ sessionId: 'b', name: 'pest control', pane: { id: '%2', createdAt: '2026-11-15T08:00:00.000Z' } }),
      agent({ sessionId: 'a', name: 'ongoing', pane: { id: '%1', createdAt: '2026-11-15T07:00:00.000Z' } }),
      agent({ sessionId: 'c', name: 'no tmux' }),
    ])
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['ON', 'PC'])
    expect(links[0].getAttribute('href')).toBe('/claude-code/sessions/a?terminal=1')
    expect(links[0].getAttribute('title')).toBe('ongoing\napp · personal\nthinking for 3 min')
  })

  it('marks the agents that share a folder, and names the other one', () => {
    renderAgents([
      agent({ sessionId: 'a', name: 'ongoing', project: '/work/app', pane: { id: '%1', createdAt: null } }),
      agent({ sessionId: 'b', name: 'backlog', project: '/work/app', pane: { id: '%2', createdAt: null } }),
      agent({ sessionId: 'c', name: 'api', project: '/work/api', pane: { id: '%3', createdAt: null } }),
    ])
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.querySelector('.sidebar-agent-collision') !== null)).toEqual([true, true, false])
    expect(links[0].getAttribute('title')).toContain('same folder as backlog')
    expect(links[1].getAttribute('aria-label')).toBe('backlog: thinking, same folder as ongoing')
  })

  it('links a claude with no transcript yet to its New agent page, labeled with its folder', () => {
    renderAgents([agent({ sessionId: 'fresh', project: '/home/me/dev/pest-control', state: 'waiting', waitingReason: 'new_session',
      newAgentName: 'claude-pest-control-4880', pane: { id: '%1', createdAt: null } })])
    const link = screen.getByRole('link')
    expect(link.textContent).toBe('PC')
    expect(link.getAttribute('href')).toBe('/claude-code/agents/claude-pest-control-4880')
    expect(link.getAttribute('title')).toContain('idle, new session')
  })

  it('shows the state as a ring class, a "?" on a question, and marks the open session', () => {
    renderAgents([
      agent({ sessionId: 'w', name: 'work', state: 'tool', pane: { id: '%1', createdAt: null } }),
      agent({ sessionId: 'q', name: 'ask', state: 'waiting', waitingReason: 'question', pane: { id: '%2', createdAt: null } }),
      agent({ sessionId: 'u', name: 'done', state: 'waiting', waitingReason: 'turn_done', pane: { id: '%3', createdAt: null } }),
      agent({ sessionId: 'b', name: 'build', state: 'waiting', waitingReason: 'interrupted', backgroundJobs: 1, pane: { id: '%4', createdAt: null } }),
      agent({ sessionId: 'i', name: 'rest', state: 'waiting', waitingReason: 'interrupted', pane: { id: '%5', createdAt: null } }),
    ], 'w')
    const work = screen.getByLabelText('work: thinking')
    expect(work.classList).toContain('is-working')
    expect(work.classList).toContain('is-active')
    const ask = screen.getByLabelText('ask: asked you a question')
    expect(ask.classList).toContain('is-question')
    expect(ask.querySelector('.sidebar-agent-badge')?.textContent).toBe('?')
    const done = screen.getByLabelText('done: turn done, not seen')
    expect(done.classList).toContain('is-unseen')
    expect(done.querySelector('.sidebar-agent-badge')).toBeNull()
    expect(screen.getByLabelText('build: waiting on 1 background job').classList).toContain('is-background')
    expect(screen.getByLabelText('rest: idle, stopped by you').classList).toContain('is-idle')
  })
})

describe('SidebarAgents: muted', () => {
  afterEach(() => cleanup())

  it('shows no red and no "?", a stop sign, and the real state in the words', () => {
    renderAgents([
      agent({ sessionId: 'q', name: 'ask', state: 'waiting', waitingReason: 'question', pane: { id: '%1', createdAt: null } }),
      agent({ sessionId: 'b', name: 'build', state: 'waiting', waitingReason: 'turn_done', backgroundJobs: 1, pane: { id: '%2', createdAt: null } }),
      agent({ sessionId: 'w', name: 'work', state: 'tool', pane: { id: '%3', createdAt: null } }),
    ], null, undefined, { q: 1, b: 1, w: 1 })
    const ask = screen.getByLabelText('ask: asked you a question, notifications off')
    expect(ask.classList).toContain('is-idle')
    expect(ask.querySelector('.sidebar-agent-badge')).toBeNull()
    expect(ask.querySelector('.sidebar-agent-muted')).not.toBeNull()
    expect(ask.getAttribute('title')).toBe('ask\napp · personal\nasked you a question for 3 min\nnotifications off')
    expect(screen.getByLabelText('build: turn done, not seen, notifications off').classList).toContain('is-background')
    expect(screen.getByLabelText('work: thinking, notifications off').classList).toContain('is-working')
  })

  it('shows no stop sign on an agent that is not muted', () => {
    renderAgents([agent({ sessionId: 'q', state: 'waiting', waitingReason: 'question', pane: { id: '%1', createdAt: null } })], null, undefined, { other: 1 })
    expect(document.querySelector('.sidebar-agent-muted')).toBeNull()
    expect(document.querySelector('.sidebar-agent-badge')?.textContent).toBe('?')
  })
})

describe('attentionText', () => {
  it('tells a permission prompt from a question', () => {
    expect(attentionText({ state: 'waiting', waitingReason: 'permission' }, 'question')).toBe('waits for your approval')
    expect(attentionText({ state: 'waiting', waitingReason: 'question' }, 'question')).toBe('asked you a question')
  })
  it('names the tool family while a tool runs, and your own stop', () => {
    const tool = { id: 't', name: 'Bash', family: 'Shell', input: 'ls', status: 'pending', at: null } as const
    expect(attentionText({ state: 'tool', currentTool: tool }, 'working')).toBe('using Shell')
    expect(attentionText({ state: 'waiting', waitingReason: 'interrupted' }, 'idle')).toBe('idle, stopped by you')
    expect(attentionText({ state: 'waiting', waitingReason: 'new_session' }, 'idle')).toBe('idle, new session')
    expect(attentionText({ state: 'waiting', waitingReason: 'turn_done' }, 'idle')).toBe('idle')
  })
  it('lists the work going on without you', () => {
    const wakeAt = new Date(2026, 10, 15, 10, 35).toISOString()
    expect(attentionText({ state: 'waiting', backgroundJobs: 2, workers: 1, wakeAt }, 'background'))
      .toBe('waiting on 2 background jobs, 1 subagent, a /loop wake-up at 10:35')
  })
})
