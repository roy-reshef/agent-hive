// @vitest-environment jsdom

/**
 * Seen sessions tests
 *
 * WHY: a broken store marks every finished turn as new again after a reload,
 * or grows without end in localStorage.
 */

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pageAttended, parseSeen, reportSeen, SEEN_STORAGE_KEY, seenReportKey, useSeenSessions, withSeen } from './seen-sessions'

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

  it('gives a mark to every reader at once, such as the left nav and the Message center', () => {
    vi.useFakeTimers()
    vi.setSystemTime(2_000)
    const nav = renderHook(() => useSeenSessions())
    const center = renderHook(() => useSeenSessions())
    act(() => nav.result.current.markSeen('s1'))
    expect(center.result.current.seen).toEqual({ s1: 2_000 })
  })

  it('reads a mark that another dashboard tab stored', () => {
    const { result } = renderHook(() => useSeenSessions())
    expect(result.current.seen).toEqual({})
    act(() => {
      window.localStorage.setItem(SEEN_STORAGE_KEY, '{"s2":5}')
      window.dispatchEvent(new StorageEvent('storage', { key: SEEN_STORAGE_KEY }))
    })
    expect(result.current.seen).toEqual({ s2: 5 })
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

describe('seenReportKey', () => {
  it('is one key for all work, one for each wait, and one for a session with no live agent', () => {
    const work1 = seenReportKey('a', { state: 'thinking', stateSince: '2026-11-29T10:00:00.000Z' })
    const work2 = seenReportKey('a', { state: 'tool', stateSince: '2026-11-29T10:01:00.000Z' })
    const done1 = seenReportKey('a', { state: 'waiting', waitingReason: 'turn_done', stateSince: '2026-11-29T10:02:00.000Z' })
    const done2 = seenReportKey('a', { state: 'waiting', waitingReason: 'turn_done', stateSince: '2026-11-29T10:09:00.000Z' })
    expect(work1).toBe(work2)
    expect(new Set([work1, done1, done2, seenReportKey('a')]).size).toBe(4)
    expect(seenReportKey('b')).not.toBe(seenReportKey('a'))
  })
})

describe('reportSeen', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('posts the look to the BFF and ignores a failure', async () => {
    const fetchSpy = vi.fn(async () => { throw new Error('offline') })
    vi.stubGlobal('fetch', fetchSpy)
    expect(() => reportSeen('claude-code', 'a b')).not.toThrow()
    await Promise.resolve()
    expect(fetchSpy).toHaveBeenCalledWith('/api/agent-tools/claude-code/sessions/a%20b/seen', { method: 'POST' })
  })
})
