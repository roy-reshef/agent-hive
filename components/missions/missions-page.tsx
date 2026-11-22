'use client'

/**
 * Missions page: where each mission stands, to catch up.
 *
 * WHAT: one card per mission (a session you named with /rename, see
 * lib/hive/missions): what it does now, claude's latest recap, your last
 * prompt, the agent's last reply, and what changed since you last looked at
 * its session page. The cards that need you come first, two in a row, left
 * to right, then down. A click on the name
 * opens its terminal, or its session page when it does not run in agenthive tmux.
 * WHY every profile, whatever the header filter says: a mission waits for
 * you in any profile, so each card names its profile instead.
 * WHY no model: the facts come from the transcript (see GET /api/v1/missions).
 */

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { projectLabel, sinceText } from '@/components/hive/hive-model'
import { useAgentTool, useAllLiveAgents } from '@/lib/agent-tools/client-hooks'
import { usePolledToolApi, type PollOptions } from '@/lib/agent-tools/client/polling'
import { agentInitials } from '@/lib/hive/attention'
import { countText, isLate, missionRows, needsYouState, stateText, type MissionRow } from '@/lib/hive/missions'
import { useSeenSessions } from '@/lib/hive/seen-sessions'
import { terminalHref } from '@/lib/terminal/terminal-link'
import { cn } from '@/lib/utils'
import type { MissionsResponse } from '@/types/missions'

/** How often the times move. They show minutes after the first minute, so 15 s is enough. */
export const MISSIONS_TICK_MS = 15_000

/**
 * How often the facts are read again.
 * WHY refreshOnEvent: a sync of the session files sends the refresh event, so
 * a new prompt or reply shows at once; the timer is the fallback.
 */
const MISSIONS_POLL: PollOptions<MissionsResponse> = {
  intervalMs: 30_000,
  fallbackError: 'Failed to load the missions',
  refreshOnEvent: true,
}

/**
 * Hook: the time now, moved every MISSIONS_TICK_MS.
 */
function useTickingNow(): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), MISSIONS_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return nowMs
}

/** "12 min ago", or nothing when the time is unknown. */
function agoText(iso: string | null | undefined, nowMs: number): string {
  return iso ? `${sinceText(iso, nowMs)} ago` : ''
}

/** One fact of a card: a label, the text (a few lines), and its age. */
function Fact({ label, text, note }: { label: string; text: string; note: string }) {
  return (
    <>
      <dt className="mission-fact-label">{label}</dt>
      <dd className="mission-fact">
        <span className="mission-fact-text">{text}</span>
        {note && <span className="mission-fact-note">{note}</span>}
      </dd>
    </>
  )
}

/** What changed since your last look at the session page. */
function newsText(row: MissionRow): string {
  const { prompts, files, seenAtMs } = row.news
  if (seenAtMs !== null && prompts === 0 && files === 0) return 'Nothing new since you last looked'
  const counts = `${countText(prompts, 'prompt', 'prompts')}, ${countText(files, 'file changed', 'files changed')}`
  return seenAtMs === null ? `Not opened yet: ${counts}` : `Since you last looked: ${counts}`
}

/** One mission. */
function MissionCard({ row, nowMs, sessionHref }: { row: MissionRow; nowMs: number; sessionHref: string }) {
  const { mission, agent } = row
  const needsYou = needsYouState(row.state)
  const where = [mission.profile, projectLabel(mission.project), mission.branch].filter(Boolean).join(' · ')
  const changed = row.news.seenAtMs === null
    ? mission.edits
    : mission.edits.filter((edit) => Date.parse(edit.at) > (row.news.seenAtMs ?? 0))
  const recapNote = [
    agoText(mission.recap?.at, nowMs),
    row.promptsAfterRecap ? `${countText(row.promptsAfterRecap, 'prompt', 'prompts')} after it` : '',
  ].filter(Boolean).join(' · ')

  return (
    <li className={cn('card mission-card', `is-${row.state}`)}>
      <div className="mission-head">
        <span className="mission-initials" aria-hidden="true">{agentInitials(mission.name)}</span>
        <Link href={agent?.pane ? terminalHref(sessionHref) : sessionHref} className="mission-name">{mission.name}</Link>
        <span className={cn('mission-state', needsYou && 'is-needs-you', isLate(row) && 'is-late')}>
          {stateText(row)}
          {row.waitMs !== null && ` · ${sinceText(agent?.stateSince ?? null, nowMs)}`}
        </span>
        <span className="mission-where">{where}</span>
      </div>
      <dl className="mission-facts">
        {mission.recap && <Fact label="Recap" text={mission.recap.text} note={recapNote} />}
        {mission.lastAsk && <Fact label="You asked" text={mission.lastAsk.text} note={agoText(mission.lastAsk.at, nowMs)} />}
        {mission.lastAnswer && <Fact label="Last reply" text={mission.lastAnswer.text} note={agoText(mission.lastAnswer.at, nowMs)} />}
      </dl>
      <div className="mission-foot">
        <span className="mission-news" title={changed.map((edit) => edit.path).join('\n') || undefined}>{newsText(row)}</span>
        {mission.sessions > 1 && <span className="mission-sessions">{countText(mission.sessions, 'session', 'sessions')}</span>}
        <Link href={sessionHref} className="mission-link">Session page</Link>
      </div>
    </li>
  )
}

export function MissionsPage() {
  const { toolId, href } = useAgentTool()
  const { agents, generatedAt } = useAllLiveAgents(toolId)
  const { data, loading, error } = usePolledToolApi<MissionsResponse>(toolId, '/missions', undefined, MISSIONS_POLL)
  const { seen } = useSeenSessions()
  const tickMs = useTickingNow()
  // A new snapshot moves the times at once, so a fresh wait never shows a stale time.
  const nowMs = Math.max(tickMs, generatedAt ? Date.parse(generatedAt) : 0)

  const rows = missionRows(data?.missions ?? [], agents, seen, nowMs)
  const needYou = rows.filter((row) => needsYouState(row.state)).length
  const working = rows.filter((row) => row.state === 'working').length

  return (
    <div className="missions-root">
      <div className="missions-head">
        <h1 className="missions-title">Missions</h1>
        <span className="missions-subline">{needYou} need you · {working} working · {countText(rows.length, 'mission', 'missions')}</span>
      </div>
      {rows.length > 0 ? (
        <ul className="missions-list" aria-label="Missions">
          {rows.map((row) => (
            <MissionCard
              key={`${row.mission.profile}\n${row.mission.name}`}
              row={row}
              nowMs={nowMs}
              sessionHref={href(`/sessions/${encodeURIComponent(row.mission.sessionId)}`)}
            />
          ))}
        </ul>
      ) : loading ? null : (
        <div className="card missions-empty">
          <p className="missions-empty-title">{error ? 'The missions did not load.' : 'No missions.'}</p>
          {!error && <p className="missions-empty-note">Name a session with /rename to make it a mission.</p>}
        </div>
      )}
    </div>
  )
}
