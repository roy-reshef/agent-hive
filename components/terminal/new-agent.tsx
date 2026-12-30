'use client'

/**
 * New agent: the "+" in the left bar, its dialog, and the status of a new claude.
 *
 * WHAT: the dialog asks for claude, a shell or a work item, a profile and a
 * directory (a folder browser, see dir-picker.tsx). For a claude it also asks
 * for its model and its first task, both optional. Claude starts in the
 * agenthive tmux server (BFF POST /agents), and the New agent page of its tmux
 * session opens. A work item (BFF POST /factory/items) takes a title, and
 * optionally an id, a link and details. Under the folder browser it shows
 * the repository of the folder, a choice of the repositories below it, or a
 * switch that makes the folder a new repository. Its loop agent starts in a
 * new worktree of that repository, with the settings of Settings >
 * Automation, and opens on the same New agent page. That page asks for the status until claude has a session. A shell
 * (BFF POST /shells) opens on its shell page, and the left bar lists it
 * while it runs (see sidebar-shells.tsx).
 * WHY a page by tmux session name: claude writes no transcript before the
 * first prompt, and a shell writes none, so there is no session page to open.
 * WHY a shell takes a profile too: its CLAUDE_CONFIG_DIR is that profile's,
 * so a claude that you start in it uses that profile.
 */

import { useEffect, useId, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { useAgentTool, useProfiles } from '@/lib/agent-tools/client-hooks'
import { useProfileStore } from '@/stores/profile-store'
import { defaultProfile, recentDirs } from '@/lib/terminal/new-agent'
import { chosenDir, firstState, type PickerState } from '@/lib/terminal/dir-picker'
import { DirPicker } from './dir-picker'
import { cn } from '@/lib/utils'
import { fetchToolApi, toolUrl } from '@/lib/agent-tools/client/api'
import { usePolledToolApi, type PollOptions } from '@/lib/agent-tools/client/polling'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { FactoryFolder } from '@/types/automation'
import { AGENT_MODELS, AGENT_PROMPT_MAX_CHARS, type AgentModel, type NewAgentResponse, type NewAgentStatus } from '@/types/terminal'

/** What the dialog starts: a claude, a plain shell, or the loop agent of a work item. */
export type NewKind = 'claude' | 'shell' | 'item'

/** The text of each kind in the dialog. */
const KIND_TEXT: Record<NewKind, { option: string; title: string; start: string; failed: string }> = {
  claude: { option: 'Claude', title: 'New agent', start: 'Start claude', failed: 'Could not start claude' },
  shell: { option: 'Shell', title: 'New shell', start: 'Open shell', failed: 'Could not start the shell' },
  item: { option: 'Work item', title: 'New work item', start: 'Start work item', failed: 'Could not start the work item' },
}

/** The BFF path that starts each kind. */
const START_PATH: Record<NewKind, string> = { claude: '/agents', shell: '/shells', item: '/factory/items' }

/** The models of the dialog; '' sends no model, so the profile's own setting applies. */
const MODEL_OPTIONS: ReadonlyArray<{ value: AgentModel | ''; label: string }> = [
  { value: '', label: 'Default' },
  ...AGENT_MODELS.map((model) => ({ value: model, label: model[0].toUpperCase() + model.slice(1) })),
]

/**
 * One choice of the dialog: a label and a row of options, one of them active.
 *
 * @param label    - The label
 * @param options  - The options, in order
 * @param value    - The active option
 * @param onChange - Gets the option you pick
 */
function Choice<T extends string>({ label, options, value, onChange }: {
  label: string
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="new-agent-field">
      <span className="new-agent-label">{label}</span>
      <div className="seg is-small" role="radiogroup" aria-label={label}>
        {options.map((each) => (
          <button
            key={each.value}
            type="button"
            role="radio"
            aria-checked={each.value === value}
            className={cn('seg-option', each.value === value && 'is-active')}
            onClick={() => onChange(each.value)}
          >
            {each.label}
          </button>
        ))}
      </div>
    </div>
  )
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

/** What the dialog knows about the chosen folder of a work item. */
type FolderAnswer = FactoryFolder | { kind: 'error'; error: string }

/**
 * Hook: what the chosen folder is for a work item (BFF GET /factory/folder).
 * Null while it loads, and while the dialog does not start a work item.
 *
 * @param toolId - Current tool
 * @param folder - The chosen folder
 * @param active - True when the dialog starts a work item
 */
export function useFactoryFolder(toolId: string, folder: string, active: boolean): FolderAnswer | null {
  const [found, setFound] = useState<{ folder: string; answer: FolderAnswer } | null>(null)
  useEffect(() => {
    if (!active || !folder) return
    let alive = true
    fetchToolApi<FactoryFolder>(toolId, '/factory/folder', { path: folder }, { cache: 'no-store' })
      .then((answer) => { if (alive) setFound({ folder, answer }) })
      .catch((err: Error) => { if (alive) setFound({ folder, answer: { kind: 'error', error: err.message || 'Could not read the folder' } }) })
    return () => { alive = false }
  }, [toolId, folder, active])
  return active && found?.folder === folder ? found.answer : null
}

/**
 * A path below a folder, relative to it; else the path as it is.
 *
 * @param target - The path
 * @param folder - The folder
 */
function below(target: string, folder: string): string {
  return target.startsWith(`${folder}/`) ? target.slice(folder.length + 1) : target
}

/**
 * Where a work item works, under the folder browser: the repository of the
 * chosen folder, a choice of the repositories below it, or a switch that
 * makes the folder a new repository.
 *
 * WHY a switch that you must turn on: git init changes your folder, so it
 * happens only when you ask, and only for the folder that you asked it for.
 *
 * @param folder   - The chosen folder
 * @param found    - What the folder is; null while it loads
 * @param repo     - The chosen repository below the folder
 * @param onRepo   - Gets the repository that you choose
 * @param initRepo - True when you asked to make the folder a repository
 * @param onInit   - Gets the new value of that switch
 */
function ItemPlace({ folder, found, repo, onRepo, initRepo, onInit }: {
  folder: string
  found: FolderAnswer | null
  repo: string
  onRepo: (repo: string) => void
  initRepo: boolean
  onInit: (on: boolean) => void
}) {
  const repoId = useId()
  if (!found) return <div className="new-agent-note">Looking for a git repository…</div>
  if (found.kind === 'error') return <div className="new-agent-note is-error">{found.error}</div>
  if (found.kind === 'repo') {
    return <div className="new-agent-note">Repository <span className="dir-chosen-path">{found.repo}</span></div>
  }
  if (found.kind === 'parent') {
    return (
      <div className="new-agent-field">
        <label className="new-agent-label" htmlFor={repoId}>Repository</label>
        <select id={repoId} className="new-agent-input" value={repo} onChange={(event) => onRepo(event.target.value)}>
          {found.repos.map((each) => <option key={each} value={each}>{below(each, folder)}</option>)}
        </select>
        <span className="new-agent-note">The agents work in a worktree of this repository, and can read the files of the folder.</span>
      </div>
    )
  }
  return (
    <label className="new-agent-check">
      <input type="checkbox" checked={initRepo} onChange={(event) => onInit(event.target.checked)} />
      This folder is not a git repository. Make it one: git init and an empty first commit.
    </label>
  )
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
 * The dialog: claude or shell, profile, model, directory, task, Start. A
 * modal in the middle of the page. It closes on Escape (see NewAgentButton)
 * or a click outside it. Ctrl+Enter starts from any field.
 *
 * WHY a modal: the folder browser needs more room than a popover by the "+".
 * WHY a click outside does not close it while the task has text: one wrong
 * click would lose the text.
 * WHY no Start while the name field of a new folder is open: claude would
 * start in the folder around it.
 * WHY no model for a work item: its loop agent and its agents take their
 * models from Settings > Automation.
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
  // null: you did not move yet, so the newest directory of the profile is selected.
  const [moved, setMoved] = useState<PickerState | null>(null)
  const folder = moved ?? firstState(dirs[0])
  const cwd = chosenDir(folder)
  const taskId = useId()
  const titleId = useId()
  const keyId = useId()
  const linkId = useId()
  const [model, setModel] = useState<AgentModel | ''>('')
  const [task, setTask] = useState('')
  const [item, setItem] = useState({ title: '', key: '', link: '' })
  const found = useFactoryFolder(toolId, cwd, kind === 'item')
  const [repoChoice, setRepoChoice] = useState('')
  const repo = found?.kind === 'parent' ? (found.repos.includes(repoChoice) ? repoChoice : found.repos[0]) : ''
  // The folder that you asked to make a repository; the switch is off for any other folder.
  const [initFor, setInitFor] = useState('')
  const initRepo = found?.kind === 'plain' && initFor === cwd
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const itemBlocked = !item.title.trim() || !found || found.kind === 'error' || (found.kind === 'plain' && !initRepo)
  const blocked = starting || folder.naming || !profile || !cwd || (kind === 'item' && itemBlocked)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (blocked) return
    setStarting(true)
    setError(null)
    try {
      const res = await fetch(toolUrl(toolId, START_PATH[kind]), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'item'
          ? { profile, folder: cwd, cols: 120, rows: 32, ...item, details: task, ...(repo && { repo }), ...(initRepo && { initRepo }) }
          : {
              profile, cwd, cols: 120, rows: 32,
              ...(kind === 'claude' && model && { model }),
              ...(kind === 'claude' && task.trim() && { prompt: task }),
            }),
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

  const onKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    event.currentTarget.requestSubmit()
  }

  return createPortal(
    <div
      className="new-agent-backdrop"
      onPointerDown={(event) => { if (event.target === event.currentTarget && !task.trim() && !item.title.trim()) onClose() }}
    >
      <form className={cn('new-agent-dialog', kind === 'item' && 'is-item')} role="dialog" aria-modal="true" aria-label={text.title} onSubmit={submit} onKeyDown={onKeyDown}>
        <div className="new-agent-title">{text.title}</div>
        <div className="new-agent-choices">
          <Choice
            label="Start"
            options={(Object.keys(KIND_TEXT) as NewKind[]).map((each) => ({ value: each, label: KIND_TEXT[each].option }))}
            value={kind}
            onChange={setKind}
          />
          <Choice
            label="Profile"
            options={profiles.map(({ name }) => ({ value: name, label: name }))}
            value={profile}
            onChange={(name) => { setChosen(name); setMoved(null) }}
          />
          {kind === 'claude' && <Choice label="Model" options={MODEL_OPTIONS} value={model} onChange={setModel} />}
        </div>
        <DirPicker
          toolId={toolId}
          state={folder}
          recent={dirs}
          onMove={(change) => setMoved((prev) => change(prev ?? firstState(dirs[0])))}
        />
        {kind === 'item' && (<>
          <ItemPlace
            folder={cwd}
            found={found}
            repo={repo}
            onRepo={setRepoChoice}
            initRepo={initRepo}
            onInit={(on) => setInitFor(on ? cwd : '')}
          />
          <div className="new-agent-field">
            <label className="new-agent-label" htmlFor={titleId}>Title</label>
            <input
              id={titleId}
              className="new-agent-input"
              maxLength={200}
              placeholder="What the item is about"
              value={item.title}
              autoFocus
              onChange={(event) => setItem({ ...item, title: event.target.value })}
            />
          </div>
          <div className="new-agent-pair">
            <div className="new-agent-field">
              <label className="new-agent-label" htmlFor={keyId}>Id (optional)</label>
              <input
                id={keyId}
                className="new-agent-input"
                maxLength={80}
                placeholder="Such as RES-190"
                value={item.key}
                onChange={(event) => setItem({ ...item, key: event.target.value })}
              />
            </div>
            <div className="new-agent-field">
              <label className="new-agent-label" htmlFor={linkId}>Link (optional)</label>
              <input
                id={linkId}
                className="new-agent-input"
                maxLength={1000}
                placeholder="The ticket"
                value={item.link}
                onChange={(event) => setItem({ ...item, link: event.target.value })}
              />
            </div>
          </div>
        </>)}
        {kind !== 'shell' && (
          <div className="new-agent-field">
            <label className="new-agent-label" htmlFor={taskId}>{kind === 'item' ? 'Details (optional)' : 'Task (optional)'}</label>
            <textarea
              id={taskId}
              className="new-agent-input new-agent-task"
              rows={3}
              maxLength={AGENT_PROMPT_MAX_CHARS}
              placeholder={kind === 'item'
                ? 'What to do. The loop agent works in a new worktree of the repository. Ctrl+Enter starts.'
                : 'What claude does first. Empty: it waits for you. Ctrl+Enter starts.'}
              value={task}
              autoFocus={kind === 'claude'}
              onChange={(event) => setTask(event.target.value)}
            />
          </div>
        )}
        {error && <div className="new-agent-error" role="alert">{error}</div>}
        <div className="new-agent-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn new-agent-start" disabled={blocked}>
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
