// @vitest-environment jsdom

/**
 * Notification settings: stored text that is not valid falls back to the
 * default, and the main switch counts as off while the browser does not allow.
 */

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { parseSwitch, parseWaitSeconds, useAlertSettings, useAlertsOn } from './settings'

describe('parseSwitch', () => {
  it('reads true and false, and nothing else', () => {
    expect(parseSwitch('true')).toBe(true)
    expect(parseSwitch('false')).toBe(false)
    expect(parseSwitch('yes')).toBeNull()
  })
})

describe('parseWaitSeconds', () => {
  it('reads only the offered choices', () => {
    expect(parseWaitSeconds('0')).toBe(0)
    expect(parseWaitSeconds('30')).toBe(30)
    expect(parseWaitSeconds('7')).toBeNull()
    expect(parseWaitSeconds('')).toBeNull()
    expect(parseWaitSeconds('abc')).toBeNull()
  })
})

describe('useAlertSettings', () => {
  // The settings read localStorage on each render, so clearing it restores the defaults.
  afterEach(() => window.localStorage.clear())

  it('starts with notifications off, questions and permissions on, turn done off, a 15 s wait', () => {
    const { result } = renderHook(() => useAlertSettings(true))
    expect(result.current).toEqual({
      on: false, question: true, permission: true, turnDone: false, waitMs: 15_000, details: true, sound: true,
    })
  })

  it('is on only when the switch is on and the browser allows', () => {
    const { result: main } = renderHook(() => useAlertsOn())
    act(() => main.current[1](true))
    expect(renderHook(() => useAlertSettings(true)).result.current.on).toBe(true)
    expect(renderHook(() => useAlertSettings(false)).result.current.on).toBe(false)
  })

  it('falls back to the default for a stored value that is not valid', () => {
    window.localStorage.setItem('agenthive:notify:wait-seconds', '7')
    expect(renderHook(() => useAlertSettings(true)).result.current.waitMs).toBe(15_000)
  })
})
