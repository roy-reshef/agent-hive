// @vitest-environment jsdom

/**
 * Reminders store sync tests
 *
 * WHY: when the page opens while ingest is down or busy (a restart, a
 * re-index), the first load fails and no event says that ingest is back.
 * The list must load again by itself, or the Reminders tab keeps showing
 * "Ingest service unreachable".
 */

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useReminders, useRemindersSync } from './client'

const LIST = { reminders: [{ id: 1, title: 'Check PR', details: '', dueAt: '2026-12-04T10:00:00.000Z', firedAt: null, doneAt: null }] }

describe('useRemindersSync', () => {
  beforeEach(() => vi.useFakeTimers())

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    useReminders.setState(useReminders.getInitialState(), true)
  })

  it('loads again after a failed load, until a load works', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: 'Ingest service unreachable' }, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ error: 'Ingest service unreachable' }, { status: 502 }))
      .mockResolvedValue(Response.json(LIST))
    vi.stubGlobal('fetch', fetchSpy)

    renderHook(() => useRemindersSync('claude-code'))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(useReminders.getState().error).toBe('Ingest service unreachable')

    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(useReminders.getState()).toMatchObject({ reminders: LIST.reminders, loaded: true, error: null })

    // No more loads once it worked.
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('stops loading again when it unmounts', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(Response.json({ error: 'Ingest service unreachable' }, { status: 502 }))
    vi.stubGlobal('fetch', fetchSpy)
    const { unmount } = renderHook(() => useRemindersSync('claude-code'))
    await act(() => vi.advanceTimersByTimeAsync(0))
    unmount()
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
