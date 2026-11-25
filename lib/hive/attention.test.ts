/**
 * Agent attention tests
 *
 * WHY: these rules decide which agent icons ask for you. A wrong rule hides
 * a question, or keeps every finished agent amber all day.
 */

import { describe, expect, it } from 'vitest'
import type { LiveAgent } from '@/types/hive'
import { agentAttention, agentInitials, needsYou, needsYouReason, paneAgents, sessionIdOfPath } from './attention'

const ENDED = '2026-11-15T08:00:00.000Z'
const ENDED_MS = Date.parse(ENDED)

describe('agentAttention', () => {
  it('is working while thinking or using a tool, seen or not', () => {
    expect(agentAttention({ state: 'thinking', stateSince: ENDED }, undefined)).toBe('working')
    expect(agentAttention({ state: 'tool', stateSince: ENDED }, ENDED_MS + 1)).toBe('working')
  })
  it('asks for you on a question even after you looked', () => {
    expect(agentAttention({ state: 'waiting', waitingReason: 'question', stateSince: ENDED }, ENDED_MS + 1)).toBe('question')
  })
  it('asks for you on a permission prompt as on a question', () => {
    expect(agentAttention({ state: 'waiting', waitingReason: 'permission', stateSince: ENDED }, ENDED_MS + 1)).toBe('question')
  })
})

describe('needsYouReason', () => {
  const waiting = (waitingReason: 'question' | 'permission' | 'turn_done' | 'interrupted') =>
    ({ state: 'waiting', waitingReason, stateSince: ENDED }) as const
  it('maps a question, a permission prompt and an unseen turn; nothing else', () => {
    expect(needsYouReason(waiting('question'), undefined)).toBe('question')
    expect(needsYouReason(waiting('permission'), undefined)).toBe('permission')
    expect(needsYouReason(waiting('turn_done'), undefined)).toBe('turn_done')
    expect(needsYouReason(waiting('turn_done'), ENDED_MS + 1)).toBeNull()
    expect(needsYouReason(waiting('interrupted'), undefined)).toBeNull()
    expect(needsYouReason({ state: 'tool', stateSince: ENDED }, undefined)).toBeNull()
  })
  it('shows a finished turn as unseen until you look after it ended', () => {
    const done = { state: 'waiting', waitingReason: 'turn_done', stateSince: ENDED } as const
    expect(agentAttention(done, undefined)).toBe('unseen')
    expect(agentAttention(done, ENDED_MS - 1)).toBe('unseen')
    expect(agentAttention(done, ENDED_MS)).toBe('idle')
  })
  it('treats a waiting agent with no reason as a finished turn', () => {
    expect(agentAttention({ state: 'waiting', stateSince: ENDED }, undefined)).toBe('unseen')
  })
  it('keeps your own stop idle', () => {
    expect(agentAttention({ state: 'waiting', waitingReason: 'interrupted', stateSince: ENDED }, undefined)).toBe('idle')
  })
  it('keeps a new session with no prompt yet idle, such as after /clear', () => {
    expect(agentAttention({ state: 'waiting', waitingReason: 'new_session', stateSince: ENDED }, undefined)).toBe('idle')
  })
  it('counts any look when the turn end time is unknown', () => {
    expect(agentAttention({ state: 'waiting', waitingReason: 'turn_done', stateSince: null }, 1)).toBe('idle')
    expect(agentAttention({ state: 'waiting', waitingReason: 'turn_done', stateSince: null }, undefined)).toBe('unseen')
  })
})

describe('agentAttention: work going on without you', () => {
  const seenDone = { state: 'waiting', waitingReason: 'turn_done', stateSince: ENDED } as const
  const seen = ENDED_MS + 1
  it('is background for a running job, a working subagent or a pending /loop wake-up', () => {
    expect(agentAttention({ ...seenDone, backgroundJobs: 1 }, seen)).toBe('background')
    expect(agentAttention({ ...seenDone, workers: 2 }, seen)).toBe('background')
    expect(agentAttention({ ...seenDone, wakeAt: '2026-11-15T08:05:00.000Z' }, seen)).toBe('background')
    expect(agentAttention({ ...seenDone, backgroundJobs: 0, workers: 0, wakeAt: null }, seen)).toBe('idle')
  })
  it('puts red before yellow before orange', () => {
    expect(agentAttention({ ...seenDone, backgroundJobs: 1 }, undefined)).toBe('unseen')
    expect(agentAttention({ ...seenDone, waitingReason: 'question', backgroundJobs: 1 }, seen)).toBe('question')
    expect(agentAttention({ ...seenDone, state: 'tool', backgroundJobs: 1 }, seen)).toBe('working')
  })
})

describe('agentAttention: muted', () => {
  const waiting = (waitingReason: LiveAgent['waitingReason'], fields = {}) =>
    ({ state: 'waiting', waitingReason, stateSince: ENDED, ...fields }) as const
  it('never asks for you: a question, a permission prompt or an unseen turn is idle', () => {
    expect(agentAttention(waiting('question'), undefined, true)).toBe('idle')
    expect(agentAttention(waiting('permission'), undefined, true)).toBe('idle')
    expect(agentAttention(waiting('turn_done'), undefined, true)).toBe('idle')
  })
  it('still shows its work: working, or background with a job', () => {
    expect(agentAttention({ state: 'tool', stateSince: ENDED }, undefined, true)).toBe('working')
    expect(agentAttention(waiting('question', { backgroundJobs: 1 }), undefined, true)).toBe('background')
  })
  it('gives no reason to need you', () => {
    expect(needsYouReason(waiting('question'), undefined, true)).toBeNull()
    expect(needsYouReason(waiting('turn_done'), undefined, true)).toBeNull()
  })
})

describe('needsYou', () => {
  it('is true only for a question or an unseen turn', () => {
    expect(['working', 'question', 'unseen', 'background', 'idle'].map((a) => needsYou(a as never)))
      .toEqual([false, true, true, false, false])
  })
})

describe('paneAgents', () => {
  const agent = (sessionId: string, pane?: LiveAgent['pane']) => ({ sessionId, pane }) as LiveAgent
  it('keeps only agents with a pane, oldest tmux session first, unknown start last', () => {
    const agents = [
      agent('no-pane'),
      agent('new', { id: '%9', createdAt: '2026-11-15T09:00:00.000Z' }),
      agent('unknown', { id: '%1', createdAt: null }),
      agent('old', { id: '%4', createdAt: '2026-11-15T07:00:00.000Z' }),
    ]
    expect(paneAgents(agents).map((a) => a.sessionId)).toEqual(['old', 'new', 'unknown'])
  })
  it('orders panes of the same start by pane number', () => {
    const at = '2026-11-15T07:00:00.000Z'
    const agents = [agent('b', { id: '%12', createdAt: at }), agent('a', { id: '%3', createdAt: at })]
    expect(paneAgents(agents).map((a) => a.sessionId)).toEqual(['a', 'b'])
  })
})

describe('agentInitials', () => {
  it('takes the first letters of two words, or the first two of one word', () => {
    expect(agentInitials('pest control')).toBe('PC')
    expect(agentInitials('agent-hive')).toBe('AH')
    expect(agentInitials('ongoing')).toBe('ON')
    expect(agentInitials('x')).toBe('X')
    expect(agentInitials('  ')).toBe('?')
  })
})

describe('sessionIdOfPath', () => {
  const base = '/claude-code/sessions'
  it('reads the session id of a session page', () => {
    expect(sessionIdOfPath('/claude-code/sessions/abc', base)).toBe('abc')
    expect(sessionIdOfPath('/claude-code/sessions/claude-agent%3A1', base)).toBe('claude-agent:1')
  })
  it('is null on other pages', () => {
    expect(sessionIdOfPath('/claude-code/sessions', base)).toBeNull()
    expect(sessionIdOfPath('/claude-code/hive', base)).toBeNull()
  })
})
