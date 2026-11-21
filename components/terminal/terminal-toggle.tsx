'use client'

/**
 * Replay | Terminal switch for the session page, and the availability hook behind it.
 *
 * WHAT: a segmented control in the page header. "Replay" shows the turns,
 * "Terminal" the live terminal, and the current view is highlighted. When the
 * session has no terminal, a short reason shows next to the switch. With
 * onContinue, "Terminal" on a session that is not in agenthive tmux calls it
 * (the page then resumes the session or starts a new claude in its folder);
 * otherwise "Terminal" is disabled, and the tooltip says how to get one. With
 * onOpenMoved, "Terminal" on a session whose claude runs another session now
 * (after /clear or /resume) opens that session instead.
 * WHY two named options, not one button: a single button that names the
 * other view ("Replay" while the terminal shows) reads as the current view,
 * and a reason only in a tooltip leaves a grayed-out button unexplained.
 */

import { SquareTerminal } from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePolledToolApi, type PollOptions } from '@/lib/agent-tools/client/polling'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import type { AgentToolUIProfile } from '@/lib/agent-tools/types'
import type { TerminalAvailability, TerminalUnavailableReason } from '@/types/terminal'

/** How often the page asks again, so the button follows a session that moves into tmux or ends. */
const AVAILABILITY_POLL_MS = 15_000

/** A failed read keeps the last answer; the next poll tries again. */
const AVAILABILITY_POLL: PollOptions<TerminalAvailability> = {
  intervalMs: AVAILABILITY_POLL_MS,
  fallbackError: 'Failed to load terminal availability',
}

/**
 * Whether the dashboard can attach a terminal to a session; null until known.
 *
 * @param toolId    - Provider id from the URL
 * @param sessionId - Session id
 */
export function useTerminalAvailability(toolId: string, sessionId: string): TerminalAvailability | null {
  return usePolledToolApi<TerminalAvailability>(
    toolId,
    `/sessions/${encodeURIComponent(sessionId)}/terminal`,
    undefined,
    AVAILABILITY_POLL,
  ).data
}

/**
 * Tooltip for a session without a terminal.
 *
 * @param reason    - Why the session has no terminal
 * @param sessionId - The session, for the resume command
 * @param ui        - The provider's CLI name and resume command
 */
export function unavailableHint(
  reason: TerminalUnavailableReason,
  sessionId: string,
  ui: Pick<AgentToolUIProfile, 'cliName' | 'resumeCommand'>,
): string {
  if (reason === 'disabled') return `Terminal control is off. Start the dashboard with: agenthive serve <${ui.cliName}-dir>`
  if (reason === 'moved') return `This ${ui.cliName} runs another session now (after /clear or /resume). Terminal opens that session.`
  return `This ${ui.cliName} does not run in agenthive tmux, or it ended. To continue it here, exit it and run: ${ui.resumeCommand(sessionId)}`
}

/**
 * Short reason for a session without a terminal, shown next to the disabled control.
 * WHY short: it sits in a header row and on the Hive card; the tooltip
 * (unavailableHint) keeps the full text with the command that fixes it.
 *
 * @param reason - Why the session has no terminal
 */
export function unavailableLabel(reason: TerminalUnavailableReason): string {
  if (reason === 'disabled') return 'Terminal control is off'
  if (reason === 'moved') return 'Runs as a new session'
  return 'Not in agenthive tmux'
}

export function TerminalToggle({
  availability,
  open,
  onToggle,
  onContinue,
  onOpenMoved,
  sessionId,
}: {
  availability: TerminalAvailability | null
  open: boolean
  onToggle: () => void
  /** Called by "Terminal" when the session is not in agenthive tmux; absent: "Terminal" is disabled then */
  onContinue?: () => void
  /**
   * Called by "Terminal" with the session id that the claude runs now, when the
   * session's claude moved to it (/clear, /resume). WHY not onContinue: that
   * claude still runs, so a resume would start a second one.
   */
  onOpenMoved?: (sessionId: string) => void
  sessionId: string
}) {
  const { definition } = useAgentTool()
  if (!availability) return null
  const canContinue = !open && !availability.available && availability.reason === 'not_in_tmux' && onContinue !== undefined
  const movedTo = !open && !availability.available && availability.reason === 'moved' && onOpenMoved !== undefined
    ? availability.movedTo
    : null
  // An open terminal can always go back to the replay, also after /clear moved
  // the claude to a new session id. A click on the current view does nothing.
  const terminalTitle = open
    ? 'The live terminal of this session'
    : availability.available
      ? 'Open the live terminal of this session'
      : canContinue
        ? `This ${definition.ui.cliName} does not run in agenthive tmux. Click to resume it or to start a new ${definition.ui.cliName} in its folder.`
        : unavailableHint(availability.reason, sessionId, definition.ui)
  const openTerminal = movedTo !== null ? () => onOpenMoved?.(movedTo) : canContinue ? onContinue : onToggle
  return (
    <div className="terminal-switch">
      <div role="group" aria-label="Session view" className="seg">
        <button
          type="button"
          className={cn('seg-option', !open && 'is-active')}
          aria-pressed={!open}
          onClick={open ? onToggle : undefined}
          title={open ? 'Back to the replay' : 'The replay of this session'}
        >
          Replay
        </button>
        <button
          type="button"
          className={cn('seg-option', open && 'is-active')}
          aria-pressed={open}
          onClick={open ? undefined : openTerminal}
          disabled={!open && !availability.available && !canContinue && movedTo === null}
          title={terminalTitle}
        >
          <SquareTerminal className="terminal-toggle-icon" />
          Terminal
        </button>
      </div>
      {!open && !availability.available && (
        <span className="terminal-switch-reason">{unavailableLabel(availability.reason)}</span>
      )}
    </div>
  )
}
