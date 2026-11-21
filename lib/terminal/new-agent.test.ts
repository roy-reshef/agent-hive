/**
 * New agent dialog rule tests.
 *
 * WHY: the dialog must offer the profile you look at, and the directories
 * where your last sessions ran, each once and newest first.
 */

import { describe, expect, it } from 'vitest'
import { defaultProfile, recentDirs } from './new-agent'

describe('defaultProfile', () => {
  it('takes the header filter when it is served, else the first profile', () => {
    expect(defaultProfile(['default', 'personal'], 'personal')).toBe('personal')
    expect(defaultProfile(['default', 'personal'], null)).toBe('default')
    expect(defaultProfile(['default'], 'gone')).toBe('default')
    expect(defaultProfile([], null)).toBe('')
  })
})

describe('recentDirs', () => {
  it('keeps the newest first, each once, without empty ones, up to the limit', () => {
    const sessions = [{ cwd: '/w/a' }, { cwd: null }, { cwd: '/w/b' }, { cwd: '/w/a' }, {}, { cwd: '/w/c' }]
    expect(recentDirs(sessions)).toEqual(['/w/a', '/w/b', '/w/c'])
    expect(recentDirs(sessions, 2)).toEqual(['/w/a', '/w/b'])
  })
})
