// @vitest-environment jsdom

/**
 * Idle return: 15 minutes with no use open the home page once; any use
 * starts the time again; the home page itself never moves; a tab that shows
 * again after a long break goes home at once.
 */

import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({ pathname: '/claude-code/sessions/abc', push: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => nav.pathname,
}))
vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ definition: { defaultRoute: '/missions' }, href: (route: string) => `/claude-code${route}` }),
}))

import { IDLE_RETURN_MS, IdleReturn, shouldReturn } from '@/components/shell/idle-return'

const NOW = Date.parse('2026-11-22T12:00:00.000Z')
const MIN = 60_000

describe('shouldReturn', () => {
  it('is true after the idle time, and never on the home page', () => {
    expect(shouldReturn(NOW, NOW + IDLE_RETURN_MS, '/a', '/home')).toBe(true)
    expect(shouldReturn(NOW, NOW + IDLE_RETURN_MS - 1, '/a', '/home')).toBe(false)
    expect(shouldReturn(NOW, NOW + 2 * IDLE_RETURN_MS, '/home', '/home')).toBe(false)
    expect(IDLE_RETURN_MS).toBe(15 * MIN)
  })
})

describe('IdleReturn', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    nav.pathname = '/claude-code/sessions/abc'
    nav.push.mockClear()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('opens the home page once after 15 minutes with no use', () => {
    render(<IdleReturn />)
    vi.advanceTimersByTime(14 * MIN)
    expect(nav.push).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MIN)
    expect(nav.push).toHaveBeenCalledWith('/claude-code/missions')
    vi.advanceTimersByTime(MIN)
    expect(nav.push).toHaveBeenCalledTimes(1)
  })

  it('starts the time again on a key, a click or a pointer move', () => {
    render(<IdleReturn />)
    vi.advanceTimersByTime(10 * MIN)
    window.dispatchEvent(new KeyboardEvent('keydown'))
    vi.advanceTimersByTime(10 * MIN)
    window.dispatchEvent(new Event('pointermove'))
    vi.advanceTimersByTime(10 * MIN)
    expect(nav.push).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5 * MIN)
    expect(nav.push).toHaveBeenCalledTimes(1)
  })

  it('does nothing on the home page', () => {
    nav.pathname = '/claude-code/missions'
    render(<IdleReturn />)
    vi.advanceTimersByTime(60 * MIN)
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('goes home at once when the tab shows again after a long break', () => {
    render(<IdleReturn />)
    // A hidden tab runs its timers late: the clock moves, the check did not run.
    vi.setSystemTime(NOW + 20 * MIN)
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(nav.push).toHaveBeenCalledWith('/claude-code/missions')
  })
})
