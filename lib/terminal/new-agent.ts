/**
 * New agent dialog rules: which profile and directory it offers first.
 *
 * WHAT: the profile of the header filter when it is set, else the first
 * served one; and the recent session directories of that profile.
 * WHY: most new claudes start where the last ones ran, in the profile you
 * look at.
 */

/** How many directories the dialog suggests. */
export const RECENT_DIRS_LIMIT = 12

/**
 * The profile the dialog selects first.
 *
 * @param names    - The served profile names
 * @param selected - The header's profile filter; null for "All"
 * @returns A profile name; '' when no profile is known yet
 */
export function defaultProfile(names: readonly string[], selected: string | null): string {
  return selected && names.includes(selected) ? selected : names[0] ?? ''
}

/**
 * The directories of recent sessions, newest first, each once.
 *
 * @param sessions - Sessions, newest first
 * @param limit    - Most directories
 */
export function recentDirs(sessions: ReadonlyArray<{ cwd?: string | null }>, limit = RECENT_DIRS_LIMIT): string[] {
  const dirs: string[] = []
  for (const { cwd } of sessions) {
    if (cwd && !dirs.includes(cwd)) dirs.push(cwd)
    if (dirs.length >= limit) break
  }
  return dirs
}
