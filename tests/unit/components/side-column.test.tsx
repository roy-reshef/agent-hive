// @vitest-environment jsdom

/**
 * Side column tests (shell above notes on the session page).
 *
 * WHY: the width and the split must stay in range, follow the arrow keys and
 * be saved, the split handle must show only when both panels show, and a
 * panel must not remount when the other one opens or closes (a remount
 * reconnects the shell and reloads the note).
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clampSideSplit,
  clampSideWidth,
  SideColumn,
  SIDE_SPLIT_MAX,
  SIDE_SPLIT_MIN,
  SIDE_WIDTH_MIN_PX,
} from '@/components/replay/side-column'

afterEach(() => {
  cleanup()
})

describe('clampSideWidth', () => {
  it('keeps the minimum width and leaves the main view 320 px', () => {
    expect(clampSideWidth(100, 1200)).toBe(SIDE_WIDTH_MIN_PX)
    expect(clampSideWidth(500, 1200)).toBe(500)
    expect(clampSideWidth(1000, 1200)).toBe(880)
  })
  it('has no upper limit while the row width is unknown', () => {
    expect(clampSideWidth(2000, 0)).toBe(2000)
  })
})

describe('clampSideSplit', () => {
  it('keeps both panels usable', () => {
    expect(clampSideSplit(0)).toBe(SIDE_SPLIT_MIN)
    expect(clampSideSplit(0.5)).toBe(0.5)
    expect(clampSideSplit(1)).toBe(SIDE_SPLIT_MAX)
  })
})

/** A panel that counts its mounts. */
const mounts: Record<string, number> = {}
function Panel({ name }: { name: string }) {
  useEffect(() => {
    mounts[name] = (mounts[name] ?? 0) + 1
  }, [name])
  return <div>{name}</div>
}

const column = () => document.querySelector('.session-side') as HTMLElement

describe('SideColumn', () => {
  it('shows the split handle only when both panels show', () => {
    const { rerender } = render(<SideColumn top={<Panel name="shell" />} />)
    expect(screen.queryByRole('separator', { name: 'Shell and notes split' })).toBeNull()
    expect(column()).not.toHaveClass('is-split')
    rerender(<SideColumn top={<Panel name="shell" />} bottom={<Panel name="notes" />} />)
    expect(screen.getByRole('separator', { name: 'Shell and notes split' })).toBeInTheDocument()
    expect(column()).toHaveClass('is-split')
  })

  it('keeps the shell mounted when the notes open and close, and the notes when the shell does', () => {
    mounts.shell = 0
    mounts.notes = 0
    const { rerender } = render(<SideColumn top={<Panel name="shell" />} />)
    rerender(<SideColumn top={<Panel name="shell" />} bottom={<Panel name="notes" />} />)
    rerender(<SideColumn top={<Panel name="shell" />} />)
    expect(mounts.shell).toBe(1)
    rerender(<SideColumn top={<Panel name="shell" />} bottom={<Panel name="notes" />} />)
    rerender(<SideColumn bottom={<Panel name="notes" />} />)
    expect(mounts.notes).toBe(2)
  })

  it('changes and saves the width with the arrow keys', () => {
    render(<SideColumn bottom={<Panel name="notes" />} />)
    const handle = screen.getByRole('separator', { name: 'Side panel width' })
    const before = Number(handle.getAttribute('aria-valuenow'))
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(before + 24)
    expect(column().style.getPropertyValue('--side-width')).toBe(`${before + 24}px`)
    expect(window.localStorage.getItem('agenthive.side-width')).toBe(String(before + 24))
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(before)
  })

  it('changes and saves the split with the arrow keys', () => {
    render(<SideColumn top={<Panel name="shell" />} bottom={<Panel name="notes" />} />)
    const handle = screen.getByRole('separator', { name: 'Shell and notes split' })
    const before = Number(handle.getAttribute('aria-valuenow'))
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(before + 5)
    expect(Number(window.localStorage.getItem('agenthive.side-split'))).toBeCloseTo((before + 5) / 100)
  })
})
