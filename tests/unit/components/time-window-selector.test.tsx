// @vitest-environment jsdom

/**
 * Period control tests
 *
 * WHY: each view (sessions list, Token usage, Models & projects) has its own
 * period. The control must offer only the periods ingest supports and report
 * a click; storedPeriod must start on Today, remember the choice per view and
 * ignore saved text that is not a period.
 */

import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TimeWindowSelector, parseTimeWindow, storedPeriod } from '@/components/ui/time-window-selector'

describe('parseTimeWindow', () => {
  it('accepts only today, 7d and 30d', () => {
    expect(['today', '7d', '30d'].map(parseTimeWindow)).toEqual(['today', '7d', '30d'])
    expect(parseTimeWindow('90d')).toBeNull()
    expect(parseTimeWindow('')).toBeNull()
  })
})

describe('TimeWindowSelector', () => {
  afterEach(() => {
    cleanup()
  })

  it('offers only Today, 7D and 30D and marks the selected one', () => {
    render(<TimeWindowSelector value="7d" onChange={() => {}} />)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Today', '7D', '30D'])
    expect(screen.getByRole('button', { name: '7D' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('reports the clicked period and does not change by itself', () => {
    const onChange = vi.fn()
    render(<TimeWindowSelector value="today" onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '30D' }))
    expect(onChange).toHaveBeenCalledWith('30d')
    expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('uses the small pill when asked', () => {
    render(<TimeWindowSelector value="today" onChange={() => {}} small />)
    expect(screen.getByRole('group', { name: 'Period' }).className).toBe('seg is-small')
  })
})

describe('storedPeriod', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('starts on Today and saves the choice under its own key', () => {
    const usePeriodA = storedPeriod('test:period-a')
    const usePeriodB = storedPeriod('test:period-b')
    const a = renderHook(() => usePeriodA())
    const b = renderHook(() => usePeriodB())
    expect(a.result.current[0]).toBe('today')

    act(() => a.result.current[1]('7d'))

    expect(a.result.current[0]).toBe('7d')
    expect(window.localStorage.getItem('test:period-a')).toBe('7d')
    expect(b.result.current[0]).toBe('today')
  })

  it('falls back to Today for saved text that is not a period', () => {
    window.localStorage.setItem('test:period-c', 'week')
    const usePeriod = storedPeriod('test:period-c')
    expect(renderHook(() => usePeriod()).result.current[0]).toBe('today')
  })
})
