// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hookMocks = vi.hoisted(() => ({
  useAgentTool: vi.fn(() => ({ toolId: 'claude-code' })),
  useProfiles: vi.fn(() => ({ profiles: [] as Array<{ name: string }>, loading: false })),
}))

vi.mock('@/lib/agent-tools/client-hooks', () => hookMocks)

import { ProfileSelector } from '@/components/shell/profile-selector'
import { useProfileStore } from '@/stores/profile-store'

describe('ProfileSelector', () => {
  beforeEach(() => {
    act(() => useProfileStore.getState().setProfile(null))
  })

  afterEach(() => {
    cleanup()
  })

  it('renders nothing with a single profile', () => {
    hookMocks.useProfiles.mockReturnValue({ profiles: [{ name: 'default' }], loading: false })
    const { container } = render(<ProfileSelector />)
    expect(container.innerHTML).toBe('')
  })

  it('shows All plus one button per profile, with All selected by default', () => {
    hookMocks.useProfiles.mockReturnValue({ profiles: [{ name: 'personal' }, { name: 'org' }], loading: false })
    render(<ProfileSelector />)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Personal', 'Org'])
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the color of each profile as a dot, and no dot on All', () => {
    hookMocks.useProfiles.mockReturnValue({ profiles: [{ name: 'personal' }, { name: 'org' }], loading: false })
    render(<ProfileSelector />)
    const dotColor = (name: string) =>
      screen.getByRole('button', { name }).querySelector<HTMLElement>('.profile-selector-dot')?.style.getPropertyValue('--profile')
    expect(dotColor('All')).toBeUndefined()
    expect(dotColor('Personal')).toBe('var(--accent)')
    expect(dotColor('Org')).toBe('var(--cat-cyan)')
  })

  it('stores the chosen profile and goes back to all with All', () => {
    hookMocks.useProfiles.mockReturnValue({ profiles: [{ name: 'personal' }, { name: 'org' }], loading: false })
    render(<ProfileSelector />)
    fireEvent.click(screen.getByRole('button', { name: 'Org' }))
    expect(useProfileStore.getState().profile).toBe('org')
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(useProfileStore.getState().profile).toBeNull()
  })

  it('upper-cases only the first letter of a profile name', () => {
    hookMocks.useProfiles.mockReturnValue({ profiles: [{ name: 'personal' }, { name: 'org-EU' }], loading: false })
    render(<ProfileSelector />)
    expect(screen.getByRole('button', { name: 'Org-EU' })).toBeTruthy()
  })

  it('resets a saved profile that is no longer configured', () => {
    act(() => useProfileStore.getState().setProfile('removed'))
    hookMocks.useProfiles.mockReturnValue({ profiles: [{ name: 'personal' }, { name: 'org' }], loading: false })
    render(<ProfileSelector />)
    expect(useProfileStore.getState().profile).toBeNull()
  })
})
