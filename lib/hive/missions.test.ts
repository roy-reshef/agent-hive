/**
 * Missions page rules: the state of each mission, the card order, and what
 * changed since you last looked.
 */

import { describe, expect, it } from 'vitest'
import { agentLabel } from '@/components/hive/hive-model'
import type { LiveAgent } from '@/types/hive'
import type { Mission } from '@/types/missions'
import { countText, isLate, MISSION_LATE_MS, missionKey, missionName, missionRows, missionState, needsYouState, pinnedRows, resumesOnPress, stateText } from './missions'

const NOW = Date.parse('2026-11-22T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const MIN = 60_000

/** A mission with only the fields the rules read. */
const mission = (sessionId: string, fields: Partial<Mission> = {}): Mission => ({
  name: sessionId, profile: 'personal', sessionId, project: '/work/app', branch: null, sessions: 1,
  updatedAt: ago(0), recap: null, lastAsk: null, lastAnswer: null, turnTimes: [], edits: [], timeline: { turns: [], jobs: [] }, ...fields,
})

/** A live agent with only the fields the rules read. */
const agent = (sessionId: string, fields: Partial<LiveAgent>): LiveAgent =>
  ({ sessionId, name: sessionId, project: '/work/app', state: 'waiting', stateSince: ago(0), ...fields }) as LiveAgent

describe('missionState', () => {
  it('uses the sidebar rule for who needs you, then working, idle and ended', () => {
    expect(missionState(agent('a', { waitingReason: 'permission' }), undefined)).toBe('permission')
    expect(missionState(agent('a', { waitingReason: 'question' }), undefined)).toBe('question')
    expect(missionState(agent('a', { waitingReason: 'turn_done', stateSince: ago(MIN) }), undefined)).toBe('turn_done')
    expect(missionState(agent('a', { waitingReason: 'turn_done', stateSince: ago(MIN) }), NOW)).toBe('idle')
    expect(missionState(agent('a', { state: 'tool' }), undefined)).toBe('working')
    expect(missionState(null, undefined)).toBe('ended')
  })

  it('tells the states that wait for you', () => {
    expect(['question', 'permission', 'turn_done', 'working', 'idle', 'ended'].map((s) => needsYouState(s as never)))
      .toEqual([true, true, true, false, false, false])
  })
})

describe('missionRows: unnamed sessions', () => {
  it('keeps an unnamed session while it runs in a pane or needs you', () => {
    const rows = missionRows(
      [
        mission('named'), mission('asks', { unnamed: true }), mission('in-pane', { unnamed: true }),
        mission('works', { unnamed: true }), mission('gone', { unnamed: true }),
      ],
      [
        agent('named', { state: 'tool' }),
        agent('asks', { waitingReason: 'question' }),
        agent('in-pane', { waitingReason: 'turn_done', pane: { id: '%1', createdAt: null } }),
        agent('works', { state: 'tool' }),
      ],
      { 'in-pane': NOW },
      NOW,
    )
    expect(rows.map((r) => [r.mission.sessionId, r.state])).toEqual([['asks', 'question'], ['named', 'working'], ['in-pane', 'idle']])
  })
})

describe('missionRows: agents in a pane that no mission lists', () => {
  const pane = (id: string) => ({ id, createdAt: null })

  it('gives each one a row from the live feed, with the name the sidebar shows, after the missions', () => {
    const agents = [
      agent('new', { name: '', project: '/work/pest-control', waitingReason: 'new_session', pane: pane('%3'), newAgentName: 'claude-ab12' }),
      agent('older', { name: 'Fix the build', profile: 'personal', branch: 'main', pane: pane('%2') }),
      agent('listed', { pane: pane('%1') }),
      agent('no-pane', { state: 'tool' }),
    ]
    const rows = missionRows([mission('listed')], agents, {}, NOW)
    expect(rows.map((r) => [r.mission.sessionId, missionName(r.mission), r.liveOnly ?? false])).toEqual([
      ['listed', 'listed', false], ['older', 'Fix the build', true], ['new', 'pest-control', true],
    ])
    expect(rows.slice(1).map((r) => missionName(r.mission))).toEqual([agents[1], agents[0]].map(agentLabel))
    expect(rows[1].mission).toMatchObject({ profile: 'personal', project: '/work/app', branch: 'main', turnTimes: [], edits: [] })
    expect(rows[2].mission.profile).toBe('')
  })

  it('puts it first when it needs you, and keys it apart from a mission with the same name', () => {
    const rows = missionRows(
      [mission('newest', { name: 'app' })],
      [agent('older', { name: 'app', waitingReason: 'question', pane: pane('%2') })],
      {},
      NOW,
    )
    expect(rows.map((r) => r.mission.sessionId)).toEqual(['older', 'newest'])
    expect(rows.map((r) => missionKey(r.mission))).toEqual(['older', 'personal\napp'])
  })
})

describe('pinned missions', () => {
  it('keeps a pinned unnamed session that does not need you', () => {
    const rows = missionRows([mission('t', { unnamed: true, pinnedAt: ago(MIN) }), mission('u', { unnamed: true })], [], {}, NOW)
    expect(rows.map((row) => row.mission.sessionId)).toEqual(['t'])
  })

  it('puts the shelf in pin order, oldest pin first', () => {
    const rows = missionRows([mission('b', { pinnedAt: ago(MIN) }), mission('a', { pinnedAt: ago(2 * MIN) }), mission('c')], [], {}, NOW)
    expect(pinnedRows(rows).map((row) => row.mission.sessionId)).toEqual(['a', 'b'])
  })

  it('resumes on press only a pinned mission whose claude does not run in agenthive tmux', () => {
    const rows = missionRows(
      [mission('stopped', { pinnedAt: ago(MIN) }), mission('in-pane', { pinnedAt: ago(MIN) }), mission('plain')],
      [agent('in-pane', { pane: { id: '%1', createdAt: null } })],
      {},
      NOW,
    )
    const of = (id: string) => rows.find((row) => row.mission.sessionId === id)!
    expect([of('stopped'), of('in-pane'), of('plain')].map(resumesOnPress)).toEqual([true, false, false])
  })
})

describe('missionName and missionKey', () => {
  it('shows the name, else the folder; keys an unnamed session by its id', () => {
    expect(missionName(mission('a', { name: 'Fix the build' }))).toBe('Fix the build')
    expect(missionName(mission('a', { name: '', project: '/work/pest-control' }))).toBe('pest-control')
    expect(missionKey(mission('a', { name: 'app' }))).toBe('personal\napp')
    expect(missionKey(mission('a', { name: 'app', unnamed: true }))).toBe('a')
  })
})

describe('missionRows', () => {
  it('puts the missions that need you first, longest wait first, and keeps the order of the rest', () => {
    const rows = missionRows(
      [mission('ended'), mission('work'), mission('short'), mission('long'), mission('idle')],
      [
        agent('work', { state: 'tool' }),
        agent('short', { waitingReason: 'permission', stateSince: ago(MIN) }),
        agent('long', { waitingReason: 'question', stateSince: ago(10 * MIN) }),
        agent('idle', { waitingReason: 'turn_done', stateSince: ago(5 * MIN) }),
      ],
      { idle: NOW },
      NOW,
    )
    expect(rows.map((r) => [r.mission.sessionId, r.state, r.waitMs])).toEqual([
      ['long', 'question', 10 * MIN],
      ['short', 'permission', MIN],
      ['ended', 'ended', null],
      ['work', 'working', null],
      ['idle', 'idle', null],
    ])
  })

  it('counts your prompts and the files changed after your last look, and all of them before a first look', () => {
    const m = mission('a', {
      turnTimes: [ago(MIN), ago(20 * MIN), ago(60 * MIN)],
      edits: [{ path: '/b.ts', at: ago(2 * MIN) }, { path: '/a.ts', at: ago(50 * MIN) }],
      recap: { text: 'You want X.', at: ago(30 * MIN) },
    })
    const [seen] = missionRows([m], [], { a: NOW - 30 * MIN }, NOW)
    expect(seen.news).toEqual({ prompts: 2, files: 1, seenAtMs: NOW - 30 * MIN })
    expect(seen.promptsAfterRecap).toBe(2)
    const [never] = missionRows([m], [], {}, NOW)
    expect(never.news).toEqual({ prompts: 3, files: 2, seenAtMs: null })
  })

  it('never puts a muted mission first, and marks its row as muted', () => {
    const rows = missionRows(
      [mission('work'), mission('quiet')],
      [agent('work', { state: 'tool' }), agent('quiet', { waitingReason: 'question', stateSince: ago(10 * MIN) })],
      {},
      NOW,
      { quiet: NOW },
    )
    expect(rows.map((r) => [r.mission.sessionId, r.state, r.waitMs, r.muted])).toEqual([
      ['work', 'working', null, false],
      ['quiet', 'idle', null, true],
    ])
  })

  it('gives no recap count without a recap time', () => {
    expect(missionRows([mission('a', { recap: { text: 'x', at: null } })], [], {}, NOW)[0].promptsAfterRecap).toBeNull()
  })
})

describe('isLate and stateText', () => {
  it('is late from 5 min of waiting', () => {
    const [row] = missionRows([mission('a')], [agent('a', { waitingReason: 'question', stateSince: ago(MISSION_LATE_MS) })], {}, NOW)
    expect(isLate(row)).toBe(true)
    expect(isLate({ ...row, waitMs: MISSION_LATE_MS - 1 })).toBe(false)
    expect(isLate({ ...row, waitMs: null })).toBe(false)
  })

  it('names the tool to approve', () => {
    const [row] = missionRows([mission('a')], [agent('a', { waitingReason: 'permission', currentTool: { name: 'Edit' } as never })], {}, NOW)
    expect(stateText(row)).toBe('approve Edit')
    expect(stateText({ ...row, agent: null })).toBe('approve a tool')
    expect(stateText({ ...row, state: 'ended' })).toBe('not running')
  })

  it('says "notifications off" for a muted mission, with no wait in the words', () => {
    const [row] = missionRows([mission('a')], [agent('a', { waitingReason: 'question' })], {}, NOW, { a: NOW })
    expect(stateText(row)).toBe('notifications off')
    expect(stateText({ ...row, state: 'working' })).toBe('working, notifications off')
    expect(stateText({ ...row, state: 'ended' })).toBe('not running')
  })

  it('writes a count with its noun', () => {
    expect(countText(1, 'prompt', 'prompts')).toBe('1 prompt')
    expect(countText(0, 'prompt', 'prompts')).toBe('0 prompts')
  })
})
