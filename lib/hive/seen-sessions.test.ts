// @vitest-environment jsdom

/**
 * Seen sessions tests
 *
 * WHY: a broken store marks every finished turn as new again after a reload,
 * or grows without end in localStorage.
 */

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pageAttended, parseSeen, SEEN_STORAGE_KEY, useSeenSessions, withSeen } from './seen-sessions'

describe('parseSeen', () => {
  it('keeps number values only', () => {
    expect(parseSeen('{"a":1,"b":"x","c":3}')).toEqual({ a: 1, c: 3 })
  })
  it('gives an empty map for no, broken or wrong data', () => {
    expect(parseSeen(null)).toEqual({})
    expect(parseSeen('{bad')).toEqual({})
    expect(parseSeen('[1,2]')).toEqual({})
    expect(parseSeen('5')).toEqual({})
  })
})

describe('withSeen', () => {
  it('sets the time of one session and keeps the rest', () => {
    const seen = { a: 1 }
    expect(withSeen(seen, 'b', 5)).toEqual({ a: 1, b: 5 })
    expect(seen).toEqual({ a: 1 })
  })
  it('drops the sessions seen longest ago over the limit', () => {
    expect(withSeen({ a: 1, b: 3, c: 2 }, 'd', 9, 3)).toEqual({ b: 3, c: 2, d: 9 })
  })
})

describe('useSeenSessions', () => {
  afterEach(() => {
    window.localStorage.clear()
    vi.useRealTimers()
  })

  it('reads the stored map and stores each mark', () => {
    window.localStorage.setItem(SEEN_STORAGE_KEY, '{"a":1}')
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    const { result } = renderHook(() => useSeenSessions())
    expect(result.current.seen).toEqual({ a: 1 })
    act(() => result.current.markSeen('b'))
    expect(result.current.seen).toEqual({ a: 1, b: 1_000 })
    expect(JSON.parse(window.localStorage.getItem(SEEN_STORAGE_KEY) ?? '{}')).toEqual({ a: 1, b: 1_000 })
  })
})

describe('pageAttended', () => {
  const doc = (visibilityState: DocumentVisibilityState, focus: boolean) => ({ visibilityState, hasFocus: () => focus })
  it('needs a shown tab and a focused window', () => {
    expect(pageAttended(doc('visible', true))).toBe(true)
    expect(pageAttended(doc('visible', false))).toBe(false)
    expect(pageAttended(doc('hidden', true))).toBe(false)
  })
})

