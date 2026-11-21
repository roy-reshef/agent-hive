'use client'

/**
 * Session notes: a scratch pad for each session, in a panel on the right.
 *
 * WHAT: the header button that opens and closes the panel, the panel (a
 * plain textarea that saves itself), and the hook that remembers in this
 * browser whether the panel is open.
 * WHY in the DB (through the BFF) and not in localStorage: the note must
 * outlive this browser and its storage, like the session itself.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { NotebookPen, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { createNoteSaver, type NoteSaver, type NoteSaveResult, type NoteSaveStatus } from '@/lib/notes/note-saver'
import { appendSelection } from '@/lib/notes/note-text'
import { NOTE_MAX_BYTES, type SessionNote } from '@/types/notes'
import { toolUrl } from '@/lib/agent-tools/client/api'

/** Time after the last key before the note saves. */
const SAVE_DELAY_MS = 800
/** Browsers refuse a keepalive request body over 64 KiB. */
const KEEPALIVE_MAX_BYTES = 60 * 1024
const OPEN_STORAGE_KEY = 'agenthive.notes-open'

const STATUS_TEXT: Record<NoteSaveStatus, string> = {
  saved: 'Saved',
  pending: 'Unsaved',
  saving: 'Saving…',
  failed: 'Save failed',
  too_large: `Too large to save (limit ${NOTE_MAX_BYTES / 1024} KB)`,
}

const NOTHING_SELECTED = 'Nothing selected. Hold Shift and drag in the terminal to select text.'

// Whether the panel is open, shared by every hook user in this tab and kept in localStorage.
// WHY a module value next to the storage: the toggle still works when the browser blocks storage.
let notesOpen: boolean | null = null
const openListeners = new Set<() => void>()

function readNotesOpen(): boolean {
  if (notesOpen === null) {
    try {
      notesOpen = window.localStorage.getItem(OPEN_STORAGE_KEY) === '1'
    } catch {
      notesOpen = false
    }
  }
  return notesOpen
}

function subscribeNotesOpen(listener: () => void): () => void {
  openListeners.add(listener)
  return () => { openListeners.delete(listener) }
}

/**
 * Whether the notes panel is open, remembered in this browser for all sessions.
 *
 * WHY useSyncExternalStore: the server render has no localStorage, so it
 * renders closed and React switches to the saved state after hydration,
 * with no mismatch.
 *
 * @returns The open state and a setter that also saves it
 */
export function useNotesOpen(): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(subscribeNotesOpen, readNotesOpen, () => false)
  const setOpen = useCallback((next: boolean) => {
    notesOpen = next
    try {
      window.localStorage.setItem(OPEN_STORAGE_KEY, next ? '1' : '0')
    } catch {
      // Storage blocked: the state lasts until the page reloads.
    }
    openListeners.forEach((listener) => listener())
  }, [])
  return [open, setOpen]
}

export function NotesToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={cn('btn', 'notes-toggle', open && 'is-active')}
      onClick={onToggle}
      aria-pressed={open}
      title={open ? 'Close the notes' : 'Open the notes of this session'}
    >
      <NotebookPen className="notes-toggle-icon" />
      Notes
    </button>
  )
}

/**
 * Save one note through the BFF.
 *
 * @param url  - The BFF notes URL of the session
 * @param body - Note text
 */
async function putNote(url: string, body: string): Promise<NoteSaveResult> {
  const json = JSON.stringify({ body })
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: json,
    // keepalive lets the last save finish when the tab closes.
    keepalive: new TextEncoder().encode(json).length <= KEEPALIVE_MAX_BYTES,
  })
  if (res.ok) return 'saved'
  return res.status === 413 ? 'too_large' : 'failed'
}

/**
 * The notes panel of one session. Give it `key={sessionId}`, so another
 * session gets a new panel and the old one saves its text first.
 *
 * @param toolId       - Provider id from the URL
 * @param sessionId    - Session id
 * @param selectionRef - Reads the terminal selection; set while the live terminal shows
 * @param onClose      - Closes the panel
 */
export function SessionNotes({
  toolId,
  sessionId,
  selectionRef,
  onClose,
}: {
  toolId: string
  sessionId: string
  selectionRef?: RefObject<(() => string) | null>
  onClose: () => void
}) {
  const [body, setBody] = useState('')
  const [load, setLoad] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [status, setStatus] = useState<NoteSaveStatus>('saved')
  const [hint, setHint] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const saverRef = useRef<NoteSaver | null>(null)

  useEffect(() => {
    let alive = true
    const url = toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/notes`)
    void (async () => {
      try {
        const res = await fetch(url, { cache: 'no-store' })
        if (!res.ok) throw new Error(`notes GET ${res.status}`)
        const note = (await res.json()) as SessionNote
        if (!alive) return
        setBody(note.body)
        saverRef.current = createNoteSaver({
          initial: note.body,
          save: (text) => putNote(url, text),
          delayMs: SAVE_DELAY_MS,
          onStatus: setStatus,
        })
        setLoad('ready')
      } catch {
        // No editing without the stored text: a save would overwrite it.
        if (alive) setLoad('failed')
      }
    })()
    const onPageHide = () => void saverRef.current?.flush()
    window.addEventListener('pagehide', onPageHide)
    return () => {
      alive = false
      window.removeEventListener('pagehide', onPageHide)
      void saverRef.current?.flush()
      saverRef.current = null
    }
  }, [toolId, sessionId, attempt])

  const change = (next: string) => {
    setBody(next)
    setHint(null)
    saverRef.current?.change(next)
  }

  const addSelection = () => {
    const next = appendSelection(body, selectionRef?.current?.() ?? '')
    if (next === body) setHint(NOTHING_SELECTED)
    else change(next)
  }

  return (
    <aside className="session-notes" aria-label="Session notes">
      <div className="session-notes-head">
        <span className="session-notes-title">Notes</span>
        {load === 'ready' && (
          <span className={cn('session-notes-status', `is-${status}`)} role="status">{STATUS_TEXT[status]}</span>
        )}
        <button type="button" className="icon-btn session-notes-close" title="Close the notes" onClick={onClose}>
          <X />
        </button>
      </div>
      {load === 'failed' ? (
        <div className="session-notes-error">
          Could not load the note.
          <button type="button" className="btn" onClick={() => { setLoad('loading'); setAttempt((n) => n + 1) }}>
            Retry
          </button>
        </div>
      ) : (
        <textarea
          className="session-notes-text"
          value={body}
          onChange={(event) => change(event.target.value)}
          disabled={load !== 'ready'}
          placeholder={load === 'ready' ? 'Memos for this session. Saved as you type.' : 'Loading…'}
          spellCheck={false}
        />
      )}
      {selectionRef && load === 'ready' && (
        <div className="session-notes-foot">
          <button
            type="button"
            className="btn session-notes-add"
            // Keep the focus (and so the selection) in the terminal.
            onMouseDown={(event) => event.preventDefault()}
            onClick={addSelection}
            title="Add the text selected in the terminal (Shift+drag) to the end of the note"
          >
            Add selection
          </button>
          {hint && <span className="session-notes-hint">{hint}</span>}
        </div>
      )}
    </aside>
  )
}
