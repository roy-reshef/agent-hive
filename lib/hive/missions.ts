/**
 * Missions page rules: the state of each mission, the order of the cards,
 * and what changed since you last looked.
 *
 * WHAT: missionRows joins each mission (types/missions) with the live agent
 * of its newest session. The cards that need you come first, longest wait
 * first; the others keep the API order, newest activity first.
 * WHY "since you last looked": you open this page to catch up. A count of
 * your prompts and the files changed after your last look at the session
 * page tells you where to look, without a model.
 * WHY the same rule as the sidebar (needsYouReason): the page and the red
 * icons must agree on who needs you. A muted session never needs you here.
 * WHY an unnamed session only while it needs you: the page must not miss an
 * agent that waits for you, but the cards are for the work you named. A
 * pinned one stays: you chose to keep it.
 * WHY a press resumes a pinned mission that does not run: you pinned it to
 * come back to it, so one click starts its claude again (resumesOnPress).
 */

import { projectLabel } from '@/components/hive/hive-model'
import type { LiveAgent } from '@/types/hive'
import type { Mission } from '@/types/missions'
import { needsYouReason, type NeedsYouReason, type SeenSessions } from './attention'
import { isMuted, type MutedSessions } from './muted-sessions'

/** A wait for you at least this long shows as late. */
export const MISSION_LATE_MS = 5 * 60_000

/**
 * What a mission does now:
 * - a NeedsYouReason: it waits for you (a question, a permission prompt, a turn you did not see)
 * - working: thinking or using a tool
 * - idle: its turn is done and you saw it
 * - ended: its session does not run
 */
export type MissionState = NeedsYouReason | 'working' | 'idle' | 'ended'

export interface MissionRow {
  mission: Mission
  /** The live agent of its newest session; null when it does not run */
  agent: LiveAgent | null
  state: MissionState
  /** How long it waits for you, in ms; null when it does not, or the start time is unknown */
  waitMs: number | null
  /** Your prompts and the files changed after your last look; all of them when you never looked */
  news: { prompts: number; files: number; seenAtMs: number | null }
  /** Your prompts after claude's recap; null when there is no recap */
  promptsAfterRecap: number | null
  /** Its notifications are off: it never waits for you here */
  muted: boolean
}

/**
 * How many times are after a time.
 *
 * @param times   - ISO times
 * @param afterMs - The time; null counts all
 */
function countAfter(times: readonly string[], afterMs: number | null): number {
  return afterMs === null ? times.length : times.filter((at) => Date.parse(at) > afterMs).length
}

/**
 * The state of a mission from the live agent of its newest session.
 *
 * @param agent    - The live agent, or null
 * @param seenAtMs - When you last looked at its session page
 * @param muted    - Its notifications are off
 */
export function missionState(agent: LiveAgent | null, seenAtMs: number | undefined, muted = false): MissionState {
  if (!agent) return 'ended'
  const reason = needsYouReason(agent, seenAtMs, muted)
  if (reason) return reason
  return agent.state === 'waiting' ? 'idle' : 'working'
}

/** True for the states that wait for you. */
export function needsYouState(state: MissionState): state is NeedsYouReason {
  return state === 'question' || state === 'permission' || state === 'turn_done'
}

/**
 * The cards, in page order.
 *
 * @param missions - The missions, newest activity first (the API order)
 * @param agents   - The live agents of every profile
 * @param seen     - When you last looked at each session page
 * @param nowMs    - The time now
 * @param muted    - The sessions whose notifications are off
 */
export function missionRows(
  missions: readonly Mission[],
  agents: readonly LiveAgent[],
  seen: SeenSessions,
  nowMs: number,
  muted: MutedSessions = {},
): MissionRow[] {
  const bySession = new Map(agents.map((agent) => [agent.sessionId, agent]))
  const rows = missions.map((mission): MissionRow => {
    const agent = bySession.get(mission.sessionId) ?? null
    const seenAt = seen[mission.sessionId]
    const rowMuted = isMuted(muted, mission.sessionId)
    const state = missionState(agent, seenAt, rowMuted)
    const since = needsYouState(state) && agent?.stateSince ? Date.parse(agent.stateSince) : NaN
    const recapMs = mission.recap?.at ? Date.parse(mission.recap.at) : NaN
    const seenAtMs = seenAt ?? null
    return {
      mission,
      agent,
      state,
      waitMs: Number.isNaN(since) ? null : Math.max(0, nowMs - since),
      news: {
        prompts: countAfter(mission.turnTimes, seenAtMs),
        files: mission.edits.filter((edit) => seenAtMs === null || Date.parse(edit.at) > seenAtMs).length,
        seenAtMs,
      },
      promptsAfterRecap: Number.isNaN(recapMs) ? null : countAfter(mission.turnTimes, recapMs),
      muted: rowMuted,
    }
  })
  // A stable sort: the cards that need you first, longest wait first; the rest keep their order.
  const rank = (row: MissionRow) => (needsYouState(row.state) ? 0 : 1)
  return rows
    .filter((row) => !row.mission.unnamed || row.mission.pinnedAt || needsYouState(row.state))
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? (b.waitMs ?? -1) - (a.waitMs ?? -1) : 0))
}

/**
 * The pinned missions for the shelf, in the order you pinned them.
 * WHY that order: a pin keeps its place, so you find it where you left it.
 *
 * @param rows - The cards (missionRows)
 */
export function pinnedRows(rows: readonly MissionRow[]): MissionRow[] {
  return rows
    .filter((row) => row.mission.pinnedAt)
    .sort((a, b) => (a.mission.pinnedAt ?? '').localeCompare(b.mission.pinnedAt ?? '') || missionKey(a.mission).localeCompare(missionKey(b.mission)))
}

/**
 * True when a press on the mission resumes it: it is pinned and its claude
 * does not run in agenthive tmux. Else a press opens its terminal or its page.
 *
 * @param row - The card
 */
export function resumesOnPress(row: MissionRow): boolean {
  return Boolean(row.mission.pinnedAt) && !row.agent?.pane
}

/**
 * The name of a mission as the page shows it: the name you gave, Claude's
 * title of an unnamed session, or its folder.
 *
 * @param mission - The mission
 */
export function missionName(mission: Mission): string {
  return mission.name || projectLabel(mission.project)
}

/**
 * A key for one mission in a list.
 * WHY the session id of an unnamed one: two unnamed sessions can get the same title.
 *
 * @param mission - The mission
 */
export function missionKey(mission: Mission): string {
  return mission.unnamed ? mission.sessionId : `${mission.profile}\n${mission.name}`
}

/** True when the wait for you is long enough to show as late. */
export function isLate(row: MissionRow): boolean {
  return row.waitMs !== null && row.waitMs >= MISSION_LATE_MS
}

/**
 * What the mission does now, in words.
 *
 * WHY no wait in the words of a muted mission: you turned its signals off,
 * so "waits for your next prompt" could hide a question.
 *
 * @param row - The card
 */
export function stateText(row: MissionRow): string {
  if (row.muted && row.state !== 'ended') return row.state === 'working' ? 'working, notifications off' : 'notifications off'
  switch (row.state) {
    case 'question': return 'asks you a question'
    case 'permission': return `approve ${row.agent?.currentTool?.name ?? 'a tool'}`
    case 'turn_done': return 'turn done, not seen'
    case 'working': return 'working'
    case 'idle': return 'waits for your next prompt'
    case 'ended': return 'not running'
  }
}

/**
 * "2 prompts", "1 file changed": a count with its noun.
 *
 * @param n    - The count
 * @param one  - The noun for one
 * @param many - The noun for more
 */
export function countText(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}
