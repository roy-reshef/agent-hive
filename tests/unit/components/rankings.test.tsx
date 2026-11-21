// @vitest-environment jsdom

/**
 * Models & projects tab tests
 *
 * WHY: the tab must follow its own period, show both lists, and let each
 * list switch between tokens and cost on its own.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hookMocks = vi.hoisted(() => ({
  useTopModels: vi.fn(() => ({
    models: [{ name: 'claude-opus-5-5', totalTokens: 2_000_000, sharePercent: 100, cost: 12.5, pricingStatus: 'priced' }],
    loading: false,
    error: null,
  })),
  useTopProjects: vi.fn(() => ({ projects: [], loading: false, error: null })),
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({ ...hookMocks }))

import { RANKINGS_PERIOD_STORAGE_KEY, Rankings } from '@/components/hive/rankings'

describe('Rankings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // The period is saved in localStorage: start each test on Today.
    window.localStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('shows Top models and Top projects for its own period, and saves the period', () => {
    render(<Rankings toolId="claude-code" />)

    expect(screen.getByText('Top models')).toBeTruthy()
    expect(screen.getByText('Top projects')).toBeTruthy()
    expect(screen.getByText('claude-opus-5-5')).toBeTruthy()
    expect(screen.getByText('No projects found for the selected time window.')).toBeTruthy()
    expect(hookMocks.useTopModels).toHaveBeenLastCalledWith('claude-code', 'today', 'tokens')

    fireEvent.click(screen.getByRole('button', { name: '7D' }))

    expect(hookMocks.useTopModels).toHaveBeenLastCalledWith('claude-code', '7d', 'tokens')
    expect(hookMocks.useTopProjects).toHaveBeenLastCalledWith('claude-code', '7d', 'tokens')
    expect(window.localStorage.getItem(RANKINGS_PERIOD_STORAGE_KEY)).toBe('7d')
  })

  it('switches one list to cost without changing the other', () => {
    render(<Rankings toolId="claude-code" />)

    fireEvent.click(screen.getAllByRole('button', { name: 'Cost' })[0])

    expect(hookMocks.useTopModels).toHaveBeenLastCalledWith('claude-code', 'today', 'cost')
    expect(hookMocks.useTopProjects).toHaveBeenLastCalledWith('claude-code', 'today', 'tokens')
    expect(screen.getByText(/\$12\.50/)).toBeTruthy()
  })
})
