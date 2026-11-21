import { describe, expect, it } from 'vitest'
import { withProfile } from '@/lib/agent-tools/client-hooks'

describe('withProfile', () => {
  it('adds the selected profile to the query', () => {
    expect(withProfile({ window: '7d' }, 'org')).toEqual({ window: '7d', profile: 'org' })
    expect(withProfile(undefined, 'org')).toEqual({ profile: 'org' })
  })

  it('leaves the query unchanged for all profiles (null)', () => {
    const query = { limit: '20' }
    expect(withProfile(query, null)).toBe(query)
    expect(withProfile(undefined, null)).toBeUndefined()
  })
})
