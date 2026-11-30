'use client'

/**
 * Missions page: where each mission stands, to catch up.
 *
 * WHAT: a timeline of the last hours (see MissionTimeline), then one card
 * per mission (a session you named with /rename, or one that runs in an
 * agenthive pane, see lib/hive/missions): what it does now, claude's latest recap, your last
 * prompt, the agent's last reply, and what changed since you last looked at
 * its session page. The cards that need you come first, two in a row, left
 * to right, then down. A card shows one line of each fact; a pointer on it
 * (or the keyboard focus) opens it over the cards below, with all the text,
 * the ages and the changed files. A click anywhere on the card opens its
 * terminal, or its session page when it does not run in agenthive tmux.
 * WHY the header's profile filter: the page shows the profile you work in;
 * with all profiles, each card names its profile. A claude with no transcript
 * yet shows in every profile: its profile is not known before its first prompt.
 * WHY the filter here and not in the request: the missions and the live
 * agents stay one poll each, so a switch shows at once. The agents are
 * matched by session id, so the feed of every profile is fine.
 * WHY no model: the facts come from the transcript (see GET /api/v1/missions).
 * Pinned missions are on the shelf above the timeline (PinnedShelf), in the
 * order you pinned them; one that is active is also a card. Each card has a
 * pin button. A press on a pinned mission that does not run in agenthive
 * tmux resumes it, then opens its terminal (the New agent page).
 * A card whose agent shows a permission prompt or a question holds the
 * dialog with a button for each option and a field for your own text
 * (DialogAnswer), and is two rows high, so it fits in the short card.
 */

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { projectLabel, sinceText } from '@/components/hive/hive-model'
import { DialogAnswer } from '@/components/hive/dialog-answer'
import { useAgentTool, useAllLiveAgents } from '@/lib/agent-tools/client-hooks'
import { usePolledToolApi, type PollOptions } from '@/lib/agent-tools/client/polling'
import { agentInitials } from '@/lib/hive/attention'
import { collisionText, sameFolderAgents } from '@/lib/hive/collisions'
import { countText, isLate, missionKey, missionName, missionRows, needsYouState, pinnedRows, stateText, type MissionRow } from '@/lib/hive/missions'
import { useMutedSessions } from '@/lib/hive/muted-sessions'
import { useSeenSessions } from '@/lib/hive/seen-sessions'
import { terminalHref } from '@/lib/terminal/terminal-link'
import { cn } from '@/lib/utils'
import { useProfileStore } from '@/stores/profile-store'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { MissionsResponse } from '@/types/missions'
import { startContinue } from '@/components/terminal/continue-session'
import { newPagePath } from '@/components/terminal/new-agent'
import { MissionTimeline } from './mission-timeline'
import { PinButton } from './pin-button'
import { MissionPressName, PinnedShelf, type MissionPress } from './pinned-shelf'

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

/**
 * One fact of a card: a label, the text, and its age.
 * WHY more: a fact with more is in the open card only.
 */
function Fact({ label, text, note = '', more = false }: { label: string; text: string; note?: string; more?: boolean }) {
  return (
    <div className={cn('mission-fact-row', more && 'is-more')}>
      <dt className="mission-fact-label">{label}</dt>
      <dd className="mission-fact">
        <span className="mission-fact-text">{text}</span>
        {note && <span className="mission-fact-note">{note}</span>}
      </dd>
    </div>
  )
}

/** Most file paths in an open card. WHY: a mission you never opened can list 100. */
export const MISSION_FILES_SHOWN = 10

/**
 * The changed files of an open card, one a line.
 *
 * @param paths - The changed file paths, newest first (short already, see GET /api/v1/missions)
 */
export function filesText(paths: readonly string[]): string {
  const shown = paths.slice(0, MISSION_FILES_SHOWN)
  const more = paths.length - shown.length
  return more > 0 ? [...shown, `and ${more} more`].join('\n') : shown.join('\n')
}

/**
 * Where a click on a mission goes: its terminal when it runs in agenthive
 * tmux, else its session page.
 *
 * @param row         - The mission
 * @param sessionHref - The session page of its newest session
 */
export function missionHref(row: MissionRow, sessionHref: string): string {
  return row.agent?.pane ? terminalHref(sessionHref) : sessionHref
}

/** What changed since your last look at the session page. */
function newsText(row: MissionRow): string {
  const { prompts, files, seenAtMs } = row.news
  if (seenAtMs !== null && prompts === 0 && files === 0) return 'Nothing new since you last looked'
  const counts = `${countText(prompts, 'prompt', 'prompts')}, ${countText(files, 'file changed', 'files changed')}`
  return seenAtMs === null ? `Not opened yet: ${counts}` : `Since you last looked: ${counts}`
}

/**
 * One mission.
 * WHY the slot: it keeps the card's place in the grid at the short height,
 * so the open card covers the cards below and the page does not move.
 * WHY the name is the link of the whole card: a link that holds the other
 * link (Session page) is not valid HTML; the name link covers the card instead.
 */
function MissionCard({ row, nowMs, cardHref, sessionHref, collision, toolId, press }: {
  row: MissionRow
  nowMs: number
  cardHref: string
  sessionHref: string
  collision: string
  toolId: string
  press: MissionPress
}) {
  const { mission, agent } = row
  const key = missionKey(mission)
  const resumeError = press.errors[key]
  const needsYou = needsYouState(row.state)
  const where = [mission.profile, projectLabel(mission.project), mission.branch].filter(Boolean).join(' · ')
  const changed = row.news.seenAtMs === null
    ? mission.edits
    : mission.edits.filter((edit) => Date.parse(edit.at) > (row.news.seenAtMs ?? 0))
  const recapNote = [
    agoText(mission.recap?.at, nowMs),
    row.promptsAfterRecap ? `${countText(row.promptsAfterRecap, 'prompt', 'prompts')} after it` : '',
  ].filter(Boolean).join(' · ')
  // Only a dialog that needs you: a muted mission keeps its dialog in its terminal.
  const dialog = row.state === 'question' || row.state === 'permission' ? agent?.dialog : undefined

  return (
    <li className={cn('mission-slot', dialog && 'has-dialog')}>
      <div className={cn('card mission-card', `is-${row.state}`)}>
        <div className="mission-head">
          <span className="mission-initials" aria-hidden="true">{agentInitials(missionName(mission))}</span>
          <MissionPressName row={row} href={cardHref} press={press} className="mission-name" />
          <span className={cn('mission-state', needsYou && 'is-needs-you', isLate(row) && 'is-late')}>
            {press.resuming === key ? 'starting claude' : stateText(row)}
            {row.waitMs !== null && ` · ${sinceText(agent?.stateSince ?? null, nowMs)}`}
          </span>
          {collision && <span className="mission-collision">{collision}</span>}
          {resumeError && <span className="mission-resume-error" role="alert">Could not resume: {resumeError}</span>}
          <span className="mission-where">{where}</span>
          {!row.liveOnly && <PinButton toolId={toolId} sessionId={mission.sessionId} name={missionName(mission)} pinned={Boolean(mission.pinnedAt)} />}
        </div>
        {dialog && agent && (
          <DialogAnswer
            key={dialog.signature}
            toolId={toolId}
            sessionId={agent.sessionId}
            dialog={dialog}
            className="mission-dialog"
            link={<Link href={cardHref} className="dialog-answer-link">Open terminal</Link>}
          />
        )}
        <dl className="mission-facts">
          {mission.recap && <Fact label="Recap" text={mission.recap.text} note={recapNote} />}
          {mission.lastAsk && <Fact label="You asked" text={mission.lastAsk.text} note={agoText(mission.lastAsk.at, nowMs)} />}
          {mission.lastAnswer && <Fact label="Last reply" text={mission.lastAnswer.text} note={agoText(mission.lastAnswer.at, nowMs)} />}
          {changed.length > 0 && <Fact label="Files" text={filesText(changed.map((edit) => edit.path))} more />}
        </dl>
        {!agent?.newAgentName && (
          <div className="mission-foot">
            {!row.liveOnly && <span className="mission-news">{newsText(row)}</span>}
            {mission.sessions > 1 && <span className="mission-sessions">{countText(mission.sessions, 'session', 'sessions')}</span>}
            <Link href={sessionHref} className="mission-link">Session page</Link>
          </div>
        )}
      </div>
    </li>
  )
}

/**
 * Hook: resume a pinned mission from its card or shelf item, with the state
 * the page shows (which one starts, and why one failed).
 *
 * @param toolId - Current tool
 * @param href   - The tool path builder
 */
function useMissionPress(toolId: AgentToolId, href: (path: string) => string): MissionPress {
  const router = useRouter()
  const [resuming, setResuming] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const resume = (row: MissionRow) => {
    const key = missionKey(row.mission)
    setResuming(key)
    setErrors((all) => {
      const next = { ...all }
      delete next[key]
      return next
    })
    void startContinue(toolId, row.mission.sessionId, 'resume').then((answer) => {
      setResuming(null)
      if ('error' in answer) setErrors((all) => ({ ...all, [key]: answer.error }))
      else router.push(href(newPagePath('claude', answer.name)))
    })
  }
  return { resume, resuming, errors }
}

export function MissionsPage() {
  const { toolId, href } = useAgentTool()
  const press = useMissionPress(toolId, href)
  const { agents, generatedAt } = useAllLiveAgents(toolId)
  const { data, loading, error } = usePolledToolApi<MissionsResponse>(toolId, '/missions', undefined, MISSIONS_POLL)
  const { seen } = useSeenSessions()
  const muted = useMutedSessions()
  const tickMs = useTickingNow()
  // A new snapshot moves the times at once, so a fresh wait never shows a stale time.
  const nowMs = Math.max(tickMs, generatedAt ? Date.parse(generatedAt) : 0)

  const profile = useProfileStore((s) => s.profile)
  // WHY no rows before the missions: each pane agent would show as a card with no facts.
  const allRows = data ? missionRows(data.missions, agents, seen, nowMs, muted) : []
  const profileRows = profile ? allRows.filter((row) => row.mission.profile === profile || row.agent?.newAgentName) : allRows
  const shelf = pinnedRows(profileRows)
  // A mission that only its pin lists is on the shelf only.
  const rows = profileRows.filter((row) => !row.mission.pinnedOnly)
  const sessionHrefOf = (row: MissionRow) => href(`/sessions/${encodeURIComponent(row.mission.sessionId)}`)
  // A claude with no transcript yet has only its New agent page.
  const hrefOf = (row: MissionRow) =>
    row.agent?.newAgentName ? href(newPagePath('claude', row.agent.newAgentName)) : missionHref(row, sessionHrefOf(row))
  const collisions = sameFolderAgents(agents)
  const needYou = rows.filter((row) => needsYouState(row.state)).length
  const working = rows.filter((row) => row.state === 'working').length

  return (
    <div className="missions-root">
      <div className="missions-head">
        <h1 className="missions-title">Missions</h1>
        <span className="missions-subline">{needYou} need you · {working} working · {countText(rows.length, 'mission', 'missions')}</span>
      </div>
      {shelf.length > 0 && (
        <PinnedShelf rows={shelf} nowMs={nowMs} toolId={toolId} hrefOf={hrefOf} press={press} />
      )}
      {rows.length > 0 && <MissionTimeline rows={rows} nowMs={nowMs} hrefOf={hrefOf} />}
      {rows.length > 0 ? (
        <ul className="missions-list" aria-label="Missions">
          {rows.map((row) => {
            const others = row.agent ? collisions.get(row.agent.sessionId) : undefined
            return (
              <MissionCard
                key={missionKey(row.mission)}
                row={row}
                nowMs={nowMs}
                cardHref={hrefOf(row)}
                sessionHref={sessionHrefOf(row)}
                collision={others ? collisionText(others) : ''}
                toolId={toolId}
                press={press}
              />
            )
          })}
        </ul>
      ) : loading || shelf.length > 0 ? null : (
        <div className="card missions-empty">
          <p className="missions-empty-title">
            {error ? 'The missions did not load.' : profile && allRows.length > 0 ? `No missions in the ${profile} profile.` : 'No missions.'}
          </p>
          {!error && <p className="missions-empty-note">Start a claude in an agenthive pane, or name a session with /rename.</p>}
        </div>
      )}
    </div>
  )
}
