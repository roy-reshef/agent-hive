/**
 * Agent alert rules: a wait sends once, after the wait time, only when its
 * reason is on, never for the agent you look at, never for old waits.
 */

import { describe, expect, it } from 'vitest'
import type { LiveAgent } from '@/types/hive'
import { agentWaits, alertContent, endedKeys, planAlerts, type AlertSettings, type AgentWait } from './alerts'

const OPENED_MS = Date.parse('2026-11-21T10:00:00.000Z')
const AFTER_OPEN = '2026-11-21T10:01:00.000Z'
const AFTER_OPEN_MS = Date.parse(AFTER_OPEN)

const SETTINGS: AlertSettings = { on: true, question: true, permission: true, turnDone: false, waitMs: 15_000, details: true }

/** A live agent with only the fields the rules read. */
const agent = (fields: Partial<LiveAgent>): LiveAgent => ({
  sessionId: 's1', project: '/work/app', name: 'pest control', profile: 'personal',
  state: 'waiting', waitingReason: 'question', stateSince: AFTER_OPEN, ...fields,
}) as LiveAgent

const plan = (waits: AgentWait[], overrides: Partial<Parameters<typeof planAlerts>[0]> = {}) => planAlerts({
  waits, handled: new Set(), settings: SETTINGS, attendedSessionId: null, openedAtMs: OPENED_MS, nowMs: AFTER_OPEN_MS + 15_000, ...overrides,
})

describe('agentWaits', () => {
  it('keys a wait by session, reason and start, so a new tool call is a new wait', () => {
    const waits = agentWaits([agent({}), agent({ sessionId: 's2', state: 'thinking', waitingReason: undefined })], {})
    expect(waits).toHaveLength(1)
    expect(waits[0]).toMatchObject({ key: `s1|question|${AFTER_OPEN}`, reason: 'question', sinceMs: AFTER_OPEN_MS })
  })
  it('gives NaN as the start of a wait with no time', () => {
    expect(agentWaits([agent({ stateSince: null })], {})[0]).toMatchObject({ key: 's1|question|', sinceMs: NaN })
  })
  it('gives no wait for a muted session', () => {
    const waits = agentWaits([agent({}), agent({ sessionId: 's2' })], {}, { s1: 1 })
    expect(waits.map((wait) => wait.agent.sessionId)).toEqual(['s2'])
  })
})

describe('planAlerts', () => {
  const [wait] = agentWaits([agent({})], {})

  it('sends a wait when it lasted the wait time', () => {
    expect(plan([wait])).toEqual({ send: [wait], drop: [], nextAtMs: null })
  })
  it('looks again when the next wait is due, and sends nothing before', () => {
    expect(plan([wait], { nowMs: AFTER_OPEN_MS + 5_000 })).toEqual({ send: [], drop: [], nextAtMs: AFTER_OPEN_MS + 15_000 })
  })
  it('sends at once with no wait time', () => {
    expect(plan([wait], { nowMs: AFTER_OPEN_MS, settings: { ...SETTINGS, waitMs: 0 } }).send).toEqual([wait])
  })
  it('skips a handled wait', () => {
    expect(plan([wait], { handled: new Set([wait.key]) })).toEqual({ send: [], drop: [], nextAtMs: null })
  })
  it('drops a wait when notifications or its reason are off', () => {
    expect(plan([wait], { settings: { ...SETTINGS, on: false } }).drop).toEqual([wait.key])
    expect(plan([wait], { settings: { ...SETTINGS, question: false } }).drop).toEqual([wait.key])
    const [done] = agentWaits([agent({ waitingReason: 'turn_done' })], {})
    expect(plan([done]).drop).toEqual([done.key])
    expect(plan([done], { settings: { ...SETTINGS, turnDone: true } }).send).toEqual([done])
  })
  it('drops the wait of the agent whose page is open and in focus', () => {
    expect(plan([wait], { attendedSessionId: 's1' }).drop).toEqual([wait.key])
  })
  it('drops a wait that began before the page opened', () => {
    const [old] = agentWaits([agent({ stateSince: '2026-11-21T09:59:00.000Z' })], {})
    expect(plan([old]).drop).toEqual([old.key])
  })
  it('counts a wait with no start time from when the page opened', () => {
    const [timeless] = agentWaits([agent({ stateSince: null })], {})
    expect(plan([timeless], { nowMs: OPENED_MS + 14_000 }).nextAtMs).toBe(OPENED_MS + 15_000)
    expect(plan([timeless], { nowMs: OPENED_MS + 15_000 }).send).toEqual([timeless])
  })
})

describe('endedKeys', () => {
  it('lists the open keys whose wait is over', () => {
    const waits = agentWaits([agent({})], {})
    expect(endedKeys([waits[0].key, 'gone|question|x'], waits)).toEqual(['gone|question|x'])
  })
})

describe('alertContent', () => {
  const tool = { id: 't', name: 'Bash', family: 'Shell', input: 'npm test', status: 'pending', at: null } as const

  it('names the agent and the reason, with the project and profile', () => {
    const [question] = agentWaits([agent({})], {})
    expect(alertContent(question, true)).toEqual({ title: 'pest control asks you a question', body: 'app · personal' })
    const [done] = agentWaits([agent({ waitingReason: 'turn_done', profile: undefined })], {})
    expect(alertContent(done, true)).toEqual({ title: 'pest control finished its turn', body: 'app' })
  })
  it('gives the tool and its input for a permission prompt', () => {
    const [permission] = agentWaits([agent({ waitingReason: 'permission', currentTool: tool })], {})
    expect(alertContent(permission, true)).toEqual({ title: 'pest control: approve Bash', body: 'npm test\napp · personal' })
  })
  it('shows only the agent name without details', () => {
    const [permission] = agentWaits([agent({ waitingReason: 'permission', currentTool: tool })], {})
    expect(alertContent(permission, false)).toEqual({ title: 'pest control needs you', body: '' })
  })
})
