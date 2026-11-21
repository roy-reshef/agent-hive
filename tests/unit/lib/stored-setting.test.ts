// @vitest-environment jsdom

/**
 * Stored setting tests
 *
 * WHY: the panel settings and the view periods use storedSetting. It must
 * read the saved value, fall back on missing or bad text, update every user,
 * and still work (until a reload) when the browser blocks storage.
 */

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { storedSetting } from '@/lib/stored-setting'

const parseColor = (raw: string) => (raw === 'red' || raw === 'blue' ? raw : null)

describe('storedSetting', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reads the saved value, and the fallback for missing or bad text', () => {
    const useMissing = storedSetting('test:missing', 'red', parseColor)
    window.localStorage.setItem('test:saved', 'blue')
    const useSaved = storedSetting('test:saved', 'red', parseColor)
    window.localStorage.setItem('test:bad', 'green')
    const useBad = storedSetting('test:bad', 'red', parseColor)

    expect(renderHook(() => useMissing()).result.current[0]).toBe('red')
    expect(renderHook(() => useSaved()).result.current[0]).toBe('blue')
    expect(renderHook(() => useBad()).result.current[0]).toBe('red')
  })

  it('saves a new value and updates every user of the hook', () => {
    const useColor = storedSetting('test:shared', 'red', parseColor)
    const first = renderHook(() => useColor())
    const second = renderHook(() => useColor())

    act(() => first.result.current[1]('blue'))

    expect(window.localStorage.getItem('test:shared')).toBe('blue')
    expect(second.result.current[0]).toBe('blue')
  })

  it('keeps the value in memory when the browser blocks storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const useColor = storedSetting('test:blocked', 'red', parseColor)
    const hook = renderHook(() => useColor())
    expect(hook.result.current[0]).toBe('red')

    act(() => hook.result.current[1]('blue'))

    expect(hook.result.current[0]).toBe('blue')
  })
})
