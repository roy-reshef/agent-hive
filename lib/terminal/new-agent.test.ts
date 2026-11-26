/**
 * New agent dialog rule tests.
 *
 * WHY: the dialog must offer the profile you look at, and the directories
 * where your last sessions ran, each once and newest first.
 */

import { describe, expect, it } from 'vitest'
import { NEW_AGENT_TITLE, defaultProfile, newAgentSession, recentDirs } from './new-agent'

describe('defaultProfile', () => {
  it('takes the header filter when it is served, else the first profile', () => {
    expect(defaultProfile(['default', 'personal'], 'personal')).toBe('personal')
    expect(defaultProfile(['default', 'personal'], null)).toBe('default')
    expect(defaultProfile(['default'], 'gone')).toBe('default')
    expect(defaultProfile([], null)).toBe('')
  })
})

describe('newAgentSession', () => {
  it('names a tagged claude by its folder, with the session id from the hook', () => {
    const session = newAgentSession('claude-app-ab12', { running: true, sessionId: 's-1', ready: false, cwd: '/w/app' }, 'claude-code')
    expect(session).toMatchObject({ id: 's-1', name: 'app', project: '/w/app', cwd: '/w/app', status: 'idle', turns: [] })
  })

  it('is "New agent" with the tmux name as id before the hook tagged the pane', () => {
    expect(newAgentSession('claude-app-ab12', null, 'claude-code')).toMatchObject({ id: 'claude-app-ab12', name: NEW_AGENT_TITLE, project: '' })
    const untagged = newAgentSession('claude-app-ab12', { running: true, sessionId: null, ready: false }, 'claude-code')
    expect(untagged).toMatchObject({ id: 'claude-app-ab12', name: NEW_AGENT_TITLE })
    expect(untagged.cwd).toBeUndefined()
  })
})

describe('recentDirs', () => {
  it('keeps the newest first, each once, without empty ones, up to the limit', () => {
    const sessions = [{ cwd: '/w/a' }, { cwd: null }, { cwd: '/w/b' }, { cwd: '/w/a' }, {}, { cwd: '/w/c' }]
    expect(recentDirs(sessions)).toEqual(['/w/a', '/w/b', '/w/c'])
    expect(recentDirs(sessions, 2)).toEqual(['/w/a', '/w/b'])
  })
})
