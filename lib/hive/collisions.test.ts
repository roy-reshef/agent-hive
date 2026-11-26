/**
 * Collision warning rule tests
 *
 * WHY: a missing warning lets two agents overwrite each other's files; a
 * false one teaches you to ignore it.
 */

import { describe, expect, it } from 'vitest'
import type { LiveAgent } from '@/types/hive'
import { collisionText, sameFolderAgents } from './collisions'

/** A live agent with only the fields the rule reads. */
const agent = (sessionId: string, project: string, name = sessionId): LiveAgent =>
  ({ sessionId, project, name }) as LiveAgent

/** The rule as session id -> the session ids of the others. */
const ids = (agents: LiveAgent[]) =>
  Object.fromEntries([...sameFolderAgents(agents)].map(([id, others]) => [id, others.map((o) => o.sessionId)]))

describe('sameFolderAgents', () => {
  it('warns both agents in the same folder, and each sees the others', () => {
    expect(ids([agent('a', '/work/app'), agent('b', '/work/app'), agent('c', '/work/app'), agent('d', '/work/api')])).toEqual({
      a: ['b', 'c'], b: ['a', 'c'], c: ['a', 'b'],
    })
  })

  it('does not warn agents in different worktrees of one repo', () => {
    expect(ids([agent('a', '/work/app'), agent('b', '/work/app-worktrees/fix')])).toEqual({})
  })

  it('stops the warning when the other agent is no longer live', () => {
    expect(ids([agent('a', '/work/app')])).toEqual({})
  })

  it('skips an agent with no folder', () => {
    expect(ids([agent('a', ''), agent('b', '')])).toEqual({})
  })
})

describe('collisionText', () => {
  it('names the other agents, with the folder when one has no name', () => {
    expect(collisionText([agent('a', '/work/app', 'ongoing'), agent('b', '/work/app', '')])).toBe('same folder as ongoing, app')
  })
})
