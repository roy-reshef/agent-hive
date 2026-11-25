// @vitest-environment jsdom

/**
 * Muted sessions tests
 *
 * WHY: a broken store lets a muted session send signals again, keeps a
 * session muted after you turned it on, or misses a change in another tab.
 */

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMuted, MUTED_STORAGE_KEY, readMuted, setSessionMuted, useMutedSessions, withMuted } from './muted-sessions'

afterEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('withMuted', () => {
  it('mutes a session and keeps the rest', () => {
    const muted = { a: 1 }
    expect(withMuted(muted, 'b', true, 5)).toEqual({ a: 1, b: 5 })
    expect(muted).toEqual({ a: 1 })
  })
  it('turns a session on again, and gives the same map when it was not muted', () => {
    const muted = { a: 1, b: 2 }
    expect(withMuted(muted, 'a', false, 5)).toEqual({ b: 2 })
    expect(withMuted(muted, 'x', false, 5)).toBe(muted)
  })
  it('keeps the newest entries when the map is full', () => {
    expect(withMuted({ a: 1, b: 2 }, 'c', true, 3, 2)).toEqual({ b: 2, c: 3 })
  })
})

describe('isMuted', () => {
  it('is true only for a session in the map', () => {
    expect(isMuted({ a: 1 }, 'a')).toBe(true)
    expect(isMuted({ a: 1 }, 'b')).toBe(false)
    expect(isMuted({}, 'constructor')).toBe(false)
  })
})

describe('useMutedSessions', () => {
  it('updates every reader at once and stores the map', () => {
    const first = renderHook(() => useMutedSessions())
    const second = renderHook(() => useMutedSessions())
    expect(first.result.current).toEqual({})

    act(() => setSessionMuted('s1', true))
    expect(isMuted(first.result.current, 's1')).toBe(true)
    expect(isMuted(second.result.current, 's1')).toBe(true)
    expect(Object.keys(JSON.parse(window.localStorage.getItem(MUTED_STORAGE_KEY) ?? '{}'))).toEqual(['s1'])

    act(() => setSessionMuted('s1', false))
    expect(first.result.current).toEqual({})
  })

  it('reads a change another tab made', () => {
    const { result } = renderHook(() => useMutedSessions())
    act(() => {
      window.localStorage.setItem(MUTED_STORAGE_KEY, JSON.stringify({ other: 7 }))
      window.dispatchEvent(new StorageEvent('storage', { key: MUTED_STORAGE_KEY }))
    })
    expect(result.current).toEqual({ other: 7 })
  })

  it('gives the same map object while nothing changes', () => {
    window.localStorage.setItem(MUTED_STORAGE_KEY, JSON.stringify({ a: 1 }))
    expect(readMuted()).toBe(readMuted())
  })

  it('keeps the map in memory when the browser blocks storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const { result } = renderHook(() => useMutedSessions())
    act(() => setSessionMuted('s1', true))
    expect(isMuted(result.current, 's1')).toBe(true)
    act(() => setSessionMuted('s1', false))
  })
})
