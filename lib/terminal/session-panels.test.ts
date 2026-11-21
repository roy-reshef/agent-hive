// @vitest-environment jsdom

/**
 * Session panel memory tests.
 *
 * WHY: the session page unmounts when the user goes to another session. The
 * terminal and the shell must show again on return, each session must keep
 * its own panels, and the Reply link must still open the terminal.
 */

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { isPanelOpen, setPanelOpen, useSessionPanel } from './session-panels'

describe('setPanelOpen', () => {
  it('keeps each panel of each session apart', () => {
    setPanelOpen('a', 'shell', true)
    expect(isPanelOpen('a', 'shell')).toBe(true)
    expect(isPanelOpen('a', 'terminal')).toBe(false)
    expect(isPanelOpen('b', 'shell')).toBe(false)
    setPanelOpen('a', 'shell', false)
    expect(isPanelOpen('a', 'shell')).toBe(false)
  })
})

describe('useSessionPanel', () => {
  it('shows an open panel again when the page mounts again', () => {
    const first = renderHook(() => useSessionPanel('s-1', 'shell'))
    expect(first.result.current[0]).toBe(false)
    act(() => first.result.current[1](true))
    first.unmount()

    expect(renderHook(() => useSessionPanel('s-1', 'shell')).result.current[0]).toBe(true)
    expect(renderHook(() => useSessionPanel('s-2', 'shell')).result.current[0]).toBe(false)
  })

  it('records a close', () => {
    const page = renderHook(() => useSessionPanel('s-3', 'terminal'))
    act(() => page.result.current[1](true))
    act(() => page.result.current[1]((open) => !open))
    page.unmount()
    expect(isPanelOpen('s-3', 'terminal')).toBe(false)
  })

  it('opens at once for the Reply link, and records it', () => {
    renderHook(() => useSessionPanel('s-4', 'terminal', true)).unmount()
    expect(renderHook(() => useSessionPanel('s-4', 'terminal')).result.current[0]).toBe(true)
  })
})
