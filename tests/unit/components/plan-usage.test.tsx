// @vitest-environment jsdom

/**
 * Plan usage tests
 *
 * WHY: the plan limits moved from an overview card into one small header
 * pill. The pill must show the reading closest to its limit, colour it as
 * Claude Code warns, and keep every detail (each profile, reset, source,
 * error) in the hover text.
 */

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ProfilePlanUsage } from '@/types/overview'

const hookMocks = vi.hoisted(() => ({
  useAgentTool: vi.fn(() => ({ toolId: 'claude-code' })),
  usePlanUsage: vi.fn((): { profiles: ProfilePlanUsage[]; loading: boolean; error: string | null } => ({ profiles: [], loading: true, error: null })),
}))

vi.mock('@/lib/agent-tools/client-hooks', () => hookMocks)

import {
  HeaderPlanUsage,
  formatAge,
  formatResetsIn,
  planUsageParts,
  usageTone,
} from '@/components/shell/plan-usage'

const NOW = Date.parse('2026-11-10T09:00:00.000Z')

const profile = (name: string, fivePct: number, extra: Partial<ProfilePlanUsage> = {}): ProfilePlanUsage => ({
  name,
  source: 'live',
  fetchedAt: '2026-11-10T08:56:00.000Z',
  usage: {
    fiveHour: { percent: fivePct, resetsAt: '2026-11-10T12:05:00.000Z' },
    sevenDay: { percent: 6, resetsAt: '2026-11-17T05:00:00Z' },
    scoped: [{ label: 'Fable', percent: 0, resetsAt: null }],
  },
  ...extra,
})

describe('plan usage helpers', () => {
  it('turns amber at 75% and red at 95%', () => {
    expect([10, 75, 94, 95, 120].map(usageTone)).toEqual(['ok', 'warning', 'warning', 'critical', 'critical'])
  })

  it('counts down to the 5-hour reset', () => {
    expect(formatResetsIn('2026-11-10T12:05:00.000Z', NOW)).toBe('resets in 3h 05m')
    expect(formatResetsIn('2026-11-10T09:20:00.000Z', NOW)).toBe('resets in 20m')
    expect(formatResetsIn('2026-11-10T08:00:00.000Z', NOW)).toBe('resets now')
    expect(formatResetsIn(null, NOW)).toBe('')
  })

  it('says how old the reading is', () => {
    expect(formatAge('2026-11-10T08:59:40.000Z', NOW)).toBe('just now')
    expect(formatAge('2026-11-10T08:56:00.000Z', NOW)).toBe('4 min ago')
    expect(formatAge('2026-11-10T07:00:00.000Z', NOW)).toBe('2 h ago')
  })
})

describe('planUsageParts', () => {
  it('shows the 5-hour and the weekly limit of one profile, with resets and source on hover', () => {
    const [fiveHour, week] = planUsageParts([profile('personal', 11)], NOW)
    expect([fiveHour.label, fiveHour.value, fiveHour.tone]).toEqual(['5h', '11%', 'ok'])
    expect([week.label, week.value]).toEqual(['Week', '6%'])
    expect(fiveHour.title).toContain('5-hour session: 11%, resets in 3h 05m')
    expect(fiveHour.title).toContain('Source: Live, 4 min ago')
    expect(week.title).toContain('week, Fable: 0%')
    // One profile: no profile names.
    expect(fiveHour.title).not.toContain('personal')
  })

  it('shows the highest reading of several profiles and names each on hover', () => {
    const [fiveHour] = planUsageParts([
      profile('personal', 11),
      profile('org', 80, { source: 'saved', error: 'Login expired.' }),
    ], NOW)
    expect([fiveHour.value, fiveHour.tone]).toEqual(['80%', 'warning'])
    expect(fiveHour.title).toContain('personal, 5-hour session: 11%')
    expect(fiveHour.title).toContain('org: Saved by Claude Code, 4 min ago. Login expired.')
  })

  it('counts a model limit in the weekly value when it is the highest', () => {
    const p = profile('personal', 11)
    p.usage!.scoped = [{ label: 'Fable', percent: 97, resetsAt: null }]
    const week = planUsageParts([p], NOW)[1]
    expect([week.value, week.tone]).toEqual(['97%', 'critical'])
  })

  it('shows dashes without a reading, and the load error on hover', () => {
    const parts = planUsageParts([], NOW, 'ingest offline')
    expect(parts.map((p) => [p.value, p.tone])).toEqual([['—', 'none'], ['—', 'none']])
    expect(parts[0].title).toContain('Plan usage did not load: ingest offline')
  })
})

describe('HeaderPlanUsage', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders the two parts as read-only numbers with their tone', () => {
    hookMocks.usePlanUsage.mockReturnValue({ profiles: [profile('personal', 96)], loading: false, error: null })
    render(<HeaderPlanUsage />)
    const group = screen.getByRole('group', { name: 'Plan usage' })
    expect(group.textContent).toBe('5h96%Week6%')
    expect(group.querySelector('.is-five-hour')?.classList.contains('is-critical')).toBe(true)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })
})
