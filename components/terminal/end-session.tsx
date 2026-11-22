'use client'

/**
 * End session: the right-click menu of a sidebar agent icon, the End button
 * of the session page, and the confirm step they share (ConfirmPopover, which
 * Close shell uses too, see close-shell.tsx).
 *
 * WHAT: asks "End claude in <name>?", then calls the BFF end route. Ingest
 * types /exit in the claude pane, kills it after a grace time, and ends the
 * session's shell. The pane closes, so the agent icon leaves the left bar.
 * WHY a confirm step: it stops a process and can cut a running turn.
 * WHY position fixed: the sidebar agent list scrolls and would cut off a
 * popover inside it.
 */

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Power } from 'lucide-react'
import { notifySessionsRefresh } from '@/lib/agent-tools/client-hooks'
import { cn } from '@/lib/utils'
import type { EndSessionResponse } from '@/types/terminal'
import { toolUrl } from '@/lib/agent-tools/client/api'

/** The popover width in px; the CSS uses the same value. */
export const END_POPOVER_WIDTH = 260
/** Space between the anchor and the popover, and to the window edge. */
const GAP = 8

/** Where the popover opens: right of a sidebar icon, or below a header button. */
export type PopoverSide = 'right' | 'below'

/** The anchor box, as getBoundingClientRect gives it. */
export type AnchorRect = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>

/**
 * The popover's top-left corner, kept inside the window.
 *
 * @param anchor        - The element it belongs to
 * @param side          - Right of it (sidebar) or below it, right-aligned (header)
 * @param viewportWidth - The window width
 */
export function popoverPosition(anchor: AnchorRect, side: PopoverSide, viewportWidth: number): { top: number; left: number } {
  const left = side === 'right' ? anchor.right + GAP + 6 : anchor.right - END_POPOVER_WIDTH
  const top = side === 'right' ? anchor.top : anchor.bottom + GAP
  return { top, left: Math.max(GAP, Math.min(left, viewportWidth - END_POPOVER_WIDTH - GAP)) }
}

/**
 * Ask the BFF to end a session.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 * @returns forced when claude was killed; else the error text
 */
export async function requestEndSession(
  toolId: string,
  sessionId: string,
): Promise<{ ok: true; forced: boolean } | { ok: false; error: string }> {
  try {
    const res = await fetch(toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/end`), { method: 'POST' })
    const data = await res.json().catch(() => ({})) as Partial<EndSessionResponse> & { error?: string }
    if (res.ok && data.ended) return { ok: true, forced: data.forced === true }
    return { ok: false, error: data.error ?? 'Could not end the session' }
  } catch {
    return { ok: false, error: 'The dashboard does not answer' }
  }
}

/**
 * The confirm popover that End session and Close shell share: an optional
 * menu step, then the question.
 *
 * WHY shared: both stop processes on this machine, so both ask the same way,
 * and close the same way on Escape or a click outside.
 *
 * @param ariaLabel   - The dialog's name, such as "End my-session"
 * @param menu        - When set, start with a menu: its title and its one item; else with the question
 * @param question    - The question, such as "End claude in my-session?"
 * @param note        - What stops, under the question
 * @param confirmText - The confirm button; busyText while it waits
 * @param onConfirm   - Does it; null when it worked, else the error text to show
 * @param anchorRef   - The element that opened it: a click on it is not "outside", so it can toggle
 * @param onDone      - After onConfirm worked
 * @param onClose     - Escape, a click outside, or Cancel
 */
export function ConfirmPopover({
  ariaLabel,
  anchor,
  side,
  menu,
  question,
  note,
  confirmText,
  busyText,
  anchorRef,
  onConfirm,
  onDone,
  onClose,
}: {
  ariaLabel: string
  anchor: AnchorRect
  side: PopoverSide
  menu?: { title: string; item: string }
  question: string
  note: string
  confirmText: string
  busyText: string
  anchorRef?: RefObject<HTMLElement | null>
  onConfirm: () => Promise<string | null>
  onDone: () => void
  onClose: () => void
}) {
  const [step, setStep] = useState<'menu' | 'confirm'>(menu ? 'menu' : 'confirm')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target) || anchorRef?.current?.contains(target)) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose, anchorRef])

  const confirm = async () => {
    setBusy(true)
    setError(null)
    const failed = await onConfirm()
    if (failed === null) {
      onDone()
      return
    }
    setError(failed)
    setBusy(false)
  }

  const { top, left } = popoverPosition(anchor, side, typeof window === 'undefined' ? 1024 : window.innerWidth)
  const position = { '--pop-top': `${top}px`, '--pop-left': `${left}px` } as CSSProperties

  return (
    <div ref={rootRef} className="end-session-popover" style={position} role="dialog" aria-label={ariaLabel}>
      {step === 'menu' && menu ? (
        <>
          <div className="end-session-title">{menu.title}</div>
          <button type="button" className="end-session-menu-item" onClick={() => setStep('confirm')}>
            <Power aria-hidden="true" />
            {menu.item}
          </button>
        </>
      ) : (
        <>
          <div className="end-session-title">{question}</div>
          <div className="end-session-text">{note}</div>
          {error && <div className="end-session-error" role="alert">{error}</div>}
          <div className="end-session-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="button" className="btn end-session-confirm" disabled={busy} onClick={() => void confirm()}>
              {busy ? busyText : confirmText}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * The End session popover: an optional menu step ("End session"), then the confirm step.
 *
 * @param withMenu - Start with the menu (right-click on an icon); else with the confirm step
 * @param anchorRef - The element that opened it: a click on it is not "outside", so it can toggle
 * @param onEnded  - After claude ended; the live agents list reloads too
 * @param onClose  - Escape, a click outside, or Cancel
 */
export function EndSessionPopover({
  toolId,
  sessionId,
  label,
  anchor,
  side,
  withMenu,
  anchorRef,
  onEnded,
  onClose,
}: {
  toolId: string
  sessionId: string
  label: string
  anchor: AnchorRect
  side: PopoverSide
  withMenu: boolean
  anchorRef?: RefObject<HTMLElement | null>
  onEnded: () => void
  onClose: () => void
}) {
  const end = async () => {
    const result = await requestEndSession(toolId, sessionId)
    if (!result.ok) return result.error
    notifySessionsRefresh()
    return null
  }
  return (
    <ConfirmPopover
      ariaLabel={`End ${label}`}
      anchor={anchor}
      side={side}
      menu={withMenu ? { title: label, item: 'End session' } : undefined}
      question={`End claude in ${label}?`}
      note="A running turn stops. The session shell ends too."
      confirmText="End"
      busyText="Ending…"
      anchorRef={anchorRef}
      onConfirm={end}
      onDone={onEnded}
      onClose={onClose}
    />
  )
}

/**
 * The End button of the session page header, with its confirm popover.
 *
 * @param label   - The session's name for the question
 * @param onEnded - After claude ended (the page closes the terminal and the shell)
 */
export function EndSessionButton({
  toolId,
  sessionId,
  label,
  onEnded,
}: {
  toolId: string
  sessionId: string
  label: string
  onEnded: () => void
}) {
  const [anchor, setAnchor] = useState<AnchorRect | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={cn('btn', 'end-session-button', anchor && 'is-active')}
        title="End this claude: /exit, and its shell"
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
      >
        <Power className="end-session-icon" aria-hidden="true" />
        End
      </button>
      {anchor && (
        <EndSessionPopover
          toolId={toolId}
          sessionId={sessionId}
          label={label}
          anchor={anchor}
          side="below"
          withMenu={false}
          anchorRef={buttonRef}
          onClose={() => setAnchor(null)}
          onEnded={() => {
            setAnchor(null)
            onEnded()
          }}
        />
      )}
    </>
  )
}
