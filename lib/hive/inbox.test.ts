/**
 * Attention inbox rules: only the agents that need you, longest wait first,
 * with the wait time and the reason in words.
 */

import { describe, expect, it } from 'vitest'
import type { LiveAgent } from '@/types/hive'
import { inboxRows, INBOX_LATE_MS, isLate, reasonText } from './inbox'

const NOW = Date.parse('2026-11-21T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()

/** A live agent with only the fields the rules read. */
const agent = (sessionId: string, fields: Partial<LiveAgent>): LiveAgent =>
  ({ sessionId, name: sessionId, project: '/work/app', state: 'waiting', stateSince: ago(0), ...fields }) as LiveAgent

describe('inboxRows', () => {
  it('keeps a question, a permission prompt and an unseen turn; drops the rest', () => {
    const rows = inboxRows([
      agent('q', { waitingReason: 'question' }),
      agent('p', { waitingReason: 'permission' }),
      agent('t', { waitingReason: 'turn_done' }),
      agent('seen', { waitingReason: 'turn_done', stateSince: ago(60_000) }),
      agent('stop', { waitingReason: 'interrupted' }),
      agent('new', { waitingReason: 'new_session' }),
      agent('work', { state: 'tool' }),
    ], { seen: NOW }, NOW)
    expect(rows.map((r) => [r.agent.sessionId, r.reason])).toEqual([['q', 'question'], ['p', 'permission'], ['t', 'turn_done']])
  })

  it('puts the longest wait first and a wait with no start time last', () => {
    const rows = inboxRows([
      agent('short', { waitingReason: 'question', stateSince: ago(30_000) }),
      agent('unknown', { waitingReason: 'question', stateSince: null }),
      agent('long', { waitingReason: 'permission', stateSince: ago(600_000) }),
    ], {}, NOW)
    expect(rows.map((r) => [r.agent.sessionId, r.waitMs])).toEqual([['long', 600_000], ['short', 30_000], ['unknown', null]])
  })

  it('never gives a negative wait when the start is a little in the future', () => {
    expect(inboxRows([agent('q', { waitingReason: 'question', stateSince: ago(-2_000) })], {}, NOW)[0].waitMs).toBe(0)
  })
})

describe('isLate', () => {
  it('is true from the late threshold on', () => {
    const [row] = inboxRows([agent('q', { waitingReason: 'question', stateSince: ago(INBOX_LATE_MS) })], {}, NOW)
    expect(isLate(row)).toBe(true)
    expect(isLate({ ...row, waitMs: INBOX_LATE_MS - 1 })).toBe(false)
    expect(isLate({ ...row, waitMs: null })).toBe(false)
  })
})

describe('reasonText', () => {
  it('names what the agent needs, with the tool for a permission prompt', () => {
    const tool = { id: 't', name: 'Bash', family: 'Shell', input: 'npm test', status: 'pending', at: null } as const
    const rows = inboxRows([
      agent('q', { waitingReason: 'question' }),
      agent('p', { waitingReason: 'permission', currentTool: tool }),
      agent('t', { waitingReason: 'turn_done' }),
    ], {}, NOW)
    expect(rows.map(reasonText)).toEqual(['asks you a question', 'approve Bash', 'turn done, not seen'])
  })
})
