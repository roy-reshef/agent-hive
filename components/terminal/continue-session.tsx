'use client'

/**
 * Continue dialog: open a terminal for a session that has no claude in agenthive tmux.
 *
 * WHAT: asks the BFF (GET .../continue) where a new claude would run and if
 * `claude --resume` can continue the conversation. When it can, the dialog
 * asks: Resume, or Start new. When it cannot, it starts a new claude in the
 * session's folder at once and says why it did not resume. Both use the
 * session's profile and folder, which ingest takes from the session.
 * WHY ask only when resume works: otherwise a new claude is the only way, so
 * a question would add a click and no choice.
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toolUrl } from '@/lib/agent-tools/client/api'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { ContinueMode, ContinueOptions, NewAgentResponse } from '@/types/terminal'

/** An answer of the BFF, or the reason it failed. */
type Answer<T> = T | { error: string }

/** The first pane size; the browser resizes it when it attaches. */
const FIRST_SIZE = { cols: 120, rows: 32 }

/**
 * Send one request to the session's continue route.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 * @param init      - Method and body
 * @returns The JSON answer, or { error } with the BFF's reason
 */
async function requestContinue<T>(toolId: AgentToolId, sessionId: string, init?: RequestInit): Promise<Answer<T>> {
  try {
    const res = await fetch(toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/continue`), { cache: 'no-store', ...init })
    const data = await res.json().catch(() => ({})) as T & { error?: string }
    return res.ok ? data : { error: data.error ?? 'Could not continue the session' }
  } catch {
    return { error: 'The dashboard does not answer' }
  }
}

/**
 * Where a new claude would run, and whether it can resume.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 */
export function fetchContinueOptions(toolId: AgentToolId, sessionId: string): Promise<Answer<ContinueOptions>> {
  return requestContinue<ContinueOptions>(toolId, sessionId)
}

/**
 * Resume the session, or start a new claude in its folder.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 * @param mode      - resume or new
 */
export function startContinue(toolId: AgentToolId, sessionId: string, mode: ContinueMode): Promise<Answer<NewAgentResponse>> {
  return requestContinue<NewAgentResponse>(toolId, sessionId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, ...FIRST_SIZE }),
  })
}

/**
 * The dialog. A modal in the middle of the page; Escape or a click outside
 * closes it, except while a claude starts.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 * @param profile   - The session's profile, to show
 * @param onStarted - Gets the tmux session name of the new claude
 * @param onClose   - Closes the dialog
 */
export function ContinueDialog({
  toolId,
  sessionId,
  profile,
  onStarted,
  onClose,
}: {
  toolId: AgentToolId
  sessionId: string
  profile: string | undefined
  onStarted: (name: string) => void
  onClose: () => void
}) {
  const [options, setOptions] = useState<ContinueOptions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState<ContinueMode | null>(null)
  // The latest callbacks, so the check below runs once per session.
  const onStartedRef = useRef(onStarted)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onStartedRef.current = onStarted
    onCloseRef.current = onClose
  })

  const start = async (mode: ContinueMode) => {
    setStarting(mode)
    setError(null)
    const answer = await startContinue(toolId, sessionId, mode)
    if ('error' in answer) {
      setError(answer.error)
      setStarting(null)
      return
    }
    onStartedRef.current(answer.name)
  }
  const startRef = useRef(start)
  useEffect(() => { startRef.current = start })

  // Check the session; without a resume, start a new claude at once.
  // WHY `alive`: a dev re-run of the effect must not start a second claude.
  useEffect(() => {
    let alive = true
    void fetchContinueOptions(toolId, sessionId).then((answer) => {
      if (!alive) return
      if ('error' in answer) {
        setError(answer.error)
        return
      }
      setOptions(answer)
      if (!answer.resumable) void startRef.current('new')
    })
    return () => { alive = false }
  }, [toolId, sessionId])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !starting) onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [starting])

  const busy = starting !== null
  return createPortal(
    <div
      className="new-agent-backdrop"
      onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}
    >
      <div className="new-agent-dialog" role="dialog" aria-modal="true" aria-label="Open a terminal">
        <div className="new-agent-title">Open a terminal</div>
        {!options && !error && <div className="continue-note">Checking the session…</div>}
        {options && (
          <>
            <div className="new-agent-field">
              <span className="new-agent-label">Profile</span>
              <span>{profile || 'unknown'}</span>
            </div>
            <div className="new-agent-field">
              <span className="new-agent-label">Folder</span>
              <code className="continue-folder">{options.cwd}</code>
            </div>
            <div className="continue-note">
              {options.resumable
                ? 'This session does not run in agenthive tmux. Resume its conversation, or start a new claude in its folder?'
                : `It cannot resume. ${options.reason ?? ''} A new claude starts in its folder.`}
            </div>
          </>
        )}
        {error && <div className="new-agent-error" role="alert">{error}</div>}
        <div className="new-agent-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {error ? 'Close' : 'Cancel'}
          </button>
          {options?.resumable && (
            <>
              <button type="button" className="btn" onClick={() => void start('new')} disabled={busy}>
                {starting === 'new' ? 'Starting…' : 'Start new'}
              </button>
              <button type="button" className="btn new-agent-start" onClick={() => void start('resume')} disabled={busy}>
                {starting === 'resume' ? 'Resuming…' : 'Resume'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
