/**
 * Agent attention: what each live agent needs from you.
 *
 * WHAT: the rules behind the sidebar agent icons and the Hive nav dot.
 * WHY "seen": every agent that finished its turn waits for you. With many
 * agents most of them wait most of the time, so "waiting" alone tells you
 * nothing. A finished turn needs you only until you open its session page.
 * WHY "muted": you can turn off the notifications of one session (see
 * lib/hive/muted-sessions.ts). Then it never needs you, so every signal that
 * reads these rules goes quiet at once.
 */

import type { LiveAgent, LivePane } from '@/types/hive'

/**
 * - question: it asked you a question, or waits for your approval of a tool;
 *   it is blocked until you answer (red)
 * - unseen: it finished its turn after you last looked at it (red)
 * - working: thinking or using a tool (yellow)
 * - background: its turn is done, but work goes on without you: a background
 *   job, a subagent, or a /loop wake-up (orange)
 * - idle: a finished turn you saw, a stop you made yourself, or a new session
 *   with no prompt yet (green)
 * A muted agent is never question or unseen: it shows as background or idle.
 */
export type Attention = 'question' | 'unseen' | 'working' | 'background' | 'idle'

/** Session id -> when its session page was last open and visible (epoch ms). */
export type SeenSessions = Readonly<Record<string, number>>

/** The live agent fields agentAttention reads; the work fields are optional. */
export type AttentionInput = Pick<LiveAgent, 'state' | 'waitingReason' | 'stateSince'> &
  Partial<Pick<LiveAgent, 'workers' | 'backgroundJobs' | 'wakeAt'>>

/**
 * True when a finished turn was not seen yet.
 *
 * @param agent    - The live agent
 * @param seenAtMs - When you last looked at its session page; undefined when never
 */
function turnUnseen(agent: AttentionInput, seenAtMs: number | undefined): boolean {
  if (agent.waitingReason === 'interrupted' || agent.waitingReason === 'new_session') return false
  if (seenAtMs === undefined) return true
  const since = agent.stateSince ? Date.parse(agent.stateSince) : NaN
  // No turn end time: any look counts.
  return !Number.isNaN(since) && seenAtMs < since
}

/**
 * What one live agent needs from you.
 *
 * Order, as the ring colors: red (a question, a turn not seen), yellow
 * (working), orange (work goes on without you), green (idle).
 * WHY muted skips red only: you turned its signals off, but the work it does
 * still shows, so you know it runs.
 *
 * @param agent    - The live agent
 * @param seenAtMs - When you last looked at its session page; undefined when never
 * @param muted    - Its notifications are off
 */
export function agentAttention(agent: AttentionInput, seenAtMs: number | undefined, muted = false): Attention {
  if (agent.state !== 'waiting') return 'working'
  if (!muted && (agent.waitingReason === 'question' || agent.waitingReason === 'permission')) return 'question'
  if (!muted && turnUnseen(agent, seenAtMs)) return 'unseen'
  if ((agent.backgroundJobs ?? 0) > 0 || (agent.workers ?? 0) > 0 || agent.wakeAt) return 'background'
  return 'idle'
}

/** Why an agent needs you: a question, a permission prompt, or a finished turn you did not see. */
export type NeedsYouReason = 'question' | 'permission' | 'turn_done'

/**
 * Why an agent needs you now, or null when it does not.
 *
 * WHAT: the rule of the red ring (agentAttention), with the kind of wait.
 * The Missions page and the notifications both use it, so they always agree.
 *
 * @param agent    - The live agent
 * @param seenAtMs - When you last looked at its session page; undefined when never
 * @param muted    - Its notifications are off: then null
 */
export function needsYouReason(agent: AttentionInput, seenAtMs: number | undefined, muted = false): NeedsYouReason | null {
  const attention = agentAttention(agent, seenAtMs, muted)
  if (attention === 'question') return agent.waitingReason === 'permission' ? 'permission' : 'question'
  return attention === 'unseen' ? 'turn_done' : null
}

/** True when the attention asks you to act. */
export function needsYou(attention: Attention): boolean {
  return attention === 'question' || attention === 'unseen'
}

/**
 * The agents that run in an agenthive tmux pane, oldest tmux session first.
 *
 * WHY a fixed order: icons that move when a state changes make you click the
 * wrong agent. A pane with no start time goes last; the pane id breaks ties.
 *
 * @param agents - The live agents
 */
export function paneAgents(agents: readonly LiveAgent[]): Array<LiveAgent & { pane: LivePane }> {
  const withPane = agents.filter((agent): agent is LiveAgent & { pane: LivePane } => agent.pane !== undefined)
  const startMs = (pane: LivePane) => (pane.createdAt ? Date.parse(pane.createdAt) : Infinity)
  const paneNumber = (pane: LivePane) => Number(pane.id.replace(/^%/, '')) || 0
  return [...withPane].sort((a, b) =>
    startMs(a.pane) - startMs(b.pane) || paneNumber(a.pane) - paneNumber(b.pane))
}

/**
 * Two letters for an agent icon.
 *
 * WHY: the sidebar is 42 px wide, so a name does not fit. Two words give
 * their first letters ("pest control" -> "PC"); one word gives its first two
 * ("ongoing" -> "ON").
 *
 * @param label - The agent's name, or its project folder
 */
export function agentInitials(label: string): string {
  const words = label.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length === 0) return '?'
  const letters = words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)
  return letters.toUpperCase()
}

/**
 * The session id of a session page path, or null for other pages.
 *
 * @param pathname     - The page path, such as /claude-code/sessions/abc
 * @param sessionsBase - The sessions list path, such as /claude-code/sessions
 */
export function sessionIdOfPath(pathname: string, sessionsBase: string): string | null {
  if (!pathname.startsWith(sessionsBase + '/')) return null
  const segment = pathname.slice(sessionsBase.length + 1).split('/')[0]
  return segment ? decodeURIComponent(segment) : null
}
