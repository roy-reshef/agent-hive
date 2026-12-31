'use client'

/**
 * Sidebar agents: one icon per claude in an agenthive tmux pane.
 *
 * WHAT: each icon's ring shows what its agent needs (see agentAttention):
 * red needs you, yellow spins while it works, orange has work going on
 * without you, green is idle. A "?" marks a question. A gray stop sign marks
 * an agent whose notifications you turned off (lib/hive/muted-sessions.ts):
 * its ring is never red. A triangle marks an agent that shares its folder with
 * another live agent (lib/hive/collisions.ts). A factory sign marks the loop
 * agent of a work item (software factory); its letters come from the item
 * title. A click opens its session page with the terminal open,
 * or the New agent page of a claude that has no transcript yet.
 * WHY in the sidebar: you see every agent from any page, also while you type
 * in one agent's terminal, and you switch with one click.
 */

import Link from 'next/link'
import { Factory, OctagonMinus, TriangleAlert } from 'lucide-react'
import { agentLabel, projectLabel, sinceText } from '@/components/hive/hive-model'
import { formatClock } from '@/components/shell/header-clock'
import { newPagePath } from '@/components/terminal/new-agent'
import { agentAttention, agentInitials, paneAgents, type Attention, type SeenSessions } from '@/lib/hive/attention'
import { collisionText, sameFolderAgents } from '@/lib/hive/collisions'
import { isMuted, type MutedSessions } from '@/lib/hive/muted-sessions'
import { profileColorStyle } from '@/lib/profiles/profile-color'
import { terminalHref } from '@/lib/terminal/terminal-link'
import { cn } from '@/lib/utils'
import type { FactoryItemView, FactoryPlanState } from '@/types/automation'
import type { LiveAgent } from '@/types/hive'

/** Where the plan of a work item is, in words. */
const PLAN_TEXT: Record<FactoryPlanState, string> = {
  none: 'work item',
  open: 'work item, plan not approved',
  preparing: 'work item, making worktrees',
  ready: 'work item, worktrees ready',
  error: 'work item, a worktree failed',
}

/**
 * The work item of a loop agent and where its plan is, in words.
 *
 * @param item - The work item
 */
export function factoryText(item: Pick<FactoryItemView, 'plan'>): string {
  return PLAN_TEXT[item.plan]
}

/**
 * What the agent does, in words, for the tooltip and the screen reader.
 *
 * @param agent     - The live agent
 * @param attention - Its attention
 */
export function attentionText(
  agent: Pick<LiveAgent, 'state' | 'waitingReason' | 'currentTool'> &
    Partial<Pick<LiveAgent, 'workers' | 'backgroundJobs' | 'wakeAt'>>,
  attention: Attention,
): string {
  switch (attention) {
    case 'question':
      return agent.waitingReason === 'permission' ? 'waits for your approval' : 'asked you a question'
    case 'unseen':
      return 'turn done, not seen'
    case 'working':
      return agent.state === 'tool' && agent.currentTool ? `using ${agent.currentTool.family}` : 'thinking'
    case 'background':
      return `waiting on ${backgroundText(agent)}`
    case 'idle':
      if (agent.waitingReason === 'interrupted') return 'idle, stopped by you'
      return agent.waitingReason === 'new_session' ? 'idle, new session' : 'idle'
  }
}

/** The work going on without you, such as "1 background job, a /loop wake-up at 10:35". */
function backgroundText(agent: Partial<Pick<LiveAgent, 'workers' | 'backgroundJobs' | 'wakeAt'>>): string {
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  return [
    agent.backgroundJobs ? count(agent.backgroundJobs, 'background job') : '',
    agent.workers ? count(agent.workers, 'subagent') : '',
    agent.wakeAt ? `a /loop wake-up at ${formatClock(new Date(agent.wakeAt))}` : '',
  ].filter(Boolean).join(', ')
}

interface SidebarAgentsProps {
  agents: readonly LiveAgent[]
  seen: SeenSessions
  /** The sessions whose notifications are off */
  muted?: MutedSessions
  /** The session whose page is open, or null */
  activeSessionId: string | null
  /** The session page path of a session id */
  sessionHref: (sessionId: string) => string
  /** A page path below the tool, for the New agent page */
  toolHref: (path: string) => string
  /** The time of the agents snapshot, for "time in state" */
  nowMs: number
  /** Right-click on an icon: the agent, its name and the icon element (for the End session menu) */
  onAgentMenu?: (agent: LiveAgent, label: string, icon: HTMLElement) => void
  /** The configured profile names, in config order: they pick the tile color (see profileColorStyle) */
  profiles?: readonly string[]
}

/**
 * The agent icons; nothing when no agent runs in agenthive tmux.
 * WHY the tile in the profile color: you see which profile each agent uses
 * without a hover. The ring on the black circle keeps the state.
 */
export function SidebarAgents({ agents, seen, muted = {}, activeSessionId, sessionHref, toolHref, nowMs, onAgentMenu, profiles = [] }: SidebarAgentsProps) {
  const shown = paneAgents(agents)
  if (shown.length === 0) return null
  // WHY all agents: an agent outside agenthive tmux can share the folder too.
  const collisions = sameFolderAgents(agents)

  return (
    <div className="sidebar-agents" role="group" aria-label="Agents">
      {shown.map((agent) => {
        const off = isMuted(muted, agent.sessionId)
        const attention = agentAttention(agent, seen[agent.sessionId], off)
        const label = agentLabel(agent)
        // WHY the real state in the words of a muted agent: you read them only
        // when you point at the icon, so they are no signal.
        const state = attentionText(agent, off ? agentAttention(agent, seen[agent.sessionId]) : attention)
        const since = sinceText(agent.stateSince, nowMs)
        const profileStyle = profileColorStyle(agent.profile, profiles)
        const others = collisions.get(agent.sessionId)
        const collision = others ? collisionText(others) : ''
        const item = agent.factory ? factoryText(agent.factory) : ''
        const details = [
          label,
          [projectLabel(agent.project), agent.profile].filter(Boolean).join(' · '),
          ...(item ? [item] : []),
          since ? `${state} for ${since}` : state,
          ...(off ? ['notifications off'] : []),
          ...(collision ? [collision] : []),
        ]
        return (
          <Link
            key={agent.pane.id}
            href={agent.newAgentName ? toolHref(newPagePath('claude', agent.newAgentName)) : terminalHref(sessionHref(agent.sessionId))}
            title={details.join('\n')}
            aria-label={`${label}: ${item ? `${item}, ` : ''}${state}${off ? ', notifications off' : ''}${collision ? `, ${collision}` : ''}`}
            className={cn('sidebar-nav-item sidebar-agent', `is-${attention}`, agent.sessionId === activeSessionId && 'is-active', profileStyle && 'has-profile')}
            style={profileStyle}
            onContextMenu={onAgentMenu && ((e) => {
              e.preventDefault()
              onAgentMenu(agent, label, e.currentTarget)
            })}
          >
            <span className="sidebar-agent-initials" aria-hidden="true">{agentInitials(agent.factory?.title ?? label)}</span>
            {attention === 'question' && <span className="sidebar-agent-badge" aria-hidden="true">?</span>}
            {off && <OctagonMinus className="sidebar-agent-muted" aria-hidden="true" />}
            {collision && <TriangleAlert className="sidebar-agent-collision" aria-hidden="true" />}
            {agent.factory && <Factory className="sidebar-agent-factory" aria-hidden="true" />}
          </Link>
        )
      })}
    </div>
  )
}
