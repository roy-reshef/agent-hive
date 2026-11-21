// @vitest-environment jsdom

/**
 * Notification permission: read from the Notification API, "unsupported"
 * without it, and the hook updates after a request.
 */

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readPermission, requestPermission, usePermission } from './permission'

describe('readPermission', () => {
  it('reads the browser permission, or "unsupported" without the API', () => {
    expect(readPermission({ Notification: { permission: 'denied' } })).toBe('denied')
    expect(readPermission({})).toBe('unsupported')
  })
})

describe('requestPermission', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks the browser and updates the hook', async () => {
    const fake = { permission: 'default' as NotificationPermission, requestPermission: vi.fn() }
    fake.requestPermission.mockImplementation(async () => {
      fake.permission = 'granted'
      return 'granted'
    })
    vi.stubGlobal('Notification', fake)
    const { result } = renderHook(() => usePermission())
    expect(result.current).toBe('default')
    await act(async () => {
      expect(await requestPermission()).toBe('granted')
    })
    expect(result.current).toBe('granted')
  })

  it('does not ask when the browser has no Notification API', async () => {
    vi.stubGlobal('Notification', undefined)
    expect(await requestPermission()).toBe('unsupported')
  })
})
