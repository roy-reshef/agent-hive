'use client'

/**
 * Shell toggle for the session page.
 *
 * WHAT: a header button that opens and closes the session's shell panel: a
 * plain shell in the session's directory (see SessionTerminal kind "shell").
 * WHY it needs no claude pane: the shell runs in the session's directory
 * from the DB, so it works for ended sessions and for sessions not started
 * with `agenthive claude` too. It needs terminal control and a directory.
 */

import { Terminal } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TerminalAvailability } from '@/types/terminal'

/**
 * Why the shell cannot open, or null when it can.
 *
 * @param availability - Terminal availability of the session (its `disabled` reason applies to the shell)
 * @param cwd          - The session's directory, if known
 */
export function shellUnavailableHint(availability: TerminalAvailability, cwd: string | undefined): string | null {
  if (!availability.available && availability.reason === 'disabled') {
    return 'Terminal control is off. Start the dashboard with: agenthive serve <claude-dir>'
  }
  return cwd ? null : 'This session has no directory to open a shell in.'
}

export function ShellToggle({
  availability,
  cwd,
  open,
  onToggle,
}: {
  availability: TerminalAvailability | null
  cwd: string | undefined
  open: boolean
  onToggle: () => void
}) {
  if (!availability) return null
  const hint = shellUnavailableHint(availability, cwd)
  // An open shell can always close.
  const title = open ? 'Close the shell' : hint ?? `Open a shell in ${cwd}`
  return (
    <button
      type="button"
      className={cn('btn', 'shell-toggle', open && 'is-active')}
      onClick={onToggle}
      disabled={!open && hint !== null}
      aria-pressed={open}
      title={title}
    >
      <Terminal className="shell-toggle-icon" />
      Shell
    </button>
  )
}
