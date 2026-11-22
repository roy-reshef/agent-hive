'use client'

/**
 * Close shell: the right-click menu of a sidebar shell icon, the Close button
 * of the shell page, and their confirm step (ConfirmPopover, see end-session.tsx).
 *
 * WHAT: asks "Close shell <name>?", then calls the BFF close route. Ingest
 * kills the shell's tmux session, so the shell and the programs it runs stop.
 * The shell list reloads, so the icon leaves the left bar at once.
 * WHY a confirm step: a shell can run a server or a build that would stop with it.
 */

import { useRef, useState, type RefObject } from 'react'
import { Power } from 'lucide-react'
import { toolUrl } from '@/lib/agent-tools/client/api'
import { notifySessionsRefresh } from '@/lib/agent-tools/client/live-updates'
import { cn } from '@/lib/utils'
import type { CloseShellResponse } from '@/types/terminal'
import { ConfirmPopover, type AnchorRect, type PopoverSide } from './end-session'

/**
 * Ask the BFF to close a shell from the "+" dialog.
 *
 * @param toolId - Current tool
 * @param name   - The shell's tmux session name
 * @returns null when it closed, else the error text
 */
export async function requestCloseShell(toolId: string, name: string): Promise<string | null> {
  try {
    const res = await fetch(toolUrl(toolId, `/shells/${encodeURIComponent(name)}/close`), { method: 'POST' })
    const data = await res.json().catch(() => ({})) as Partial<CloseShellResponse> & { error?: string }
    if (res.ok && data.closed) return null
    return data.error ?? 'Could not close the shell'
  } catch {
    return 'The dashboard does not answer'
  }
}

/**
 * The Close shell popover: an optional menu step ("Close shell"), then the confirm step.
 *
 * @param name      - The shell's tmux session name
 * @param withMenu  - Start with the menu (right-click on an icon); else with the confirm step
 * @param anchorRef - The element that opened it: a click on it is not "outside", so it can toggle
 * @param onClosed  - After the shell closed; the shell list reloads too
 * @param onClose   - Escape, a click outside, or Cancel
 */
export function CloseShellPopover({
  toolId,
  name,
  anchor,
  side,
  withMenu,
  anchorRef,
  onClosed,
  onClose,
}: {
  toolId: string
  name: string
  anchor: AnchorRect
  side: PopoverSide
  withMenu: boolean
  anchorRef?: RefObject<HTMLElement | null>
  onClosed: () => void
  onClose: () => void
}) {
  const close = async () => {
    const failed = await requestCloseShell(toolId, name)
    // WHY the refresh event: the shell list reads again now, not at its next tick.
    if (failed === null) notifySessionsRefresh()
    return failed
  }
  return (
    <ConfirmPopover
      ariaLabel={`Close ${name}`}
      anchor={anchor}
      side={side}
      menu={withMenu ? { title: name, item: 'Close shell' } : undefined}
      question={`Close shell ${name}?`}
      note="The programs that run in it stop too."
      confirmText="Close"
      busyText="Closing…"
      anchorRef={anchorRef}
      onConfirm={close}
      onDone={onClosed}
      onClose={onClose}
    />
  )
}

/**
 * The Close button of the shell page, with its confirm popover.
 *
 * @param name     - The shell's tmux session name
 * @param onClosed - After the shell closed
 */
export function CloseShellButton({ toolId, name, onClosed }: { toolId: string; name: string; onClosed: () => void }) {
  const [anchor, setAnchor] = useState<AnchorRect | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={cn('btn', 'end-session-button', anchor && 'is-active')}
        title="Close this shell and the programs that run in it"
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
      >
        <Power className="end-session-icon" aria-hidden="true" />
        Close
      </button>
      {anchor && (
        <CloseShellPopover
          toolId={toolId}
          name={name}
          anchor={anchor}
          side="below"
          withMenu={false}
          anchorRef={buttonRef}
          onClose={() => setAnchor(null)}
          onClosed={() => {
            setAnchor(null)
            onClosed()
          }}
        />
      )}
    </>
  )
}
