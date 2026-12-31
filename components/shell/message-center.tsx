'use client'

/**
 * Message center: the right panel of every page, with the agents that need you.
 *
 * WHAT: one card for each agent that needs you (needsYouReason: a question, a
 * permission prompt, or a finished turn you did not see), the longest wait
 * first. A card shows the agent, why it needs you, how long it waits, the
 * last sentences of its reply, and the dialog to answer when its pane shows
 * one. The card of the loop agent of a work item says when the lessons of the
 * item propose rules, which you approve on its session page. Under the cards are the earlier "needs you" lines of the hive log,
 * newest first: amber while their agent still needs you, gray after. Drag the left edge to change the width; a left nav button
 * opens and closes the panel. The width and the open state are remembered in
 * this browser.
 * WHY a side panel: it stays in view while you work in another session, and
 * it has room for the agent's own words, so you can decide without opening it.
 * WHY a card goes away by itself: it follows the rule of the red ring
 * (agentAttention). It goes when the agent works again or ends, or, for a
 * finished turn, when you open its session. A muted agent gets no card.
 * WHY only agent messages: other kinds of messages come with the features
 * that make them.
 */

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { PanelRight } from 'lucide-react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { agentLabel, sinceText, type HiveEvent } from '@/components/hive/hive-model'
import { DialogAnswer } from '@/components/hive/dialog-answer'
import { needsYouReason, sessionIdOfPath, type NeedsYouReason, type SeenSessions } from '@/lib/hive/attention'
import { isMuted, useMutedSessions, type MutedSessions } from '@/lib/hive/muted-sessions'
import { usePageAttended, useSeenSessions } from '@/lib/hive/seen-sessions'
import { storedSetting } from '@/lib/stored-setting'
import { terminalHref } from '@/lib/terminal/terminal-link'
import { cn } from '@/lib/utils'
import type { LiveAgent } from '@/types/hive'

/** Narrowest panel, in px. */
export const CENTER_MIN_PX = 260
/** Widest panel, as a share of the window. messages.css uses the same 50vw. */
export const CENTER_MAX_SHARE = 0.5
/** Panel width on the first visit, in px. */
export const CENTER_DEFAULT_PX = 360
/** One arrow key press on the handle, in px. */
const CENTER_KEY_STEP_PX = 16
export const CENTER_WIDTH_STORAGE_KEY = 'agenthive:message-center-width'
export const CENTER_OPEN_STORAGE_KEY = 'agenthive:message-center-open'

/**
 * The panel width kept inside its limits.
 *
 * WHAT: at least CENTER_MIN_PX, at most CENTER_MAX_SHARE of the window. On a
 * window too narrow for both, the minimum wins.
 *
 * @param width       - Wanted width, in px
 * @param windowWidth - Width of the window, in px
 * @returns The width to use, a whole number of px
 */
export function clampCenterWidth(width: number, windowWidth: number): number {
  const max = Math.max(CENTER_MIN_PX, windowWidth * CENTER_MAX_SHARE)
  return Math.round(Math.min(Math.max(width, CENTER_MIN_PX), max))
}

/** One agent that needs you, and why. */
export interface AgentMessage {
  agent: LiveAgent
  reason: NeedsYouReason
}

/**
 * The agents that need you, the longest wait first.
 *
 * WHY needsYouReason: the Missions page, the notifications and the red ring
 * use the same rule, so they all agree on who needs you.
 *
 * @param agents - The live agents
 * @param seen   - When you last looked at each session page
 * @param muted  - The sessions whose notifications are off
 */
export function agentMessages(agents: readonly LiveAgent[], seen: SeenSessions, muted: MutedSessions): AgentMessage[] {
  const sinceMs = ({ agent }: AgentMessage) => {
    const ms = agent.stateSince ? Date.parse(agent.stateSince) : NaN
    return Number.isNaN(ms) ? Infinity : ms
  }
  return agents
    .flatMap((agent) => {
      const reason = needsYouReason(agent, seen[agent.sessionId], isMuted(muted, agent.sessionId))
      return reason ? [{ agent, reason }] : []
    })
    .sort((a, b) => sinceMs(a) - sinceMs(b))
}

/**
 * The line of a card about the rules that the lessons of a work item
 * propose, or null when none waits.
 *
 * @param agent - The agent: the loop agent of a work item has its item
 */
export function rulesText(agent: Pick<LiveAgent, 'factory'>): string | null {
  const count = agent.factory?.rules.length ?? 0
  if (count === 0) return null
  return `${count === 1 ? '1 proposed rule waits' : `${count} proposed rules wait`} for you on the session page.`
}

/**
 * Why an agent needs you, in a few words.
 *
 * @param agent  - The agent: its current tool names the tool to approve
 * @param reason - Why it needs you
 */
export function reasonText(agent: Pick<LiveAgent, 'currentTool'>, reason: NeedsYouReason): string {
  if (reason === 'permission') return `approve ${agent.currentTool?.name ?? 'a tool'}`
  return reason === 'question' ? 'asks you a question' : 'turn done'
}

/**
 * Where a click on an earlier line goes.
 *
 * WHAT: null on the Hive, where the page opens the bee card; the session page
 * on every other page.
 * WHY: only the Hive has bees to select.
 *
 * @param pathname    - The current path
 * @param hivePath    - Path of the Hive page
 * @param sessionPath - Path of the line's session page
 * @returns The path to open, or null to select the bee
 */
export function messageLineHref(pathname: string, hivePath: string, sessionPath: string): string | null {
  return pathname === hivePath || pathname.startsWith(`${hivePath}/`) ? null : sessionPath
}

/**
 * The panel width in px, remembered in this browser.
 *
 * @returns The width and a setter that also saves it
 */
export const useCenterWidth = storedSetting<number>(CENTER_WIDTH_STORAGE_KEY, CENTER_DEFAULT_PX, (raw) => Number(raw) || null)

/**
 * Whether the panel is open, remembered in this browser. Open on the first visit.
 *
 * @returns The open state and a setter that also saves it
 */
export const useCenterOpen = storedSetting<boolean>(
  CENTER_OPEN_STORAGE_KEY,
  true,
  (raw) => (raw === 'true' ? true : raw === 'false' ? false : null),
)

/**
 * The agents that need you now, for the panel and its nav button.
 *
 * WHAT: the agents of the hive feed (they follow the profile filter).
 * WHY the open session page counts as seen while you look at it: as in the
 * left nav, a finished turn there must not show a card.
 */
function useAgentMessages(): AgentMessage[] {
  const { href } = useAgentTool()
  const pathname = usePathname()
  const agents = useHiveFeed((s) => s.agents)
  const muted = useMutedSessions()
  const { seen } = useSeenSessions()
  const attended = usePageAttended()
  const openSessionId = sessionIdOfPath(pathname, href('/sessions'))
  return agentMessages(agents, openSessionId && attended ? { ...seen, [openSessionId]: Infinity } : seen, muted)
}

/** One agent that needs you: who, why, how long, its last words, and its dialog or a link. */
function MessageCard({ message, toolId, sessionHref }: { message: AgentMessage; toolId: string; sessionHref: string }) {
  const now = useHiveFeed((s) => s.hudNow)
  const { agent, reason } = message
  const label = agentLabel(agent)
  const why = reasonText(agent, reason)
  const link = agent.pane
    ? <Link href={terminalHref(sessionHref)} className="dialog-answer-link">Open terminal</Link>
    : <Link href={sessionHref} className="dialog-answer-link">Open session</Link>
  return (
    <article className="message-card" aria-label={`${label}: ${why}`}>
      <div className="message-card-head">
        <span className="message-card-name" title={label}>{label}</span>
        <span className="message-card-reason">{why}</span>
        {agent.stateSince && <span className="message-card-wait">waits {sinceText(agent.stateSince, now)}</span>}
      </div>
      {agent.lastReply && <p className="message-card-reply">{agent.lastReply}</p>}
      {rulesText(agent) && <p className="message-card-rules">{rulesText(agent)}</p>}
      {agent.dialog ? (
        <DialogAnswer key={agent.dialog.signature} toolId={toolId} sessionId={agent.sessionId} dialog={agent.dialog} link={link} />
      ) : (
        <div className="dialog-answer-foot">
          {reason !== 'turn_done' && (
            <span className="dialog-answer-note">
              {agent.pane ? 'AgentHive cannot read this dialog.' : 'It runs outside agenthive tmux, so AgentHive cannot type into it.'}
            </span>
          )}
          {link}
        </div>
      )}
    </article>
  )
}

/**
 * The right panel. It stays mounted while closed, so a dialog keeps the text
 * you started to write.
 *
 * WHY the width changes when the drag ends: the page beside it can hold a
 * live terminal, and each new width makes the agent draw its screen again.
 * While you drag, a line shows where the edge will go.
 */
export function MessageCenter() {
  const { toolId, href } = useAgentTool()
  const router = useRouter()
  const pathname = usePathname()
  const [open] = useCenterOpen()
  const [width, setWidth] = useCenterWidth()
  const messages = useAgentMessages()
  const events = useHiveFeed((s) => s.model.events)
  const select = useHiveFeed((s) => s.select)
  const drag = useRef<{ startX: number; startWidth: number; width: number } | null>(null)
  // The guide line while you drag: the width at the start and the width now.
  const [guide, setGuide] = useState<{ start: number; width: number } | null>(null)
  const earlier = events.filter((event: HiveEvent) => event.kind === 'needs').reverse()
  // A line is done when its agent no longer needs you: you answered, looked, or it went on.
  const needing = new Set(messages.map((message) => message.agent.sessionId))
  const sessionHref = (sessionId: string) => href(`/sessions/${encodeURIComponent(sessionId)}`)

  const onSelect = (sessionId: string) => {
    const target = messageLineHref(pathname, href('/hive'), sessionHref(sessionId))
    if (target) router.push(target)
    else select(sessionId)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // preventDefault stops text selection during the drag, but also the
    // focus a press gives; focus the handle so the arrow keys work after.
    e.preventDefault()
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    const startWidth = clampCenterWidth(width, window.innerWidth)
    drag.current = { startX: e.clientX, startWidth, width: startWidth }
    setGuide({ start: startWidth, width: startWidth })
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    // Left makes the panel wider: it grows from the right edge of the window.
    drag.current.width = clampCenterWidth(drag.current.startWidth + drag.current.startX - e.clientX, window.innerWidth)
    setGuide({ start: drag.current.startWidth, width: drag.current.width })
  }

  const endDrag = (commit: boolean) => {
    if (drag.current && commit) setWidth(drag.current.width)
    drag.current = null
    setGuide(null)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowLeft' ? CENTER_KEY_STEP_PX : e.key === 'ArrowRight' ? -CENTER_KEY_STEP_PX : 0
    if (step === 0) return
    e.preventDefault()
    setWidth(clampCenterWidth(clampCenterWidth(width, window.innerWidth) + step, window.innerWidth))
  }

  return (
    // --mc-w: the saved width; messages.css keeps it between 260px and half the window.
    <aside className="message-center" aria-label="Message center" hidden={!open} style={{ '--mc-w': `${width}px` } as CSSProperties}>
      <div
        className="message-center-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="Message center width"
        aria-valuenow={width}
        aria-valuemin={CENTER_MIN_PX}
        aria-valuetext={`${width} px`}
        tabIndex={0}
        title="Drag to resize"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => endDrag(true)}
        onPointerCancel={() => endDrag(false)}
        onKeyDown={onKeyDown}
      >
        <span className="message-center-grip" />
      </div>
      {guide && (
        // --mc-guide: where the left edge will be, from the current left edge.
        <div className="message-center-guide" style={{ '--mc-guide': `${guide.start - guide.width}px` } as CSSProperties} />
      )}
      <h2 className="message-center-head">Message center</h2>
      <div className="message-center-body">
        <section className="message-center-section" aria-label="Needs you">
          <h3 className="message-center-title">Needs you ({messages.length})</h3>
          {messages.length === 0 ? (
            <p className="message-center-empty">No agent needs you.</p>
          ) : (
            messages.map((message) => (
              <MessageCard key={message.agent.sessionId} message={message} toolId={toolId} sessionHref={sessionHref(message.agent.sessionId)} />
            ))
          )}
        </section>
        {earlier.length > 0 && (
          <section className="message-center-section" aria-label="Earlier">
            <h3 className="message-center-title">Earlier</h3>
            <ul className="message-center-lines">
              {earlier.map((event) => (
                <li key={event.id}>
                  <button type="button" className={cn('message-line', !needing.has(event.sessionId) && 'is-done')} onClick={() => onSelect(event.sessionId)}>
                    <span className="message-line-time">{new Date(event.at).toLocaleTimeString()}</span>
                    <span className="message-line-who" title={event.who}>{event.who}</span>
                    <span className="message-line-text">{event.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </aside>
  )
}

/**
 * The left nav button that opens and closes the Message center.
 *
 * WHAT: while the panel is closed, a badge counts the agents that need you,
 * and the tooltip says it.
 * WHY: a closed panel shows no sign that an agent needs you; the badge shows
 * it from any page without taking the screen.
 * WHY aria-pressed and one fixed name: a screen reader then says "Message
 * center, pressed" or "not pressed"; the tooltip says what a click does.
 */
export function MessageCenterToggle() {
  const [open, setOpen] = useCenterOpen()
  const count = useAgentMessages().length
  const shown = open ? 0 : count
  const needText = shown === 1 ? '1 agent needs you' : `${shown} agents need you`
  return (
    <button
      type="button"
      className="sidebar-nav-item"
      aria-label="Message center"
      aria-pressed={open}
      title={open ? 'Hide the Message center' : shown > 0 ? `Show the Message center: ${needText}` : 'Show the Message center'}
      onClick={() => setOpen(!open)}
    >
      <PanelRight className="sidebar-nav-icon" />
      {shown > 0 && <span className="sidebar-nav-badge">{shown}</span>}
    </button>
  )
}
