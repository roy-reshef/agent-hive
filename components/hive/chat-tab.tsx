'use client'

/**
 * Chat tab of the bottom panel: the hive log, and at its left the agents
 * that wait for your answer, each with its dialog (DialogAnswer).
 *
 * WHAT: "Waiting for you" lists every live agent with a question or a
 * permission prompt, oldest wait first, as on Missions: up to 3 cards side by
 * side, and more in rows below. It shows only while one waits; then the log
 * takes the full width again.
 * WHY side by side: the panel is low, so a row shows more dialogs at once
 * than a column. WHY the row width follows the count: one card does not take
 * the width of three.
 * WHY: the bottom panel shows on every page, so you read and answer another
 * agent's dialog from the session you work in, without leaving it.
 * WHY a muted agent is not in the column: you turned its signals off (see
 * agentAttention).
 * WHY at the left and not in a strip above the log: the panel is 200 px high
 * by default, and a strip would leave no room for the log.
 */

import Link from 'next/link'
import type { CSSProperties } from 'react'
import { agentLabel, sinceText, type HiveEvent } from '@/components/hive/hive-model'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { HiveLog } from '@/components/hive/hive-page'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { agentAttention } from '@/lib/hive/attention'
import { isMuted, useMutedSessions, type MutedSessions } from '@/lib/hive/muted-sessions'
import { terminalHref } from '@/lib/terminal/terminal-link'
import { cn } from '@/lib/utils'
import type { LiveAgent } from '@/types/hive'
import { DialogAnswer } from './dialog-answer'

/** The most "Waiting for you" cards in one row; more go to a new row below. */
export const WAITING_PER_ROW = 3

/**
 * The agents that wait for your answer: a question or a permission prompt,
 * not muted; the longest wait first.
 *
 * @param agents - The live agents
 * @param muted  - The sessions whose notifications are off
 */
export function waitingAgents(agents: readonly LiveAgent[], muted: MutedSessions): LiveAgent[] {
  const sinceMs = (agent: LiveAgent) => {
    const ms = agent.stateSince ? Date.parse(agent.stateSince) : NaN
    return Number.isNaN(ms) ? Infinity : ms
  }
  return agents
    .filter((agent) => agentAttention(agent, undefined, isMuted(muted, agent.sessionId)) === 'question')
    .sort((a, b) => sinceMs(a) - sinceMs(b))
}

/**
 * What an agent waits for, in a few words.
 *
 * @param agent - An agent that waits for your answer
 */
export function waitText(agent: Pick<LiveAgent, 'waitingReason' | 'currentTool'>): string {
  return agent.waitingReason === 'permission' ? `approve ${agent.currentTool?.name ?? 'a tool'}` : 'asks you a question'
}

/** One agent in the column: who, what, how long, and its dialog or a link. */
function WaitingItem({ agent, toolId, sessionHref }: { agent: LiveAgent; toolId: string; sessionHref: string }) {
  const now = useHiveFeed((s) => s.hudNow)
  const link = agent.pane
    ? <Link href={terminalHref(sessionHref)} className="dialog-answer-link">Open terminal</Link>
    : <Link href={sessionHref} className="dialog-answer-link">Open session</Link>
  return (
    <article className="hive-chat-item" aria-label={`${agentLabel(agent)}: ${waitText(agent)}`}>
      <div className="hive-chat-who">
        <span className="hive-chat-name" title={agentLabel(agent)}>{agentLabel(agent)}</span>
        <span className="hive-chat-reason">{waitText(agent)}</span>
        {agent.stateSince && <span className="hive-chat-wait">waits {sinceText(agent.stateSince, now)}</span>}
      </div>
      {agent.dialog ? (
        <DialogAnswer key={agent.dialog.signature} toolId={toolId} sessionId={agent.sessionId} dialog={agent.dialog} link={link} />
      ) : (
        <div className="dialog-answer-foot">
          <span className="dialog-answer-note">
            {agent.pane ? 'AgentHive cannot read this dialog.' : 'It runs outside agenthive tmux, so AgentHive cannot type into it.'}
          </span>
          {link}
        </div>
      )}
    </article>
  )
}

/**
 * The Chat tab content.
 *
 * @param events   - Hive log events, oldest first
 * @param onSelect - Opens the session of a log line
 */
export function ChatTab({ events, onSelect }: { events: HiveEvent[]; onSelect: (sessionId: string) => void }) {
  const { toolId, href } = useAgentTool()
  const agents = useHiveFeed((s) => s.agents)
  const muted = useMutedSessions()
  const waiting = waitingAgents(agents, muted)
  return (
    <div className={cn('hive-chat', waiting.length > 0 && 'has-waiting')}>
      {waiting.length > 0 && (
        <section
          className="hive-chat-waiting"
          aria-label="Waiting for you"
          style={{ '--waiting-columns': Math.min(waiting.length, WAITING_PER_ROW) } as CSSProperties}
        >
          <h3 className="hive-chat-title">Waiting for you ({waiting.length})</h3>
          {waiting.map((agent) => (
            <WaitingItem
              key={agent.sessionId}
              agent={agent}
              toolId={toolId}
              sessionHref={href(`/sessions/${encodeURIComponent(agent.sessionId)}`)}
            />
          ))}
        </section>
      )}
      <HiveLog events={events} onSelect={onSelect} />
    </div>
  )
}
