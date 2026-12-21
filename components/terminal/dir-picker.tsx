'use client'

/**
 * Folder browser of the New agent dialog, in the style of a file manager.
 *
 * WHAT: Back, Forward and Up, a path bar, places on the left (home, root and
 * the recent session folders) and the folders as icons. A click selects a
 * folder, a double click opens it, and a click on empty space clears the
 * selection. "New folder" creates one in the listed folder. A click on the
 * empty part of the path bar opens a field to type a path; Tab completes it.
 * The last line names the folder that Start uses.
 * WHY ingest lists and creates the folders: a browser never gives a page the
 * full path of a folder you pick (see ingest/terminal/dirs.ts).
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Folder, FolderPlus, HardDrive, History, House, Pencil } from 'lucide-react'
import {
  chosenDir,
  completeTyped,
  folderValue,
  joinFolder,
  matchDirs,
  openFolder,
  pathCrumbs,
  selectFolder,
  splitTyped,
  stepSelection,
  stepTrail,
  tildePath,
  typePath,
  viewedFolder,
  type PickerState,
} from '@/lib/terminal/dir-picker'
import { cn } from '@/lib/utils'
import type { CreateDirResponse, DirListing } from '@/types/terminal'
import { toolUrl } from '@/lib/agent-tools/client/api'

/** What the BFF said about one folder. */
interface ListingState {
  folder: string
  listing: DirListing | null
  error: string | null
}

/**
 * Hook: the subfolders of a folder, from the BFF. Asks again only when the
 * folder changes or on reload, not for each letter of a name.
 *
 * @param toolId - Current tool
 * @param folder - The folder (a leading ~ is allowed); null asks for nothing
 * @returns The listing or the error of this folder (null while it loads), the last known home folder, and reload
 */
export function useDirListing(toolId: string, folder: string | null) {
  const [state, setState] = useState<ListingState | null>(null)
  const [home, setHome] = useState('')
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (folder === null) return
    let alive = true
    fetch(toolUrl(toolId, '/dirs', { path: folder }), { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({})) as Partial<DirListing> & { error?: string }
        if (!alive) return
        if (res.ok && Array.isArray(data.dirs)) {
          setState({ folder, listing: data as DirListing, error: null })
          setHome(data.home ?? '')
        } else {
          setState({ folder, listing: null, error: data.error ?? 'Cannot list this folder' })
        }
      })
      .catch(() => { if (alive) setState({ folder, listing: null, error: 'The dashboard does not answer' }) })
    return () => { alive = false }
  }, [toolId, folder, asked])
  const current = state && state.folder === folder ? state : null
  return {
    listing: current?.listing ?? null,
    error: current?.error ?? null,
    home,
    reload: () => setAsked((n) => n + 1),
  }
}

/** The last part of a path, as its name; the path itself for ~ and /. */
function folderName(dir: string): string {
  return dir.slice(dir.lastIndexOf('/') + 1) || dir
}

/**
 * The name field of a new folder, at the top of the folder view.
 *
 * WHAT: Enter or Create creates the folder; Escape or Cancel closes the field.
 * A refused name shows ingest's reason, and the field stays open.
 *
 * @param toolId    - Current tool
 * @param folder    - The folder to create it in
 * @param onCreated - Gets the name of the new folder
 * @param onCancel  - Closes the field
 */
function NewFolderField({ toolId, folder, onCreated, onCancel }: {
  toolId: string
  folder: string
  onCreated: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const create = async () => {
    if (creating || !name.trim()) return
    setCreating(true)
    setError(null)
    try {
      const res = await fetch(toolUrl(toolId, '/dirs'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: folder, name }),
      })
      const data = await res.json().catch(() => ({})) as Partial<CreateDirResponse> & { error?: string }
      if (res.ok && data.name) {
        onCreated(data.name)
        return
      }
      setError(data.error ?? 'Could not create the folder')
    } catch {
      setError('The dashboard does not answer')
    }
    setCreating(false)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      // Without this, Enter also starts claude: the field is in the dialog's form.
      event.preventDefault()
      void create()
    } else if (event.key === 'Escape') {
      // Closes the field, not the dialog.
      event.stopPropagation()
      onCancel()
    }
  }

  return (
    <div className="dir-new">
      <Folder className="dir-tile-icon" aria-hidden="true" />
      <input
        className="new-agent-input dir-new-name"
        aria-label="Name of the new folder"
        placeholder="Folder name"
        value={name}
        spellCheck={false}
        autoComplete="off"
        autoFocus
        onChange={(event) => setName(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="button" className="btn" disabled={creating || !name.trim()} onClick={() => void create()}>Create</button>
      <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      {error && <div className="dir-new-error" role="alert">{error}</div>}
    </div>
  )
}

/**
 * The folder browser.
 *
 * @param toolId - Current tool
 * @param state  - What it shows (see lib/terminal/dir-picker.ts)
 * @param recent - Recent session folders, absolute, newest first
 * @param onMove - Gets the change to apply to the state
 */
export function DirPicker({ toolId, state, recent, onMove }: {
  toolId: string
  state: PickerState
  recent: string[]
  onMove: (change: (state: PickerState) => PickerState) => void
}) {
  const gridId = useId()
  const pathRef = useRef<HTMLElement>(null)
  const folder = viewedFolder(state)
  const { listing, error, home, reload } = useDirListing(toolId, folder)
  const prefix = state.typed === null ? '' : splitTyped(state.typed)?.prefix ?? ''
  const names = listing ? matchDirs(listing.dirs, prefix) : []
  const selectedIndex = state.selected === null ? -1 : names.indexOf(state.selected)
  const shownPath = folder === null ? '' : tildePath(folder, home)
  const crumbs = folder !== null && (home || error) ? pathCrumbs(folder, home) : []

  // The selected folder can be out of view, for example the first one or after an arrow key.
  useEffect(() => {
    if (selectedIndex < 0) return
    document.getElementById(`${gridId}-${selectedIndex}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [gridId, selectedIndex])

  // A long path shows its end: the open folder.
  useEffect(() => {
    if (pathRef.current) pathRef.current.scrollLeft = pathRef.current.scrollWidth
  }, [shownPath])

  const open = (dir: string) => onMove((s) => openFolder(s, dir, home))
  const openName = (name: string) => { if (folder !== null) open(joinFolder(folder, name)) }
  const parent = listing?.parent ?? null

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The real number of columns: the grid fits as many as its width takes.
    const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.split(' ').length
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key]
    if (step !== undefined) {
      event.preventDefault()
      onMove((s) => selectFolder(s, stepSelection(names, s.selected, step)))
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && state.selected !== null) {
      event.preventDefault()
      openName(state.selected)
    } else if (event.key === 'Backspace' && parent !== null) {
      event.preventDefault()
      open(parent)
    }
  }

  const onPathKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const typed = state.typed ?? ''
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      // Enter opens the typed folder; it does not start claude.
      event.preventDefault()
      if (folder !== null) open(typed.trim() || '~')
    } else if (event.key === 'Escape') {
      // Closes the field, not the dialog.
      event.stopPropagation()
      onMove((s) => typePath(s, null))
    } else if (event.key === 'Tab' && !event.shiftKey && listing) {
      const completed = completeTyped(typed, listing.dirs)
      if (completed !== null) {
        event.preventDefault()
        onMove((s) => typePath(s, completed))
      }
    }
  }

  let note: string | null = null
  if (error) note = error
  else if (folder === null) note = 'Enter a full path, such as ~/dev/app'
  else if (listing && names.length === 0) note = prefix ? `No folder here fits "${prefix}"` : 'No folders here'
  else if (listing?.truncated) note = `Showing the first ${listing.dirs.length} folders`

  /** One row of the places list. */
  const place = (dir: string, icon: ReactNode, label: string, hint = '') => (
    <button
      key={dir}
      type="button"
      className={cn('dir-place', state.typed === null && shownPath === tildePath(dir, home) && 'is-active')}
      title={tildePath(dir, home)}
      onClick={() => open(dir)}
    >
      {icon}
      <span className="dir-place-name">{label}</span>
      {hint && <span className="dir-place-hint">{hint}</span>}
    </button>
  )

  return (
    <div className="new-agent-field dir-picker">
      <div className="dir-toolbar">
        <button type="button" className="icon-btn" title="Back" aria-label="Back"
          disabled={state.at === 0} onClick={() => onMove((s) => stepTrail(s, -1))}><ArrowLeft /></button>
        <button type="button" className="icon-btn" title="Forward" aria-label="Forward"
          disabled={state.at === state.trail.length - 1} onClick={() => onMove((s) => stepTrail(s, 1))}><ArrowRight /></button>
        <button type="button" className="icon-btn" title="Up" aria-label="Up"
          disabled={parent === null} onClick={() => { if (parent !== null) open(parent) }}><ArrowUp /></button>
        {state.typed !== null ? (
          <input
            className="new-agent-input dir-path"
            aria-label="Path"
            value={state.typed}
            placeholder="~/dev/app"
            spellCheck={false}
            autoComplete="off"
            autoFocus
            onChange={(event) => { const text = event.target.value; onMove((s) => typePath(s, text)) }}
            onKeyDown={onPathKeyDown}
          />
        ) : (
          <div className="dir-path">
            <nav ref={pathRef} className="dir-crumbs" aria-label="Path">
              {crumbs.map((crumb, i) => (
                <span key={crumb.value} className="dir-crumb-part">
                  {i > 0 && <ChevronRight className="dir-crumb-sep" aria-hidden="true" />}
                  <button type="button" className="dir-crumb" onClick={() => open(crumb.value)}>{crumb.label}</button>
                </span>
              ))}
            </nav>
            <button
              type="button"
              className="dir-path-edit"
              title="Type a path"
              aria-label="Type a path"
              onClick={() => onMove((s) => typePath(s, folderValue(shownPath)))}
            >
              <Pencil aria-hidden="true" />
            </button>
          </div>
        )}
        <button type="button" className="btn dir-new-button" disabled={!listing || state.naming}
          onClick={() => onMove((s) => ({ ...s, naming: true }))}>
          <FolderPlus aria-hidden="true" />
          New folder
        </button>
      </div>
      <div className="dir-panes">
        <div className="dir-places" role="group" aria-label="Places">
          {place('~', <House aria-hidden="true" />, 'Home')}
          {place('/', <HardDrive aria-hidden="true" />, 'Root')}
          {recent.length > 0 && <div className="dir-places-title">Recent</div>}
          {recent.map((dir) => place(dir, <History aria-hidden="true" />, folderName(dir),
            folderName(tildePath(dir.slice(0, dir.lastIndexOf('/')) || '/', home))))}
        </div>
        <div className="dir-view">
          {state.naming && folder !== null && (
            <NewFolderField
              key={folder}
              toolId={toolId}
              folder={folder}
              onCancel={() => onMove((s) => ({ ...s, naming: false }))}
              onCreated={(name) => {
                reload()
                // You may have opened another folder while ingest created this one.
                onMove((s) => (viewedFolder(s) === folder ? selectFolder(s, name) : s))
              }}
            />
          )}
          {note && <div className={cn('dir-note', error && 'is-error')}>{note}</div>}
          <div
            className="dir-grid"
            role="listbox"
            aria-label="Folders"
            tabIndex={0}
            aria-activedescendant={selectedIndex >= 0 ? `${gridId}-${selectedIndex}` : undefined}
            onClick={(event) => { if (event.target === event.currentTarget) onMove((s) => selectFolder(s, null)) }}
            onKeyDown={onGridKeyDown}
          >
            {names.map((name, i) => (
              <div
                key={name}
                id={`${gridId}-${i}`}
                role="option"
                aria-selected={i === selectedIndex}
                className={cn('dir-tile', i === selectedIndex && 'is-selected')}
                title={name}
                onClick={() => onMove((s) => selectFolder(s, name))}
                onDoubleClick={() => openName(name)}
              >
                <Folder className="dir-tile-icon" aria-hidden="true" />
                <span className="dir-tile-name">{name}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="dir-chosen" aria-live="polite">
        Start in <span className="dir-chosen-path">{tildePath(chosenDir(state), home)}</span>
      </div>
    </div>
  )
}
