/**
 * Agent alerts: which waits of the live agents get a desktop notification.
 *
 * WHAT: pure rules. agentWaits turns the live agents into waits (a question,
 * a permission prompt, an unseen finished turn); planAlerts decides, at one
 * moment, which waits to send now, which to drop for good, and when to look
 * again; alertContent writes the text.
 * WHY pure: the notifier hook (components/shell/agent-notifier.tsx) only
 * calls these and the browser API, so the rules are tested without a browser.
 * WHY few alerts: a notification for every event is noise, and users who get
 * noise turn notifications off and then miss the important ones.
 */

import { agentLabel, projectLabel } from '@/components/hive/hive-model'
import { needsYouReason, type NeedsYouReason, type SeenSessions } from '@/lib/hive/attention'
import { isMuted, type MutedSessions } from '@/lib/hive/muted-sessions'
import type { LiveAgent } from '@/types/hive'

/** Why an agent needs you: the same reasons as the sidebar icons and the Missions page. */
export type AlertReason = NeedsYouReason

/** The notification settings that the rules read (see lib/notifications/settings.ts). */
export interface AlertSettings {
  /** The main switch; false also when the browser does not allow notifications */
  on: boolean
  question: boolean
  permission: boolean
  turnDone: boolean
  /** How long a wait must last before it is sent */
  waitMs: number
  /** Show the tool input, the project and the profile */
  details: boolean
}

/** One wait of one agent: the unit that gets at most one notification. */
export interface AgentWait {
  /** sessionId|reason|stateSince: a new wait (a new tool call, a new turn) gets a new key */
  key: string
  reason: AlertReason
  agent: LiveAgent
  /** When the wait began (epoch ms); NaN when the transcript has no time */
  sinceMs: number
}

/**
 * The waits of the live agents that need you. A muted session has none.
 *
 * @param agents - The live agents
 * @param seen   - When you last looked at each session page
 * @param muted  - The sessions whose notifications are off
 */
export function agentWaits(agents: readonly LiveAgent[], seen: SeenSessions, muted: MutedSessions = {}): AgentWait[] {
  return agents.flatMap((agent) => {
    const reason = needsYouReason(agent, seen[agent.sessionId], isMuted(muted, agent.sessionId))
    if (!reason) return []
    const since = agent.stateSince ?? ''
    return [{ key: `${agent.sessionId}|${reason}|${since}`, reason, agent, sinceMs: since ? Date.parse(since) : NaN }]
  })
}

/** True when the settings turn on notifications for this reason. */
function reasonOn(settings: AlertSettings, reason: AlertReason): boolean {
  if (reason === 'question') return settings.question
  if (reason === 'permission') return settings.permission
  return settings.turnDone
}

export interface AlertPlanInput {
  waits: readonly AgentWait[]
  /** Keys already sent or dropped: they never send again */
  handled: ReadonlySet<string>
  settings: AlertSettings
  /** The session whose page is open and in focus, or null */
  attendedSessionId: string | null
  /** When this page opened (epoch ms) */
  openedAtMs: number
  nowMs: number
}

export interface AlertPlan {
  /** Send these now */
  send: AgentWait[]
  /** Drop these keys for good */
  drop: string[]
  /** When the next wait becomes due (epoch ms), or null when none waits */
  nextAtMs: number | null
}

/**
 * Which waits to send now, which to drop, and when to look again.
 *
 * WHAT, for each wait not handled yet:
 * - drop when notifications or its reason are off, when its page is open and
 *   in focus (you see it), or when it began before this page opened (the
 *   sidebar already shows it; a reload must not repeat old alerts);
 * - send when it has lasted settings.waitMs;
 * - else look again when it is due. A wait that ends before then (you
 *   answered in your own terminal) is no longer in the list, so it never sends.
 * A wait with no start time counts from when the page opened.
 *
 * @param input - The waits, the handled keys, the settings and the time
 */
export function planAlerts(input: AlertPlanInput): AlertPlan {
  const { waits, handled, settings, attendedSessionId, openedAtMs, nowMs } = input
  const plan: AlertPlan = { send: [], drop: [], nextAtMs: null }
  for (const wait of waits) {
    if (handled.has(wait.key)) continue
    const sinceMs = Number.isNaN(wait.sinceMs) ? openedAtMs : wait.sinceMs
    if (!settings.on || !reasonOn(settings, wait.reason) || wait.agent.sessionId === attendedSessionId || sinceMs < openedAtMs) {
      plan.drop.push(wait.key)
      continue
    }
    const dueMs = sinceMs + settings.waitMs
    if (nowMs >= dueMs) plan.send.push(wait)
    else plan.nextAtMs = Math.min(plan.nextAtMs ?? Infinity, dueMs)
  }
  return plan
}

/**
 * The keys of open notifications whose wait is over.
 *
 * WHY close them: a notification that stays after you answered teaches you
 * to ignore notifications.
 *
 * @param openKeys - Keys of the notifications this page shows
 * @param waits    - The current waits
 */
export function endedKeys(openKeys: Iterable<string>, waits: readonly AgentWait[]): string[] {
  const current = new Set(waits.map((wait) => wait.key))
  return [...openKeys].filter((key) => !current.has(key))
}

/**
 * The title and body of a notification.
 *
 * WHAT: with details, the title names the agent and the reason, and the body
 * gives the tool input (for a permission), the project and the profile.
 * Without details, only the agent name, so no command shows while you share
 * your screen.
 *
 * @param wait    - The wait
 * @param details - Show the tool input, the project and the profile
 */
export function alertContent(wait: AgentWait, details: boolean): { title: string; body: string } {
  const { agent, reason } = wait
  const label = agentLabel(agent)
  if (!details) return { title: `${label} needs you`, body: '' }
  const tool = agent.currentTool
  const title = reason === 'question'
    ? `${label} asks you a question`
    : reason === 'permission'
      ? `${label}: approve ${tool?.name ?? 'a tool'}`
      : `${label} finished its turn`
  const where = [projectLabel(agent.project), agent.profile].filter(Boolean).join(' · ')
  const body = [reason === 'permission' ? tool?.input : '', where].filter(Boolean).join('\n')
  return { title, body }
}
