'use client'

/**
 * Folder browser of the New agent dialog: the directory box, the parts of
 * its path, and a list of recent folders and the folders in the box's folder.
 *
 * WHAT: type a path, click a folder to go into it, click a path part to go
 * up, or use the keys: Up and Down select a row, Enter goes into it, Tab
 * completes the name. The box always holds the path that Start uses.
 * WHY ingest lists the folders: a browser never gives a page the full path
 * of a folder you pick (see ingest/terminal/dirs.ts).
 */

import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { Folder, History } from 'lucide-react'
import {
  completeTyped,
  folderValue,
  joinFolder,
  matchDirs,
  pathCrumbs,
  splitTyped,
  tildePath,
} from '@/lib/terminal/dir-picker'
import { cn } from '@/lib/utils'
import type { DirListing } from '@/types/terminal'
import { toolUrl } from '@/lib/agent-tools/client/api'

/** What the BFF said about one folder. */
interface ListingState {
  folder: string
  listing: DirListing | null
  error: string | null
}

/**
 * Hook: the subfolders of a folder, from the BFF. Asks again only when the
 * folder changes, not for each letter of a name.
 *
 * @param toolId - Current tool
 * @param folder - The folder as the box writes it (a leading ~ is allowed); null asks for nothing
 * @returns The listing or the error of this folder (null while it loads), and the last known home folder
 */
export function useDirListing(toolId: string, folder: string | null) {
  const [state, setState] = useState<ListingState | null>(null)
  const [home, setHome] = useState('')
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
  }, [toolId, folder])
  const current = state && state.folder === folder ? state : null
  return { listing: current?.listing ?? null, error: current?.error ?? null, home }
}

/** One row of the list: a recent folder or a folder in the listed one. */
interface Row {
  kind: 'recent' | 'folder'
  label: string
  /** The box value when you pick the row */
  value: string
}

/**
 * The folder browser.
 *
 * @param toolId   - Current tool
 * @param value    - The box value
 * @param typed    - False while the box holds the first suggestion; the recent folders show only then, or when the box is empty
 * @param recent   - Recent session folders, absolute, newest first
 * @param onChange - Gets the new box value
 */
export function DirPicker({
  toolId,
  value,
  typed,
  recent,
  onChange,
}: {
  toolId: string
  value: string
  typed: boolean
  recent: string[]
  onChange: (value: string) => void
}) {
  const inputId = useId()
  const listId = useId()
  const split = splitTyped(value)
  const { listing, error, home } = useDirListing(toolId, split?.folder ?? null)
  const [active, setActive] = useState(-1)

  // WHY only before you type: recent folders share their start, so while you
  // type a path most of them still fit and push the folders down.
  const recentRows: Row[] = (typed && value.trim() ? [] : recent)
    .map((dir) => ({ kind: 'recent', label: tildePath(dir, home), value: folderValue(dir) }))
  const folderRows: Row[] = listing && split
    ? matchDirs(listing.dirs, split.prefix).map((name) => ({
      kind: 'folder',
      label: name,
      value: folderValue(joinFolder(split.folder, name)),
    }))
    : []
  const rows = [...recentRows, ...folderRows]
  const selected = active < rows.length ? active : -1
  const crumbs = listing ? pathCrumbs(listing.dir, listing.home) : []
  const here = crumbs.length > 0 ? crumbs[crumbs.length - 1].label : ''

  useEffect(() => {
    if (selected < 0) return
    document.getElementById(`${listId}-${selected}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [listId, selected])

  const pick = (next: string) => {
    setActive(-1)
    onChange(next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive(Math.min(selected + 1, rows.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive(Math.max(selected - 1, -1))
    } else if (event.key === 'Enter' && selected >= 0) {
      // Enter on a row goes into it; Enter without a row starts claude.
      event.preventDefault()
      pick(rows[selected].value)
    } else if (event.key === 'Tab' && !event.shiftKey && listing) {
      const completed = completeTyped(value, listing.dirs)
      if (completed !== null) {
        event.preventDefault()
        pick(completed)
      }
    }
  }

  /** The rows of one group, with their index in the whole list. */
  const renderRows = (group: Row[], offset: number) => group.map((row, i) => {
    const index = offset + i
    const Icon = row.kind === 'recent' ? History : Folder
    return (
      <div
        key={`${row.kind}:${row.value}`}
        id={`${listId}-${index}`}
        role="option"
        aria-selected={index === selected}
        className={cn('dir-picker-row', index === selected && 'is-active')}
        // Keeps the focus in the box, so the keys keep working after a click.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => pick(row.value)}
      >
        <Icon className="dir-picker-icon" aria-hidden="true" />
        <span className="dir-picker-name">{row.label}</span>
      </div>
    )
  })

  let note: string | null = null
  if (error) note = error
  else if (!split) note = 'Enter a full path, such as ~/dev/app'
  else if (listing && folderRows.length === 0) {
    note = split.prefix ? `No folder here fits "${split.prefix}"` : 'No folders here'
  } else if (listing?.truncated) note = `Showing the first ${listing.dirs.length} folders`

  return (
    <div className="new-agent-field dir-picker">
      <label className="new-agent-label" htmlFor={inputId}>Directory</label>
      <input
        id={inputId}
        className="new-agent-input"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={selected >= 0 ? `${listId}-${selected}` : undefined}
        value={value}
        placeholder="~/dev/app"
        spellCheck={false}
        autoComplete="off"
        autoFocus
        onChange={(event) => pick(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <nav className="dir-picker-crumbs" aria-label="Path">
        {crumbs.map((crumb, i) => (
          <span key={crumb.value} className="dir-picker-crumb-part">
            {i > 0 && crumbs[i - 1].label !== '/' && <span className="dir-picker-sep" aria-hidden="true">/</span>}
            <button type="button" className="dir-picker-crumb" onClick={() => pick(crumb.value)}>
              {crumb.label}
            </button>
          </span>
        ))}
      </nav>
      <div className="dir-picker-list" id={listId} role="listbox" aria-label="Folders">
        {recentRows.length > 0 && (
          <div role="group" aria-label="Recent">
            <div className="dir-picker-group" aria-hidden="true">Recent</div>
            {renderRows(recentRows, 0)}
          </div>
        )}
        {folderRows.length > 0 && (
          <div role="group" aria-label={`Folders in ${here}`}>
            <div className="dir-picker-group" aria-hidden="true">Folders in {here}</div>
            {renderRows(folderRows, recentRows.length)}
          </div>
        )}
        {note && <div className={cn('dir-picker-note', error && 'is-error')}>{note}</div>}
      </div>
    </div>
  )
}
