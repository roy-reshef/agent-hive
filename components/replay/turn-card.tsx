'use client'

import { useState, useCallback, useRef } from 'react'
import { Wrench, Sparkles, Bot, ChevronDown, ChevronRight, Copy, Check } from 'lucide-react'
import type { TraceTurn, TraceActivity, TraceMessage } from '@/types/trace'
import { useReplayStore } from '@/stores/replay-store'
import { cn } from '@/lib/utils'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { CopyButton } from '@/components/ui/copy-button'
import { ToolBlock } from './tool-block'
import { SkillBlock } from './skill-block'
import { SubagentBlock } from './subagent-block'
import { ThinkingBlock } from './thinking-block'
import { SystemEventBlock } from './system-event-block'
import { getActivityKey, getMessageKey } from './key-utils'
import { MarkdownContent } from './markdown-content'
import { InjectedContextBlock } from './injected-context-block'
import { parseUserMessage, getCleanPreview } from '@/lib/replay/parse-user-message'
import { formatTime, formatTurnDuration, formatTurnTokens } from './replay-format'

/**
 * Props of the one turn card. `nested` (the default): a collapsible card of a
 * subagent's turn inside SubagentBlock. `thread`: a turn of the main replay,
 * always open, with focus and the project path for relative file paths.
 */
type TurnCardProps =
  | { variant?: 'nested'; turn: TraceTurn }
  | { variant: 'thread'; turn: TraceTurn; focused: boolean; onFocus: () => void; projectPath?: string }

/**
 * One turn of a session: your message, the agent's messages and the
 * activities next to the message that produced them.
 *
 * WHY one component with two variants: both cards lay out a turn the same
 * way (shared helpers below); they differ in how much they show at once.
 */
export function TurnCard(props: TurnCardProps) {
  return props.variant === 'thread'
    ? <ThreadTurnCard turn={props.turn} focused={props.focused} onFocus={props.onFocus} projectPath={props.projectPath} />
    : <NestedTurnCard turn={props.turn} />
}

function NestedTurnCard({ turn }: { turn: TraceTurn }) {
  const { definition } = useAgentTool()
  const expandedTurns = useReplayStore((s) => s.expandedTurns)
  const toggleTurn = useReplayStore((s) => s.toggleTurn)
  const isExpanded = expandedTurns.has(turn.id)
  const searchQuery = useReplayStore((s) => s.searchQuery)
  const [copied, setCopied] = useState(false)
  const activityEntries = turn.activities.map((activity, idx) => ({ activity, idx }))
  const activitiesByOrdinal = groupActivityEntriesByOrdinal(activityEntries)
  const messageOrdinals = new Set(turn.assistantMessages.map((message) => message.ordinal))
  const unanchoredActivityEntries = activityEntries.filter(
    ({ activity }) => getActivityMessageOrdinal(activity) == null
  )
  const orphanedAnchoredActivityEntries = activityEntries.filter(({ activity }) => {
    const ordinal = getActivityMessageOrdinal(activity)
    return ordinal != null && !messageOrdinals.has(ordinal)
  })
  const hasVisibleAssistantMessages = turn.assistantMessages.some(shouldRenderAssistantMessage)

  // Count activity types for collapsed badges
  const toolCount = turn.activities.filter((a) => a.type === 'tool_call').length
  const skillCount = turn.activities.filter((a) => a.type === 'skill_use').length
  const subagentCount = turn.activities.filter((a) => a.type === 'subagent_link').length

  const handleCopyTurn = useCallback(async () => {
    let text = `## Turn ${turn.index + 1}\n\n`
    if (turn.userMessage?.content) {
      text += `**User:** ${turn.userMessage.content}\n\n`
    }
    turn.assistantMessages.forEach((m) => {
      if (shouldRenderAssistantMessage(m)) {
        text += `**Assistant:** ${m.content}\n\n`
      }
    })
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }, [turn])

  return (
    <div
      id={`turn-${turn.index}`}
      className={cn('turn-card', isExpanded && 'is-expanded')}
    >
      {/* Collapsed header — always visible */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => toggleTurn(turn.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleTurn(turn.id) } }}
        className="turn-card-header"
      >
        {/* Turn number */}
        <span className="turn-card-num mono">
          {turn.index + 1}
        </span>

        {/* Chevron */}
        {isExpanded ? (
          <ChevronDown className="turn-card-chevron" />
        ) : (
          <ChevronRight className="turn-card-chevron" />
        )}

        {/* User message preview (truncated, 1 line) */}
        <span className="turn-card-preview">
          {turn.userMessage?.content
            ? getCleanPreview(turn.userMessage.content)
            : '(no user input)'}
        </span>

        {/* Activity badges */}
        <div className="turn-card-badges">
          {toolCount > 0 && (
            <span className="chip num turn-card-badge">
              <Wrench className="turn-card-badge-icon" /> {toolCount}
            </span>
          )}
          {skillCount > 0 && (
            <span className="chip num turn-card-badge">
              <Sparkles className="turn-card-badge-icon" /> {skillCount}
            </span>
          )}
          {subagentCount > 0 && (
            <span className="chip num turn-card-badge">
              <Bot className="turn-card-badge-icon" /> {subagentCount}
            </span>
          )}
        </div>

        {/* Copy turn button */}
        <button
          onClick={(e) => { e.stopPropagation(); handleCopyTurn() }}
          className="turn-card-copy"
          title={copied ? 'Copied!' : 'Copy turn'}
        >
          {copied ? <Check className="turn-card-copy-icon is-copied" /> : <Copy className="turn-card-copy-icon" />}
        </button>
      </div>

      {/* Expanded content */}
      {isExpanded && (
        <div className="turn-card-body">
          {/* User message block */}
          {turn.userMessage?.content && (
            <UserMessageBlock
              content={turn.userMessage.content}
              searchQuery={searchQuery}
            />
          )}

          {/* Unanchored activity blocks — system events without a message ordinal */}
          {unanchoredActivityEntries.map(({ activity, idx }) => (
            <ActivityBlock
              key={getActivityKey(activity, idx, turn.index)}
              activity={activity}
              turnIndex={turn.index}
            />
          ))}

          {/* Assistant message(s) */}
          {turn.assistantMessages.length > 0 && (
            <>
              {hasVisibleAssistantMessages && (
                <div className="turn-card-asst-head">
                  <div className="turn-card-role-row">
                    <span className="turn-card-role is-asst">
                      {definition.ui.assistantLabel}
                    </span>
                  </div>
                </div>
              )}
              {turn.assistantMessages.map((msg, index) => {
                const attachedActivities = activitiesByOrdinal.get(msg.ordinal) ?? []
                const showMessage = shouldRenderAssistantMessage(msg)

                return (
                  <div key={getMessageKey(msg, index)} className="turn-card-group">
                    {showMessage && (
                      <div className="copy-button-host turn-card-asst-msg">
                        <MarkdownContent
                          content={msg.content}
                          searchQuery={searchQuery}
                          className="turn-card-msg"
                        />
                        <CopyButton text={msg.content} />
                      </div>
                    )}
                    {attachedActivities.map(({ activity, idx }) => (
                      <ActivityBlock
                        key={getActivityKey(activity, idx, turn.index)}
                        activity={activity}
                        turnIndex={turn.index}
                      />
                    ))}
                  </div>
                )
              })}
              {orphanedAnchoredActivityEntries.map(({ activity, idx }) => (
                <ActivityBlock
                  key={getActivityKey(activity, idx, turn.index)}
                  activity={activity}
                  turnIndex={turn.index}
                />
              ))}
            </>
          )}

          {turn.assistantMessages.length === 0 && orphanedAnchoredActivityEntries.length > 0 && (
            <>
              {orphanedAnchoredActivityEntries.map(({ activity, idx }) => (
                <ActivityBlock
                  key={getActivityKey(activity, idx, turn.index)}
                  activity={activity}
                  turnIndex={turn.index}
                />
              ))}
            </>
          )}

          {/* Turn metadata footer */}
          <div className="turn-card-footer">
            {turn.durationMs != null && (
              <span>{formatNestedDuration(turn.durationMs)}</span>
            )}
            {turn.tokenUsage && (
              <span className="num">
                {turn.tokenUsage.inputTokens}&uarr; / {turn.tokenUsage.outputTokens}&darr; tokens
              </span>
            )}
            {turn.isTruncated && (
              <span className="turn-card-truncated">Truncated</span>
              )}
          </div>
        </div>
      )}
    </div>
  )
}

/** A turn of the main replay (variant `thread`). */
function ThreadTurnCard({
  turn,
  focused,
  onFocus,
  projectPath,
}: {
  turn: TraceTurn
  focused: boolean
  onFocus: () => void
  projectPath?: string
}) {
  const ref = useRef<HTMLElement>(null)
  const { definition } = useAgentTool()
  const searchQuery = useReplayStore((s) => s.searchQuery)
  const userContent = turn.userMessage?.content || ''
  // Plain user text with injected system blocks stripped: what the copy button copies.
  const userCopyText = parseUserMessage(userContent).userText
  const tokenIn = turn.tokenUsage?.inputTokens ?? 0
  const tokenOut = turn.tokenUsage?.outputTokens ?? 0

  const activityEntries: ActivityEntry[] = turn.activities.map((activity, idx) => ({ activity, idx }))
  const activitiesByOrdinal = groupActivityEntriesByOrdinal(activityEntries)
  const messageOrdinals = new Set(turn.assistantMessages.map((m) => m.ordinal))
  const unanchoredActivityEntries = activityEntries.filter(
    ({ activity }) => getActivityMessageOrdinal(activity) == null
  )
  const orphanedAnchoredActivityEntries = activityEntries.filter(({ activity }) => {
    const ordinal = getActivityMessageOrdinal(activity)
    return ordinal != null && !messageOrdinals.has(ordinal)
  })

  return (
    <article
      ref={ref}
      className={cn('card trace-turn', focused && 'is-focused')}
      data-turn={turn.index}
      onClick={onFocus}
    >
      <header className="trace-turn-head">
        <span className="trace-turn-num num">{String(turn.index + 1).padStart(2, '0')}</span>
        <span className="trace-turn-meta num">
          {formatTurnDuration(turn.durationMs)} {'\u00b7'} {formatTurnTokens(tokenIn)}{'\u2191'} / {formatTurnTokens(tokenOut)}{'\u2193'}
        </span>
        <span className="trace-turn-time num">{formatTime(turn.startedAt)}</span>
      </header>

      <div className="trace-turn-message copy-button-host">
        <div className="trace-turn-role-row">
          <span className="trace-turn-role is-user">You</span>
          <CopyButton text={userCopyText} />
        </div>
        <MarkdownContent content={userContent} searchQuery={searchQuery} className="trace-turn-msg" />
      </div>

      {unanchoredActivityEntries.map(({ activity, idx }) => (
        <ActivityBlock
          key={getActivityKey(activity, idx, turn.index)}
          activity={activity}
          turnIndex={turn.index}
          projectPath={projectPath}
        />
      ))}

      {turn.assistantMessages.map((msg, index) => {
        const attachedActivities = activitiesByOrdinal.get(msg.ordinal) ?? []
        const showMessage = shouldRenderAssistantMessage(msg)
        return (
          <div key={getMessageKey(msg, index)} className="trace-turn-group">
            {showMessage && (
              <div className="trace-turn-message is-asst copy-button-host">
                <div className="trace-turn-role-row">
                  <span className="trace-turn-role is-asst">{definition.ui.assistantLabel}</span>
                  <CopyButton text={msg.content} />
                </div>
                <MarkdownContent content={msg.content} searchQuery={searchQuery} className="trace-turn-msg" />
              </div>
            )}
            {attachedActivities.map(({ activity, idx }) => (
              <ActivityBlock
                key={getActivityKey(activity, idx, turn.index)}
                activity={activity}
                turnIndex={turn.index}
                projectPath={projectPath}
              />
            ))}
          </div>
        )
      })}

      {orphanedAnchoredActivityEntries.map(({ activity, idx }) => (
        <ActivityBlock
          key={getActivityKey(activity, idx, turn.index)}
          activity={activity}
          turnIndex={turn.index}
          projectPath={projectPath}
        />
      ))}
    </article>
  )
}

/** Renders the user message, splitting injected XML blocks from real user text */
function UserMessageBlock({ content, searchQuery }: { content: string; searchQuery: string }) {
  const parsed = parseUserMessage(content)
  return (
    <div className="turn-card-user">
      <div className="turn-card-user-main copy-button-host">
        <div className="turn-card-role-row">
          <span className="turn-card-role is-user">
            You
          </span>
          <CopyButton text={parsed.userText} />
        </div>
        {parsed.userText && (
          <MarkdownContent
            content={parsed.userText}
            searchQuery={searchQuery}
            className="turn-card-msg"
          />
        )}
      </div>
      {parsed.injectedParts.map((part, i) => (
        <InjectedContextBlock key={i} part={part} />
      ))}
    </div>
  )
}

/** Discriminated union renderer for activity blocks */
function ActivityBlock({ activity, turnIndex, projectPath }: { activity: TraceActivity; turnIndex: number; projectPath?: string }) {
  switch (activity.type) {
    case 'tool_call':
      return <ToolBlock tool={activity} projectPath={projectPath} />
    case 'skill_use':
      return <SkillBlock skill={activity} />
    case 'subagent_link':
      return <SubagentBlock subagent={activity} parentTurnIndex={turnIndex} />
    case 'thinking':
      return <ThinkingBlock thinking={activity} />
    case 'system':
      return <SystemEventBlock event={activity} />
    default:
      return null
  }
}

type ActivityEntry = {
  activity: TraceActivity
  idx: number
}

function groupActivityEntriesByOrdinal(entries: ActivityEntry[]): Map<number, ActivityEntry[]> {
  const grouped = new Map<number, ActivityEntry[]>()
  for (const entry of entries) {
    const ordinal = getActivityMessageOrdinal(entry.activity)
    if (ordinal == null) continue
    const existing = grouped.get(ordinal) ?? []
    existing.push(entry)
    grouped.set(ordinal, existing)
  }
  return grouped
}

function getActivityMessageOrdinal(activity: TraceActivity): number | undefined {
  if (activity.type === 'tool_call') return activity.messageOrdinal
  if (activity.type === 'subagent_link') return activity.messageOrdinal
  return undefined
}

function shouldRenderAssistantMessage(message: TraceMessage): boolean {
  if (message.role !== 'assistant') return false
  return message.content.trim() !== ''
}

function formatNestedDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`
}
