'use client'

import type { TraceTurn } from '@/types/trace'
import { cn } from '@/lib/utils'

/**
 * The turn list left of the replay: number, start of the prompt and the
 * activity count of each turn; a click focuses the turn.
 */
export function Spine({ turns, focused, onPick }: { turns: TraceTurn[]; focused: number; onPick: (idx: number) => void }) {
  return (
    <aside className="card trace-spine">
      <div className="card-head">
        Turns
        <span className="card-note num">{turns.length}</span>
      </div>
      <div className="trace-spine-list">
        {turns.map((t) => {
          const counts = t.enrichment?.activityCounts
          const tools = counts?.toolCalls ?? t.activities.filter((a) => a.type === 'tool_call').length
          const skills = counts?.skills ?? t.activities.filter((a) => a.type === 'skill_use').length
          const agents = counts?.subagents ?? t.activities.filter((a) => a.type === 'subagent_link').length
          const userPreview = t.userMessage?.content || ''

          return (
            <button
              key={t.index}
              className={cn('trace-spine-item', focused === t.index && 'is-selected')}
              onClick={() => onPick(t.index)}
            >
              <span className="trace-spine-num mono">{String(t.index + 1).padStart(2, '0')}</span>
              <span className="trace-spine-title">
                {userPreview.slice(0, 32)}
                {userPreview.length > 32 ? '\u2026' : ''}
              </span>
              <span
                className="chip num trace-spine-count"
                title={`${tools} tools, ${skills} skills, ${agents} subagents`}
              >
                {tools + skills + agents}
              </span>
            </button>
          )
        })}
      </div>
    </aside>
  )
}
