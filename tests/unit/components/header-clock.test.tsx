// @vitest-environment jsdom

/**
 * Header clock test
 *
 * WHY: the clock replaces the OS clock in a full-screen browser. It must show
 * HH:MM and turn when the minute turns, not up to a minute late.
 */

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatClock, HeaderClock, msToNextMinute, subscribeMinute } from '@/components/shell/header-clock'

describe('formatClock', () => {
  it('shows 24-hour HH:MM with leading zeros', () => {
    expect(formatClock(new Date(2026, 10, 14, 9, 5, 59))).toBe('09:05')
    expect(formatClock(new Date(2026, 10, 14, 21, 30))).toBe('21:30')
    expect(formatClock(new Date(2026, 10, 14, 0, 0))).toBe('00:00')
  })
})

describe('msToNextMinute', () => {
  it('counts to the next whole minute', () => {
    expect(msToNextMinute(Date.UTC(2026, 10, 14, 10, 0, 59, 500))).toBe(500)
    expect(msToNextMinute(Date.UTC(2026, 10, 14, 10, 0, 0))).toBe(60_000)
  })
})

describe('subscribeMinute / HeaderClock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 14, 19, 59, 58))
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('calls on each minute start and when the page shows again; stops on unsubscribe', () => {
    const onChange = vi.fn()
    const stop = subscribeMinute(onChange)
    vi.advanceTimersByTime(1_999)
    expect(onChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    expect(onChange).toHaveBeenCalledTimes(2)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(onChange).toHaveBeenCalledTimes(3)
    stop()
    vi.advanceTimersByTime(120_000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('shows the time and turns with the minute', () => {
    render(<HeaderClock />)
    expect(screen.getByLabelText('Time').textContent).toBe('19:59')
    act(() => {
      vi.advanceTimersByTime(2_000)
    })
    expect(screen.getByLabelText('Time').textContent).toBe('20:00')
  })
})
