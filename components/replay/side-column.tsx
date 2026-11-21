'use client'

/**
 * SideColumn: the resizable column right of the replay or the terminal on
 * the session page.
 *
 * WHAT: holds the session shell (top) and the notes (bottom). A handle on
 * its left edge sets the width; when both panels show, a handle between them
 * sets the split. Drag a handle, or focus it and press the arrow keys. This
 * browser remembers the width and the split for all sessions.
 *
 * WHY one column with one width: opening the second panel does not squeeze
 * the agent terminal again.
 * WHY a fixed child order: the shell stays mounted when the notes open or
 * close, and the notes stay mounted when the shell does. A remount would
 * reconnect the shell and reload the note.
 */

import {
  useCallback,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'

export const SIDE_WIDTH_DEFAULT_PX = 400
export const SIDE_WIDTH_MIN_PX = 260
/** Width the main view keeps; styles/replay.css uses the same value. */
export const MAIN_MIN_PX = 320
const WIDTH_KEY_STEP_PX = 24
/** Share of the column height that the top panel (the shell) gets. */
export const SIDE_SPLIT_DEFAULT = 0.6
export const SIDE_SPLIT_MIN = 0.15
export const SIDE_SPLIT_MAX = 0.85
const SPLIT_KEY_STEP = 0.05

/**
 * Keep a column width in range: at least the minimum, and leave the main
 * view its minimum.
 *
 * @param width     - Wanted width in px
 * @param bodyWidth - Width of the row that holds the main view and the column; 0 when unknown
 */
export function clampSideWidth(width: number, bodyWidth: number): number {
  const max = bodyWidth > 0 ? Math.max(SIDE_WIDTH_MIN_PX, bodyWidth - MAIN_MIN_PX) : Infinity
  return Math.round(Math.min(Math.max(width, SIDE_WIDTH_MIN_PX), max))
}

/**
 * Keep a split in range, so neither panel gets too small to use.
 *
 * @param split - Wanted share of the top panel, 0..1
 */
export function clampSideSplit(split: number): number {
  return Math.round(Math.min(Math.max(split, SIDE_SPLIT_MIN), SIDE_SPLIT_MAX) * 1000) / 1000
}

/**
 * A number kept in localStorage and shared by every hook user in this tab.
 *
 * WHY a module value next to the storage: resizing still works when the
 * browser blocks storage. WHY useSyncExternalStore: the server render has no
 * localStorage, so it uses the fallback and React switches to the saved
 * value after hydration, with no mismatch.
 *
 * @param key      - localStorage key
 * @param fallback - Value when nothing valid is saved
 * @returns A hook that gives the value and a setter that also saves it
 */
function storedNumber(key: string, fallback: number): () => [number, (next: number) => void] {
  let value: number | null = null
  const listeners = new Set<() => void>()
  const read = (): number => {
    if (value === null) {
      try {
        const saved = Number(window.localStorage.getItem(key))
        value = Number.isFinite(saved) && saved > 0 ? saved : fallback
      } catch {
        value = fallback
      }
    }
    return value
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return function useStoredNumber() {
    const current = useSyncExternalStore(subscribe, read, () => fallback)
    const set = useCallback((next: number) => {
      value = next
      try {
        window.localStorage.setItem(key, String(next))
      } catch {
        // Storage blocked: the value lasts until the page reloads.
      }
      listeners.forEach((listener) => listener())
    }, [])
    return [current, set]
  }
}

const useSideWidth = storedNumber('agenthive.side-width', SIDE_WIDTH_DEFAULT_PX)
const useSideSplit = storedNumber('agenthive.side-split', SIDE_SPLIT_DEFAULT)

/**
 * @param top    - Upper panel (the shell), if open
 * @param bottom - Lower panel (the notes), if open
 */
export function SideColumn({ top, bottom }: { top?: ReactNode; bottom?: ReactNode }) {
  const [width, setWidth] = useSideWidth()
  const [split, setSplit] = useSideSplit()
  const columnRef = useRef<HTMLDivElement>(null)
  // Where the drag started; one handle drags at a time.
  const drag = useRef<{ x: number; y: number; width: number; split: number } | null>(null)
  const isSplit = Boolean(top && bottom)

  const bodyWidth = () => columnRef.current?.parentElement?.clientWidth ?? 0
  // The width on screen: CSS caps a saved width in a smaller window.
  const shownWidth = () => columnRef.current?.getBoundingClientRect().width || width
  const columnHeight = () => columnRef.current?.clientHeight || 1

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    // preventDefault stops text selection during the drag, but also the
    // focus a press gives; focus the handle so the arrow keys work after.
    e.preventDefault()
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, width: shownWidth(), split }
  }
  const endDrag = () => { drag.current = null }

  // The width handle is on the left edge: moving left makes the column wider.
  const onWidthMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setWidth(clampSideWidth(drag.current.width + drag.current.x - e.clientX, bodyWidth()))
  }
  const onSplitMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setSplit(clampSideSplit(drag.current.split + (e.clientY - drag.current.y) / columnHeight()))
  }

  const onWidthKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowLeft' ? WIDTH_KEY_STEP_PX : e.key === 'ArrowRight' ? -WIDTH_KEY_STEP_PX : 0
    if (step === 0) return
    e.preventDefault()
    setWidth(clampSideWidth(shownWidth() + step, bodyWidth()))
  }

  const onSplitKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowDown' ? SPLIT_KEY_STEP : e.key === 'ArrowUp' ? -SPLIT_KEY_STEP : 0
    if (step === 0) return
    e.preventDefault()
    setSplit(clampSideSplit(split + step))
  }

  return (
    <div
      ref={columnRef}
      className={cn('session-side', isSplit && 'is-split')}
      style={{ '--side-width': `${width}px`, '--side-split': split } as CSSProperties}
    >
      <div
        className="session-side-width"
        role="separator"
        aria-orientation="vertical"
        aria-label="Side panel width"
        aria-valuenow={width}
        aria-valuemin={SIDE_WIDTH_MIN_PX}
        aria-valuetext={`${width} px`}
        tabIndex={0}
        title="Drag to resize"
        onKeyDown={onWidthKey}
        onPointerDown={startDrag}
        onPointerMove={onWidthMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      {top && <div className="session-side-top">{top}</div>}
      {isSplit && (
        <div
          className="session-side-split"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Shell and notes split"
          aria-valuenow={Math.round(split * 100)}
          aria-valuemin={SIDE_SPLIT_MIN * 100}
          aria-valuemax={SIDE_SPLIT_MAX * 100}
          aria-valuetext={`Shell ${Math.round(split * 100)}%`}
          tabIndex={0}
          title="Drag to resize"
          onKeyDown={onSplitKey}
          onPointerDown={startDrag}
          onPointerMove={onSplitMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        />
      )}
      {bottom && <div className="session-side-bottom">{bottom}</div>}
    </div>
  )
}
