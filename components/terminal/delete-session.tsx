'use client'

/**
 * Delete session: the Delete button of the session page and its confirm step.
 *
 * WHAT: asks "Delete <name>?", then calls the BFF delete route. Ingest ends
 * the claude when it runs in agenthive tmux, deletes the session and its
 * subagents from the Claude Code profile (transcript, session folder, rewind
 * history), and from AgentHive (notes, pin, metrics). Then the page opens
 * Missions, because the session is gone.
 * WHY a confirm step: there is no undo, and claude --resume cannot open the
 * session again.
 * WHY it shows when claude does not run: most sessions you delete are old.
 */

import { useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { notifySessionsRefresh } from '@/lib/agent-tools/client-hooks'
import { toolUrl } from '@/lib/agent-tools/client/api'
import { cn } from '@/lib/utils'
import type { DeleteSessionResponse } from '@/types/terminal'
import { ConfirmPopover, type AnchorRect } from './end-session'

/**
 * Ask the BFF to delete a session.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 * @returns ok, or the error text
 */
export async function requestDeleteSession(
  toolId: string,
  sessionId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/delete`), { method: 'POST' })
    const data = await res.json().catch(() => ({})) as Partial<DeleteSessionResponse> & { error?: string }
    if (res.ok && data.deleted) return { ok: true }
    return { ok: false, error: data.error ?? 'Could not delete the session' }
  } catch {
    return { ok: false, error: 'The dashboard does not answer' }
  }
}

/**
 * The Delete button of the session page header, with its confirm popover.
 *
 * @param label     - The session's name for the question
 * @param onDeleted - After the session was deleted (the page leaves it)
 */
export function DeleteSessionButton({
  toolId,
  sessionId,
  label,
  onDeleted,
}: {
  toolId: string
  sessionId: string
  label: string
  onDeleted: () => void
}) {
  const [anchor, setAnchor] = useState<AnchorRect | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const remove = async () => {
    const result = await requestDeleteSession(toolId, sessionId)
    if (!result.ok) return result.error
    notifySessionsRefresh()
    return null
  }
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={cn('btn', 'end-session-button', anchor && 'is-active')}
        title="Delete this session from Claude Code and AgentHive"
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
      >
        <Trash2 className="end-session-icon" aria-hidden="true" />
        Delete
      </button>
      {anchor && (
        <ConfirmPopover
          ariaLabel={`Delete ${label}`}
          anchor={anchor}
          side="below"
          question={`Delete this session of ${label}?`}
          note="A running claude ends first. Its transcript, subagents and rewind history go from Claude Code, and its notes, pin and metrics from AgentHive. This cannot be undone."
          confirmText="Delete"
          busyText="Deleting…"
          anchorRef={buttonRef}
          onConfirm={remove}
          onDone={() => {
            setAnchor(null)
            onDeleted()
          }}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  )
}
