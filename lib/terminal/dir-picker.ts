/**
 * Folder browser rules for the New agent dialog.
 *
 * WHAT: how the directory box maps to the folder the browser lists, which
 * folders fit what you typed, what Tab completes, and the clickable parts of
 * the path.
 * WHY the box drives the list: you can type, click or use the keys, and the
 * box always holds the path that Start uses. As in a shell, a path that ends
 * with "/" lists what is in that folder; a path that does not end with "/"
 * lists the folders whose names fit the last part.
 */

/**
 * The folder to list for the box, and the name typed after its last "/".
 *
 * @param typed - The box value
 * @returns null when the box holds a name without a folder (nothing to list)
 */
export function splitTyped(typed: string): { folder: string; prefix: string } | null {
  const value = typed.trim()
  if (value === '' || value === '~') return { folder: '~', prefix: '' }
  const slash = value.lastIndexOf('/')
  if (slash < 0) return null
  return { folder: value.slice(0, slash) || '/', prefix: value.slice(slash + 1) }
}

/**
 * A name inside a folder, as the box writes it.
 *
 * @param folder - A folder from splitTyped
 * @param name   - A folder name in it
 */
export function joinFolder(folder: string, name: string): string {
  return `${folder === '/' ? '' : folder}/${name}`
}

/**
 * The box value that lists what is in a folder: its path with a trailing "/".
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
 * The box value after Tab: one fitting folder gives its full path and "/";
 * several give the part their names share.
 *
 * @param typed - The box value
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
 * The clickable parts of a folder's path, home as ~. Each value lists that folder.
 *
 * @param dir  - The listed folder, absolute
 * @param home - The home folder
 */
export function pathCrumbs(dir: string, home: string): Array<{ label: string; value: string }> {
  const shown = tildePath(dir, home)
  const crumbs: Array<{ label: string; value: string }> = []
  let value = ''
  if (shown.startsWith('~')) {
    crumbs.push({ label: '~', value: '~/' })
    value = '~'
  } else {
    crumbs.push({ label: '/', value: '/' })
  }
  for (const part of shown.split('/').slice(1).filter(Boolean)) {
    value = `${value}/${part}`
    crumbs.push({ label: part, value: `${value}/` })
  }
  return crumbs
}
