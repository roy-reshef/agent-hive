'use client'

/**
 * Pinned shelf: one row of small cards for the pinned missions, between the
 * title and the timeline of the Missions page.
 *
 * WHAT: each item shows the initials in the state color, the name, what the
 * mission does now and the time since its last activity; its hover text
 * gives the folder and the recap. A press opens its terminal when it runs in
 * agenthive tmux, else resumes it (resumesOnPress). Its pin button unpins
 * it. The row wraps to a second line when it is full.
 * WHY a shelf, not a sliding row: every pin stays in view, at the same place.
 * A sliding row hides the pins behind its arrows.
 */

import Link from 'next/link'
import { sinceText } from '@/components/hive/hive-model'
import { agentInitials } from '@/lib/hive/attention'
import { missionKey, missionName, resumesOnPress, stateText, type MissionRow } from '@/lib/hive/missions'
import { cn } from '@/lib/utils'
import { PinButton } from './pin-button'

/** What a press on a mission does, and its state; the Missions page owns it. */
export interface MissionPress {
  /** Resume the mission: start its claude with `claude --resume` and open it */
  resume: (row: MissionRow) => void
  /** The key of the mission whose claude starts now; null when none */
  resuming: string | null
  /** Why a resume failed, by mission key */
  errors: Readonly<Record<string, string>>
}

/**
 * The name of a mission as the control a press uses: a button that resumes
 * it, or a link to its terminal or page.
 *
 * @param row       - The mission
 * @param href      - Where a link goes
 * @param press     - The resume action and its state
 * @param className - The class of the control
 */
export function MissionPressName({ row, href, press, className }: { row: MissionRow; href: string; press: MissionPress; className: string }) {
  const name = missionName(row.mission)
  if (!resumesOnPress(row)) return <Link href={href} className={className}>{name}</Link>
  return (
    <button
      type="button"
      className={className}
      title="Resume: start its claude again, in its folder"
      disabled={press.resuming === missionKey(row.mission)}
      onClick={() => press.resume(row)}
    >
      {name}
    </button>
  )
}

/**
 * @param rows   - The pinned missions, in pin order (pinnedRows)
 * @param nowMs  - The time now
 * @param toolId - Current tool
 * @param hrefOf - Where a press on a mission that runs goes
 * @param press  - The resume action and its state
 */
export function PinnedShelf({ rows, nowMs, toolId, hrefOf, press }: {
  rows: readonly MissionRow[]
  nowMs: number
  toolId: string
  hrefOf: (row: MissionRow) => string
  press: MissionPress
}) {
  return (
    <ul className="pinned-shelf" aria-label="Pinned missions">
      {rows.map((row) => {
        const key = missionKey(row.mission)
        const name = missionName(row.mission)
        const error = press.errors[key]
        const age = row.mission.updatedAt ? `${sinceText(row.mission.updatedAt, nowMs)} ago` : ''
        const title = [row.mission.project, row.mission.recap?.text, error && `Could not resume: ${error}`].filter(Boolean).join('\n')
        return (
          <li key={key} className={cn('pinned-item', `is-${row.state}`, error && 'has-error')} title={title}>
            <span className="mission-initials" aria-hidden="true">{agentInitials(name)}</span>
            <MissionPressName row={row} href={hrefOf(row)} press={press} className="pinned-name" />
            <span className="pinned-state">
              {press.resuming === key ? 'starting claude' : stateText(row)}
              {age && ` · ${age}`}
            </span>
            <PinButton toolId={toolId} sessionId={row.mission.sessionId} name={name} pinned />
          </li>
        )
      })}
    </ul>
  )
}
