/**
 * Folder browser rules for the New agent dialog.
 *
 * WHAT: the state of the browser (opened folders, selected folder, typed
 * path) and its changes, the folder that Start uses, which folders fit what
 * you typed, what Tab completes, and the clickable parts of the path.
 * WHY as in a file manager: a click selects a folder and a double click opens
 * it, so you can look around with the mouse and Start uses what you selected,
 * else the open folder.
 * WHY a typed path lists too: as in a shell, a path that ends with "/" lists
 * what is in that folder; a path that does not end with "/" lists the folders
 * whose names fit the last part.
 */

/** What the folder browser shows. */
export interface PickerState {
  /** The folders you opened, oldest first, for Back and Forward */
  trail: readonly string[]
  /** The place of the open folder in the trail */
  at: number
  /** The name of the selected folder in the listed one; null when none is */
  selected: string | null
  /** The text of the path bar while you type in it; null while it shows the path parts */
  typed: string | null
  /** True while the name field of a new folder is open */
  naming: boolean
}

/**
 * The first state: the folder of the last session is selected in its parent.
 *
 * WHY its parent: you see its sibling projects at once, and Start still uses
 * the folder itself.
 *
 * @param dir - The newest session folder, absolute; undefined opens home
 */
export function firstState(dir: string | undefined): PickerState {
  const slash = dir ? dir.lastIndexOf('/') : -1
  const name = dir ? dir.slice(slash + 1) : ''
  return {
    trail: [dir && name ? dir.slice(0, slash) || '/' : dir || '~'],
    at: 0,
    selected: name || null,
    typed: null,
    naming: false,
  }
}

/**
 * The folder that the browser lists: the open one, or the folder of the typed path.
 *
 * @param state - The browser state
 * @returns null when the typed text is a name without a folder
 */
export function viewedFolder(state: PickerState): string | null {
  return state.typed === null ? state.trail[state.at] : splitTyped(state.typed)?.folder ?? null
}

/**
 * The folder that Start uses: the selected one, else the typed path, else the open folder.
 *
 * @param state - The browser state
 */
export function chosenDir(state: PickerState): string {
  const folder = viewedFolder(state)
  if (state.selected !== null && folder !== null) return joinFolder(folder, state.selected)
  return state.typed?.trim() ?? state.trail[state.at]
}

/**
 * Open a folder. It goes after the open one in the trail, and the folders
 * that Forward would open are dropped, as in a browser.
 *
 * WHY compare as ~ paths: the same folder comes as "/home/u/dev" from ingest
 * and as "~/dev" from a path part. Opening it again must not add a Back step.
 *
 * @param state  - The browser state
 * @param folder - The folder; a trailing "/" is allowed
 * @param home   - The home folder; '' when not known yet
 */
export function openFolder(state: PickerState, folder: string, home: string): PickerState {
  const next = tildePath(folder.trim().replace(/(?!^)\/+$/, ''), home)
  const closed = { ...state, selected: null, typed: null, naming: false }
  if (next === tildePath(state.trail[state.at], home)) return closed
  const trail = [...state.trail.slice(0, state.at + 1), next]
  return { ...closed, trail, at: trail.length - 1 }
}

/**
 * Back (-1) or Forward (1) in the trail; the same folder at its ends.
 *
 * @param state - The browser state
 * @param by    - The step
 */
export function stepTrail(state: PickerState, by: -1 | 1): PickerState {
  const at = Math.min(Math.max(state.at + by, 0), state.trail.length - 1)
  return { ...state, at, selected: null, typed: null, naming: false }
}

/**
 * Select a folder of the listed one, or none.
 *
 * WHY the typed path stays: the list stays narrowed, so the folder does not
 * move away between the two clicks of a double click.
 *
 * @param state - The browser state
 * @param name  - The folder name; null clears the selection
 */
export function selectFolder(state: PickerState, name: string | null): PickerState {
  return { ...state, selected: name, naming: false }
}

/**
 * Change the text of the path bar.
 *
 * @param state - The browser state
 * @param text  - The text; null closes the field and shows the open folder again
 */
export function typePath(state: PickerState, text: string | null): PickerState {
  return { ...state, typed: text, selected: null, naming: false }
}

/**
 * The name that an arrow key selects.
 *
 * @param names    - The shown folder names, in order
 * @param selected - The selected name; null when none is
 * @param step     - 1 or -1 for a neighbor, a row's length for up and down
 * @returns The first name when none is selected; the same name at an edge
 */
export function stepSelection(names: readonly string[], selected: string | null, step: number): string | null {
  const from = selected === null ? -1 : names.indexOf(selected)
  if (from < 0) return names[0] ?? null
  return names[from + step] ?? names[from]
}

/**
 * The folder to list for a typed path, and the name typed after its last "/".
 *
 * @param typed - The text of the path bar
 * @returns null for a name without a folder (nothing to list)
 */
export function splitTyped(typed: string): { folder: string; prefix: string } | null {
  const value = typed.trim()
  if (value === '' || value === '~') return { folder: '~', prefix: '' }
  const slash = value.lastIndexOf('/')
  if (slash < 0) return null
  return { folder: value.slice(0, slash) || '/', prefix: value.slice(slash + 1) }
}

/**
 * The path of a name inside a folder.
 *
 * @param folder - The folder
 * @param name   - A folder name in it
 */
export function joinFolder(folder: string, name: string): string {
  return `${folder === '/' ? '' : folder}/${name}`
}

/**
 * The typed path that lists what is in a folder: its path with a trailing "/".
 *
 * @param dir - A folder path
 */
export function folderValue(dir: string): string {
  return dir.endsWith('/') ? dir : `${dir}/`
}

/**
 * A path to show, with the home folder as ~.
 *
 * @param dir  - An absolute path
 * @param home - The home folder; '' when not known yet
 */
export function tildePath(dir: string, home: string): string {
  if (!home) return dir
  if (dir === home) return '~'
  return dir.startsWith(`${home}/`) ? `~${dir.slice(home.length)}` : dir
}

/**
 * The folder names that fit a typed name: names that start with it first,
 * then names that hold it. Case does not matter.
 *
 * @param names  - Folder names, in order
 * @param prefix - The typed name; '' fits all
 */
export function matchDirs(names: readonly string[], prefix: string): string[] {
  const typed = prefix.toLowerCase()
  if (!typed) return [...names]
  const starts = names.filter((name) => name.toLowerCase().startsWith(typed))
  const holds = names.filter((name) => !name.toLowerCase().startsWith(typed) && name.toLowerCase().includes(typed))
  return [...starts, ...holds]
}

/**
 * The typed path after Tab: one fitting folder gives its full path and "/";
 * several give the part their names share.
 *
 * @param typed - The text of the path bar
 * @param names - The folder names of the listed folder
 * @returns null when Tab adds nothing, so Tab moves the focus as usual
 */
export function completeTyped(typed: string, names: readonly string[]): string | null {
  const split = splitTyped(typed)
  if (!split) return null
  const typedName = split.prefix.toLowerCase()
  const fits = names.filter((name) => name.toLowerCase().startsWith(typedName))
  if (fits.length === 0) return null
  if (fits.length === 1) return folderValue(joinFolder(split.folder, fits[0]))
  let shared = fits[0]
  for (const name of fits) {
    let i = 0
    while (i < shared.length && i < name.length && shared[i].toLowerCase() === name[i].toLowerCase()) i += 1
    shared = shared.slice(0, i)
  }
  return shared.length > split.prefix.length ? joinFolder(split.folder, shared) : null
}

/**
 * The clickable parts of a folder's path, home as ~. Each value is the path of that folder.
 *
 * @param dir  - The listed folder
 * @param home - The home folder; '' when not known yet
 */
export function pathCrumbs(dir: string, home: string): Array<{ label: string; value: string }> {
  const shown = tildePath(dir, home)
  const crumbs: Array<{ label: string; value: string }> = []
  let value = ''
  if (shown.startsWith('~')) {
    crumbs.push({ label: '~', value: '~' })
    value = '~'
  } else {
    crumbs.push({ label: '/', value: '/' })
  }
  for (const part of shown.split('/').slice(1).filter(Boolean)) {
    value = `${value}/${part}`
    crumbs.push({ label: part, value })
  }
  return crumbs
}
