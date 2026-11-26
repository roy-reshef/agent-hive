/**
 * New agent rules: which profile and directory the dialog offers first, and
 * the session that the New agent page shows in its top bar.
 *
 * WHAT: the profile of the header filter when it is set, else the first
 * served one; and the recent session directories of that profile.
 * WHY: most new claudes start where the last ones ran, in the profile you
 * look at.
 */

import { projectLabel } from '@/components/hive/hive-model'
import type { NewAgentStatus } from '@/types/terminal'
import type { TraceSession, TraceSource } from '@/types/trace'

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

/** The title of a new claude before its hook tagged the pane: its folder is not known yet. */
export const NEW_AGENT_TITLE = 'New agent'

/**
 * The session of a claude that has no transcript yet, for the top bar of the
 * New agent page.
 *
 * WHAT: the folder of its pane as its name (NEW_AGENT_TITLE until the hook
 * tagged the pane), the session id from the hook (else the tmux session
 * name), status idle, no turns and no tokens.
 * WHY: the top bar is the one of the session page, so a claude looks like any
 * other session before its first prompt. A name you did not give is the
 * folder, as on the left bar and on Missions.
 *
 * @param name   - The tmux session name of the claude
 * @param status - Its last NewAgentStatus; null before the first answer
 * @param source - The provider
 */
export function newAgentSession(name: string, status: NewAgentStatus | null, source: TraceSource): TraceSession {
  const cwd = status?.cwd ?? ''
  return {
    id: status?.sessionId ?? name,
    source,
    project: cwd,
    ...(cwd && { cwd }),
    name: cwd ? projectLabel(cwd) : NEW_AGENT_TITLE,
    startedAt: null,
    endedAt: null,
    status: 'idle',
    metrics: { messageCount: 0, userMessageCount: 0, hasToolCalls: false, parserMalformedLines: 0, isTruncated: false },
    turns: [],
  }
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
