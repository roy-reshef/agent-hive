'use client'

import { X } from 'lucide-react'
import type { TraceSession, TraceTurn, TraceActivity } from '@/types/trace'
import { categoryStyle } from './category-style'
import { extractModel, formatTime, formatTurnDuration, formatTurnTokens } from './replay-format'

/**
 * The inspector right of the replay: times, tokens and activities of the
 * focused turn, and the session's model.
 */
export function Inspector({
  turn,
  session,
  onClose,
}: {
  turn: TraceTurn | null
  session: TraceSession | null
  onClose: () => void
}) {
  if (!turn) return null

  const tokenIn = turn.tokenUsage?.inputTokens ?? 0
  const tokenOut = turn.tokenUsage?.outputTokens ?? 0

  const visibleActivities = turn.activities.filter(
    (a) => a.type === 'tool_call' || a.type === 'skill_use' || a.type === 'subagent_link'
  )

  function inspectorActivityMeta(act: TraceActivity) {
    if (act.type === 'tool_call') {
      const color = categoryStyle(act.category).color
      let path = ''
      try { const p = JSON.parse(act.inputJson); path = p.file_path || p.path || '' } catch { /* ignore */ }
      return { name: act.displayName || act.name, path, color }
    }
    if (act.type === 'skill_use') return { name: act.displayName || act.name, path: '', color: 'var(--cat-amber)' }
    if (act.type === 'subagent_link') return { name: 'Subagent', path: act.subagentSessionId, color: 'var(--cat-orchid)' }
    return { name: '', path: '', color: 'var(--muted-foreground)' }
  }

  return (
    <aside className="card trace-inspector">
      <div className="card-head">
        Inspect turn {String(turn.index + 1).padStart(2, '0')}
        <button className="icon-btn trace-inspector-close" onClick={onClose} title="Close inspector">
          <X />
        </button>
      </div>

      <div className="trace-inspector-stats">
        <div className="trace-inspector-stat is-wide">
          <span className="trace-inspector-label">Time</span>
          <span className="trace-inspector-value num">{formatTime(turn.startedAt)}</span>
        </div>
        <div className="trace-inspector-stat">
          <span className="trace-inspector-label">Duration</span>
          <span className="trace-inspector-value num">{formatTurnDuration(turn.durationMs)}</span>
        </div>
        <div className="trace-inspector-stat">
          <span className="trace-inspector-label">In</span>
          <span className="trace-inspector-value num">{formatTurnTokens(tokenIn)}{'\u2191'}</span>
        </div>
        <div className="trace-inspector-stat">
          <span className="trace-inspector-label">Out</span>
          <span className="trace-inspector-value num">{formatTurnTokens(tokenOut)}{'\u2193'}</span>
        </div>
      </div>

      <section className="trace-inspector-section">
        <div className="trace-inspector-heading">
          Activity
          <span className="chip num">{visibleActivities.length}</span>
        </div>
        <div className="trace-inspector-list">
          {visibleActivities.length === 0 ? (
            <div className="trace-inspector-empty">No tools called</div>
          ) : (
            visibleActivities.map((act, i) => {
              const { name, path, color } = inspectorActivityMeta(act)
              return (
                <div key={i} className="trace-inspector-act">
                  <span className="dot" style={{ '--c': color } as React.CSSProperties} />
                  <span className="trace-inspector-act-name">{name}</span>
                  <span className="mono trace-inspector-act-path" title={path}>{path}</span>
                </div>
              )
            })
          )}
        </div>
      </section>

      <section className="trace-inspector-section">
        <div className="trace-inspector-heading">Context</div>
        <dl className="trace-inspector-kv">
          <dt>Model</dt>
          <dd className="mono">{session?.model || extractModel(session?.turns || []) || '\u2014'}</dd>
          <dt>Project</dt>
          <dd className="mono">{session?.project || '\u2014'}</dd>
          <dt>Branch</dt>
          <dd className="mono">{session?.gitBranch || '\u2014'}</dd>
          <dt>CWD</dt>
          <dd className="mono">{session?.cwd || '\u2014'}</dd>
        </dl>
      </section>
    </aside>
  )
}
