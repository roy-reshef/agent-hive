/**
 * Hive palette tests
 *
 * WHY: a profile's bee color comes from the configured profile order, so two
 * profiles never share a color (a hash of the name could), and the scene and
 * the legend agree.
 */

import { describe, expect, it } from 'vitest'
import { PROFILE_TOKENS, profileToken } from '@/components/hive/hive-palette'

describe('profileToken', () => {
  it('gives each profile the color of its place in the list', () => {
    expect(profileToken('personal', ['personal', 'default'])).toBe('--accent')
    expect(profileToken('default', ['personal', 'default'])).toBe('--cat-green')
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
})
