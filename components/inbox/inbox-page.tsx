'use client'

/**
 * Inbox page: every agent that needs you, oldest wait first.
 *
 * WHAT: one row per agent (see lib/hive/inbox): its name, what it needs, its
 * project and profile, and how long it waits; a wait of 5 min or more shows
 * as late. A click opens its terminal, or its session page when it does not
 * run in agenthive tmux. The list follows the live feed; the wait times move
 * every INBOX_TICK_MS.
 * WHY every profile, whatever the header filter says: an agent that waits
 * for you is blocked in any profile, so each row names its profile instead.
 */

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { agentLabel, projectLabel, sinceText } from '@/components/hive/hive-model'
import { useAgentTool, useAllLiveAgents } from '@/lib/agent-tools/client-hooks'
import { agentInitials } from '@/lib/hive/attention'
import { inboxRows, isLate, reasonText, type InboxRow } from '@/lib/hive/inbox'
import { useSeenSessions } from '@/lib/hive/seen-sessions'
import { terminalHref } from '@/lib/terminal/terminal-link'
import { cn } from '@/lib/utils'

/** How often the wait times move. They show minutes after the first minute, so 15 s is enough. */
export const INBOX_TICK_MS = 15_000

/**
 * Hook: the time now, moved every INBOX_TICK_MS.
 */
function useTickingNow(): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), INBOX_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return nowMs
}

/** One agent that needs you. */
function InboxItem({ row, nowMs, sessionHref }: { row: InboxRow; nowMs: number; sessionHref: string }) {
  const { agent } = row
  const label = agentLabel(agent)
  const tool = row.reason === 'permission' ? agent.currentTool?.input : undefined
  const where = [projectLabel(agent.project), agent.profile].filter(Boolean).join(' · ')
  return (
    <li>
      <Link
        href={agent.pane ? terminalHref(sessionHref) : sessionHref}
        className={cn('inbox-row', isLate(row) && 'is-late')}
      >
        <span className="inbox-initials" aria-hidden="true">{agentInitials(label)}</span>
        <span className="inbox-name">{label}</span>
        <span className="inbox-reason">
          {reasonText(row)}
          {tool && <code className="inbox-tool">{tool}</code>}
        </span>
        <span className="inbox-where">{where}</span>
        <span className="inbox-wait">{sinceText(agent.stateSince, nowMs)}</span>
      </Link>
    </li>
  )
}

export function InboxPage() {
  const { toolId, href } = useAgentTool()
  const { agents, generatedAt, loading, error } = useAllLiveAgents(toolId)
  const { seen } = useSeenSessions()
  const tickMs = useTickingNow()
  // A new snapshot moves the times at once, so a fresh wait never shows a stale time.
  const nowMs = Math.max(tickMs, generatedAt ? Date.parse(generatedAt) : 0)

  const rows = inboxRows(agents, seen, nowMs)
  const working = agents.filter((agent) => agent.state !== 'waiting').length

  return (
    <div className="inbox-root">
      <div className="inbox-head">
        <h1 className="inbox-title">Inbox</h1>
        <span className="inbox-subline">{rows.length} need you · {working} working</span>
      </div>
      {rows.length > 0 ? (
        <ul className="card inbox-list" aria-label="Agents that need you">
          {rows.map((row) => (
            <InboxItem
              key={row.agent.sessionId}
              row={row}
              nowMs={nowMs}
              sessionHref={href(`/sessions/${encodeURIComponent(row.agent.sessionId)}`)}
            />
          ))}
        </ul>
      ) : loading ? null : (
        <div className="card inbox-empty">
          <p className="inbox-empty-title">{error ? 'The live agents did not load.' : 'Nothing needs you.'}</p>
          {!error && <p className="inbox-empty-note">{working === 1 ? '1 agent works.' : `${working} agents work.`}</p>}
        </div>
      )}
    </div>
  )
}
