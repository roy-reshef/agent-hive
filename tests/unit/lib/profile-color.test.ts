/**
 * Profile color tests
 *
 * WHY: a profile's color comes from the configured profile order, so two
 * profiles never share a color (a hash of the name could), and every page
 * (picker, sidebar, top rows, Hive bees) shows the same color for it.
 */

import { describe, expect, it } from 'vitest'
import { PROFILE_TOKENS, profileColorStyle, profileToken } from '@/lib/profiles/profile-color'

describe('profileToken', () => {
  it('gives each profile the color of its place in the list', () => {
    expect(profileToken('personal', ['personal', 'default'])).toBe('--accent')
    expect(profileToken('default', ['personal', 'default'])).toBe('--cat-cyan')
  })

  it('gives six profiles six different colors', () => {
    const profiles = ['a', 'b', 'c', 'd', 'e', 'f']
    expect(new Set(profiles.map((p) => profileToken(p, profiles))).size).toBe(6)
  })

  it('starts again at the first color after the sixth profile', () => {
    const profiles = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    expect(profileToken('g', profiles)).toBe(PROFILE_TOKENS[0])
  })

  it('gives the first color while the list loads or the profile is unknown', () => {
    expect(profileToken('personal', [])).toBe('--accent')
    expect(profileToken(undefined, ['personal', 'default'])).toBe('--accent')
    expect(profileToken('other', ['personal', 'default'])).toBe('--accent')
  })

  it('uses no honey, error or crown color', () => {
    for (const token of ['--cat-amber', '--cat-orange', '--cat-red', '--cat-lime', '--destructive']) {
      expect(PROFILE_TOKENS).not.toContain(token)
    }
  })

  it('keeps the idle green out of the first five profiles', () => {
    expect(PROFILE_TOKENS.slice(0, 5)).not.toContain('--cat-green')
  })
})

describe('profileColorStyle', () => {
  it('sets --profile to the color of the profile', () => {
    expect(profileColorStyle('default', ['personal', 'default'])).toEqual({ '--profile': 'var(--cat-cyan)' })
  })

  it('gives no tint with fewer than two profiles', () => {
    expect(profileColorStyle('personal', ['personal'])).toBeUndefined()
    expect(profileColorStyle('personal', [])).toBeUndefined()
  })

  it('gives no tint when the profile is missing or not configured', () => {
    expect(profileColorStyle(undefined, ['personal', 'default'])).toBeUndefined()
    expect(profileColorStyle('other', ['personal', 'default'])).toBeUndefined()
  })
})
