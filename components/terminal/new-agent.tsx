'use client'

/**
 * New agent: the "+" in the left bar, its dialog, and the status of a new claude.
 *
 * WHAT: the dialog asks for claude or a shell, a profile and a directory (a
 * folder browser, see dir-picker.tsx). Claude starts in the agenthive tmux
 * server (BFF POST /agents), and the New agent page of its tmux session
 * opens. That page asks for the status until claude has a session. A shell
 * (BFF POST /shells) opens on its shell page, and the left bar lists it
 * while it runs (see sidebar-shells.tsx).
 * WHY a page by tmux session name: claude writes no transcript before the
 * first prompt, and a shell writes none, so there is no session page to open.
 * WHY a shell takes a profile too: its CLAUDE_CONFIG_DIR is that profile's,
 * so a claude that you start in it uses that profile.
 */

import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { useAgentTool, useProfiles } from '@/lib/agent-tools/client-hooks'
import { useProfileStore } from '@/stores/profile-store'
import { defaultProfile, recentDirs } from '@/lib/terminal/new-agent'
import { folderValue } from '@/lib/terminal/dir-picker'
import { DirPicker } from './dir-picker'
import { cn } from '@/lib/utils'
import { fetchToolApi, toolUrl } from '@/lib/agent-tools/client/api'
import { usePolledToolApi, type PollOptions } from '@/lib/agent-tools/client/polling'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { NewAgentResponse, NewAgentStatus } from '@/types/terminal'

/** What the dialog starts: a claude, or a plain shell. */
export type NewKind = 'claude' | 'shell'

/** The text of each kind in the dialog. */
const KIND_TEXT: Record<NewKind, { option: string; title: string; start: string; failed: string }> = {
  claude: { option: 'Claude', title: 'New agent', start: 'Start claude', failed: 'Could not start claude' },
  shell: { option: 'Shell', title: 'New shell', start: 'Open shell', failed: 'Could not start the shell' },
}

/**
 * The page path of what the dialog started, below the tool.
 *
 * @param kind - What started
 * @param name - Its tmux session name
 */
export function newPagePath(kind: NewKind, name: string): string {
  return `/${kind === 'shell' ? 'shells' : 'agents'}/${encodeURIComponent(name)}`
}

/** How often the New agent page asks whether claude has a session. */
const STATUS_POLL_MS = 2_000

/** Asks again until the session is ready or the tmux session ended; a failed read asks again too. */
const STATUS_POLL: PollOptions<NewAgentStatus> = {
  intervalMs: STATUS_POLL_MS,
  fallbackError: 'Failed to load the new agent status',
  keepPolling: (status) => status.running && !status.ready,
}

/**
 * Hook: whether the dashboard can start a claude (terminal control is on).
 * False until known.
 *
 * @param toolId - Current tool
 */
export function useNewAgentsAvailable(toolId: string): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let alive = true
    fetchToolApi<{ available?: boolean }>(toolId, '/agents', undefined, { cache: 'no-store' })
      .then((data) => { if (alive) setAvailable(data.available === true) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [toolId])
  return available
}

/**
 * Hook: the recent session directories of a profile, for the dialog's suggestions.
 *
 * @param toolId  - Current tool
 * @param profile - The chosen profile; '' asks for nothing
 */
export function useRecentDirs(toolId: string, profile: string): string[] {
  const [dirs, setDirs] = useState<{ profile: string; dirs: string[] }>({ profile: '', dirs: [] })
  useEffect(() => {
    if (!profile) return
    let alive = true
    fetchToolApi<{ sessions?: Array<{ cwd?: string }> }>(toolId, '/sessions', { profile, limit: '100' }, { cache: 'no-store' })
      .then((data) => { if (alive) setDirs({ profile, dirs: recentDirs(data.sessions ?? []) }) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [toolId, profile])
  return dirs.profile === profile ? dirs.dirs : []
}

/**
 * Hook: the status of a new claude, asked again until its session is ready
 * or its tmux session ended. Null until the first answer.
 *
 * @param toolId - Current tool
 * @param name   - tmux session name
 */
export function useNewAgentStatus(toolId: string, name: string): NewAgentStatus | null {
  return usePolledToolApi<NewAgentStatus>(toolId, `/agents/${encodeURIComponent(name)}`, undefined, STATUS_POLL).data
}

/**
 * The dialog: claude or shell, profile, directory, Start. A modal in the
 * middle of the page. It closes on Escape (see NewAgentButton) or a click outside it.
 *
 * WHY a modal: the folder browser needs more room than a popover by the "+".
 * WHY the first directory ends with "/": the list then shows what is in it.
 *
 * @param toolId    - Current tool
 * @param onStarted - Gets what started and its tmux session name
 * @param onClose   - Closes the dialog
 */
export function NewAgentDialog({
  toolId,
  onStarted,
  onClose,
}: {
  toolId: AgentToolId
  onStarted: (kind: NewKind, name: string) => void
  onClose: () => void
}) {
  const [kind, setKind] = useState<NewKind>('claude')
  const text = KIND_TEXT[kind]
  const { profiles } = useProfiles(toolId)
  const selected = useProfileStore((s) => s.profile)
  const [chosen, setChosen] = useState('')
  const profile = chosen || defaultProfile(profiles.map((p) => p.name), selected)
  const dirs = useRecentDirs(toolId, profile)
  // null: not typed yet, so the newest directory of the profile shows.
  const [typed, setTyped] = useState<string | null>(null)
  const cwd = typed ?? (dirs[0] ? folderValue(dirs[0]) : '')
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setStarting(true)
    setError(null)
    try {
      const res = await fetch(toolUrl(toolId, kind === 'shell' ? '/shells' : '/agents'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile, cwd, cols: 120, rows: 32 }),
      })
      const data = await res.json().catch(() => ({})) as Partial<NewAgentResponse> & { error?: string }
      if (res.ok && data.name) {
        onStarted(kind, data.name)
        return
      }
      setError(data.error ?? text.failed)
    } catch {
      setError('The dashboard does not answer')
    }
    setStarting(false)
  }

  return createPortal(
    <div
      className="new-agent-backdrop"
      onPointerDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <form className="new-agent-dialog" role="dialog" aria-modal="true" aria-label={text.title} onSubmit={submit}>
        <div className="new-agent-title">{text.title}</div>
        <div className="new-agent-field">
          <span className="new-agent-label">Start</span>
          <div className="seg is-small" role="radiogroup" aria-label="Start">
            {(Object.keys(KIND_TEXT) as NewKind[]).map((each) => (
              <button
                key={each}
                type="button"
                role="radio"
                aria-checked={each === kind}
                className={cn('seg-option', each === kind && 'is-active')}
                onClick={() => setKind(each)}
              >
                {KIND_TEXT[each].option}
              </button>
            ))}
          </div>
        </div>
        <div className="new-agent-field">
          <span className="new-agent-label">Profile</span>
          <div className="seg is-small" role="radiogroup" aria-label="Profile">
            {profiles.map(({ name }) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={name === profile}
                className={cn('seg-option', name === profile && 'is-active')}
                onClick={() => { setChosen(name); setTyped(null) }}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        <DirPicker toolId={toolId} value={cwd} typed={typed !== null} recent={dirs} onChange={setTyped} />
        {error && <div className="new-agent-error" role="alert">{error}</div>}
        <div className="new-agent-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn new-agent-start" disabled={starting || !profile || !cwd.trim()}>
            {starting ? 'Starting…' : text.start}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

/**
 * The "+" in the left bar, under the agent and shell icons; nothing while
 * terminal control is off. Its dialog closes on Escape or a click outside it.
 */
export function NewAgentButton() {
  const { toolId, href } = useAgentTool()
  const router = useRouter()
  const available = useNewAgentsAvailable(toolId)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (!available) return null
  return (
    <div className="sidebar-new-agent">
      <button
        type="button"
        className={cn('sidebar-nav-item', open && 'is-open')}
        title="New agent or shell"
        aria-label="New agent or shell"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sidebar-new-agent-circle" aria-hidden="true">
          <Plus />
        </span>
      </button>
      {open && (
        <NewAgentDialog
          toolId={toolId}
          onClose={() => setOpen(false)}
          onStarted={(kind, name) => {
            setOpen(false)
            router.push(href(newPagePath(kind, name)))
          }}
        />
      )}
    </div>
  )
}
