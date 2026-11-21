/**
 * Attention inbox: the agents that need you, oldest wait first.
 *
 * WHAT: inboxRows keeps the live agents that need you (needsYouReason: a
 * question, a permission prompt, a finished turn you did not see), with how
 * long each one waits, and sorts them by that wait, longest first.
 * WHY only these and not every waiting agent: with many agents most of them
 * wait most of the time (a turn you saw, a stop you made, a new session).
 * A list of all of them hides the one that is blocked on you.
 * WHY oldest first: an agent makes no progress while it waits, so the
 * longest wait costs the most.
 */

import type { LiveAgent } from '@/types/hive'
import { needsYouReason, type NeedsYouReason, type SeenSessions } from './attention'

/** A wait at least this long shows as late. */
export const INBOX_LATE_MS = 5 * 60_000

export interface InboxRow {
  agent: LiveAgent
  reason: NeedsYouReason
  /** How long it waits, in ms; null when its start time is unknown */
  waitMs: number | null
}

/**
 * The inbox rows, longest wait first. A wait with no start time goes last;
 * equal waits keep the order of the agents.
 *
 * @param agents - The live agents
 * @param seen   - When you last looked at each session page
 * @param nowMs  - The time now
 */
export function inboxRows(agents: readonly LiveAgent[], seen: SeenSessions, nowMs: number): InboxRow[] {
  const rows = agents.flatMap((agent): InboxRow[] => {
    const reason = needsYouReason(agent, seen[agent.sessionId])
    if (!reason) return []
    const since = agent.stateSince ? Date.parse(agent.stateSince) : NaN
    return [{ agent, reason, waitMs: Number.isNaN(since) ? null : Math.max(0, nowMs - since) }]
  })
  return rows.sort((a, b) => (b.waitMs ?? -1) - (a.waitMs ?? -1))
}

/** True when the wait is long enough to show as late. */
export function isLate(row: InboxRow): boolean {
  return row.waitMs !== null && row.waitMs >= INBOX_LATE_MS
}

/**
 * What the agent needs from you, in words.
 *
 * @param row - The inbox row
 */
export function reasonText(row: InboxRow): string {
  if (row.reason === 'question') return 'asks you a question'
  if (row.reason === 'permission') return `approve ${row.agent.currentTool?.name ?? 'a tool'}`
  return 'turn done, not seen'
}
