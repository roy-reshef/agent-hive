'use client'

/**
 * Dialog answer: the permission prompt or question of one agent, with a
 * button for each option and a field for your own text. It shows on the
 * agent's Missions card and in the Chat tab of the bottom panel.
 *
 * WHAT: a press on an option sends its number key. Send sends your text with
 * the text option ("Type something." of a question, "No" of a permission
 * prompt). The BFF passes it to ingest, which types it into the agent's tmux
 * pane only while the pane still shows this dialog (its signature), and says
 * why when it did not. After a sent answer the block says "Sent"; the pane
 * watch reports the closed dialog in about 2 s, and the block goes.
 * WHY: you answer another agent from the session you work in, without
 * opening its terminal.
 * WHY the parent keys the block by the dialog signature: a new dialog starts
 * with no state and an empty field.
 */

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { toolUrl } from '@/lib/agent-tools/client/api'
import { notifySessionsRefresh } from '@/lib/agent-tools/client/live-updates'
import { cn } from '@/lib/utils'
import type { DialogView } from '@/types/hive'
import { ANSWER_TEXT_MAX, isAnswerText, type AnswerDialogRequest, type AnswerDialogResponse } from '@/types/terminal'

/** How long "Sent" holds the buttons, when the dialog does not close. Then you can answer again. */
export const SENT_HOLD_MS = 5_000

/**
 * Ask the BFF to answer the dialog of a session.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 * @param answer    - The dialog signature, the option key, and your text or none
 * @returns ok, or the reason nothing was typed
 */
export async function requestAnswer(
  toolId: string,
  sessionId: string,
  answer: AnswerDialogRequest,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(
      toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/answer`),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(answer) },
    )
    const data = await res.json().catch(() => ({})) as Partial<AnswerDialogResponse> & { error?: string }
    if (res.ok && data.sent) return { ok: true }
    return { ok: false, error: data.error ?? 'Could not answer the dialog' }
  } catch {
    return { ok: false, error: 'The dashboard does not answer' }
  }
}

/** Where an answer is: none yet, sending, sent, or refused with a reason. */
type AnswerState = null | 'sending' | 'sent' | { error: string }

interface DialogAnswerProps {
  toolId: string
  sessionId: string
  dialog: DialogView
  /** The link to the agent's terminal or session page */
  link: ReactNode
  className?: string
}

/**
 * One agent's dialog, ready to answer.
 */
export function DialogAnswer({ toolId, sessionId, dialog, link, className }: DialogAnswerProps) {
  const [state, setState] = useState<AnswerState>(null)
  const [text, setText] = useState('')
  const busy = state === 'sending' || state === 'sent'

  useEffect(() => {
    if (state !== 'sent') return
    const timer = setTimeout(() => setState(null), SENT_HOLD_MS)
    return () => clearTimeout(timer)
  }, [state])

  const send = async (answer: Omit<AnswerDialogRequest, 'signature'>) => {
    setState('sending')
    const result = await requestAnswer(toolId, sessionId, { signature: dialog.signature, ...answer })
    if (result.ok) {
      setState('sent')
      notifySessionsRefresh()
    } else {
      setState({ error: result.error })
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (dialog.textKey && isAnswerText(text)) void send({ key: dialog.textKey, text })
  }

  const isPermission = dialog.kind === 'permission'
  return (
    <div className={cn('dialog-answer', className)}>
      <pre className="dialog-answer-text">{dialog.text}</pre>
      {dialog.answerable ? (
        <>
          <div className="dialog-answer-options">
            {dialog.options.map((option) => (
              <button
                key={option.key}
                type="button"
                className="dialog-answer-option"
                title={`${option.key}. ${option.label}`}
                disabled={busy}
                onClick={() => void send({ key: option.key })}
              >
                <span className="dialog-answer-label">{option.key}. {option.label}</span>
                {option.detail && <span className="dialog-answer-detail">{option.detail}</span>}
              </button>
            ))}
          </div>
          {dialog.textKey && (
            <form className="dialog-answer-say" onSubmit={onSubmit}>
              <input
                type="text"
                className="dialog-answer-field"
                value={text}
                maxLength={ANSWER_TEXT_MAX}
                disabled={busy}
                placeholder={isPermission ? 'No, and tell Claude what to do instead' : 'Your own answer'}
                aria-label={isPermission ? 'No, and tell Claude what to do instead' : 'Your own answer'}
                onChange={(e) => setText(e.target.value)}
              />
              <button type="submit" className="btn dialog-answer-send" disabled={busy || !isAnswerText(text)}>Send</button>
            </form>
          )}
        </>
      ) : (
        <p className="dialog-answer-note">This dialog needs more than one key (several questions, many choices, or a draft in its terminal). Answer it in its terminal.</p>
      )}
      <div className="dialog-answer-foot">
        {state === 'sending' && <span className="dialog-answer-status">Sending</span>}
        {state === 'sent' && <span className="dialog-answer-status is-sent">Sent</span>}
        {state !== null && typeof state === 'object' && (
          <span className="dialog-answer-status is-error" role="alert">{state.error}</span>
        )}
        {link}
      </div>
    </div>
  )
}
