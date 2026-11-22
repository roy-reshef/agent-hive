// @vitest-environment jsdom

/**
 * Header layout test
 *
 * WHY: the order of the header is a decision: logo and plan usage on the
 * left; the profile at the right edge. The totals and the period moved out:
 * each view has its own period, and the totals are in the Token usage tab.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'

const hookMocks = vi.hoisted(() => ({
  useAgentTool: vi.fn(() => ({ toolId: 'claude-code', definition: claudeDefinition, href: (route: string) => `/claude-code${route}` })),
  useIngestLiveUpdates: vi.fn(() => ({ indexing: false, connected: true, phase: null, currentSource: null })),
  usePlanUsage: vi.fn(() => ({ profiles: [], loading: true, error: null })),
  useProfiles: vi.fn(() => ({ profiles: [{ name: 'personal' }, { name: 'org' }], loading: false })),
}))

vi.mock('@/lib/agent-tools/client-hooks', () => hookMocks)

import { ShellHeader } from '@/components/shell/shell-header'

describe('ShellHeader', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows logo, plan usage and profile from left to right, with no totals or period', () => {
    const { container } = render(<ShellHeader />)
    const header = container.querySelector('header')!
    const parts = [
      screen.getByRole('link', { name: 'AgentHive home' }),
      screen.getByRole('group', { name: 'Plan usage' }),
      screen.getByRole('navigation', { name: 'Profile' }),
    ]
    const order = parts.map((el) => [...header.querySelectorAll('*')].indexOf(el))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(screen.queryByRole('group', { name: 'Totals' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Period' })).toBeNull()
  })

  it('links the logo to the default route and hides plan usage for a provider without it', () => {
    const withoutPlan = { ...claudeDefinition, ui: { ...claudeDefinition.ui, features: { ...claudeDefinition.ui.features, planUsage: false } } }
    hookMocks.useAgentTool.mockReturnValueOnce({ toolId: 'claude-code', definition: withoutPlan, href: (route: string) => `/claude-code${route}` })
    render(<ShellHeader />)
    expect(screen.getByRole('link', { name: 'AgentHive home' }).getAttribute('href')).toBe('/claude-code/missions')
    expect(screen.queryByRole('group', { name: 'Plan usage' })).toBeNull()
  })

  it('keeps the profile at the right edge', () => {
    const { container } = render(<ShellHeader />)
    const filters = container.querySelector('.shell-header-filters')!
    expect(filters.parentElement?.classList.contains('shell-header-controls')).toBe(true)
    // jsdom loads no CSS, so check the rule: the right group takes the free space on its left.
    const css = readFileSync(resolve(__dirname, '../../../styles/shell.css'), 'utf8')
    expect(css.match(/\.shell-header-controls \{([^}]*)\}/)?.[1]).toContain('margin-left: auto')
  })

  it('ends with the clock, where the OS shows it', () => {
    const { container } = render(<ShellHeader />)
    const controls = container.querySelector('.shell-header-controls')!
    expect(controls.lastElementChild).toBe(screen.getByLabelText('Time'))
  })
})
