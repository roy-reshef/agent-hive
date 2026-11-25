// @vitest-environment jsdom

/**
 * Notify switch tests
 *
 * WHY: the switch is the only way to turn the signals of a session off and
 * on again. It must start on, mute only its own session, and come back on.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { NotifySwitch } from '@/components/terminal/notify-switch'
import { MUTED_STORAGE_KEY } from '@/lib/hive/muted-sessions'

const stored = () => Object.keys(JSON.parse(window.localStorage.getItem(MUTED_STORAGE_KEY) ?? '{}'))

describe('NotifySwitch', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it('is on by default, mutes its session on a click, and turns it on again', () => {
    render(<NotifySwitch sessionId="s1" />)
    const toggle = screen.getByRole('switch', { name: 'Notify' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(stored()).toEqual(['s1'])

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(stored()).toEqual([])
  })

  it('shows off for a session muted before, and leaves other sessions alone', () => {
    window.localStorage.setItem(MUTED_STORAGE_KEY, JSON.stringify({ s1: 1, s2: 1 }))
    render(<NotifySwitch sessionId="s2" />)
    const toggle = screen.getByRole('switch', { name: 'Notify' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(stored()).toEqual(['s1'])
  })
})
