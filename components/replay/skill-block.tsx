'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { TraceSkillUse } from '@/types/trace'
import { cn } from '@/lib/utils'

interface SkillBlockProps {
  skill: TraceSkillUse
}

export function SkillBlock({ skill }: SkillBlockProps) {
  const [expanded, setExpanded] = useState(false)

  const dotColor = skill.status === 'success' ? 'var(--status-success)' : 'var(--destructive)'
  const durationText = skill.durationMs != null
    ? (skill.durationMs < 1000 ? `${skill.durationMs}ms` : `${(skill.durationMs / 1000).toFixed(1)}s`)
    : ''
  const summary = skill.inputSummary.length > 60
    ? skill.inputSummary.slice(0, 60) + '…'
    : skill.inputSummary

  return (
    <div className={cn('activity-row', skill.status === 'error' && 'is-error')}>
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className="activity-row-head"
      >
        <span className="activity-row-kind is-skill">Skill</span>
        <span className="activity-row-name">{skill.displayName || skill.name}</span>
        <span className="activity-row-target mono">{summary}</span>
        <span className="activity-row-time num">{durationText}</span>
        <span
          className="dot activity-row-dot"
          style={{ '--c': dotColor } as React.CSSProperties}
        />
        <span className="activity-row-chev">
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </span>
      </button>

      {expanded && (
        <div className="activity-row-body">
          <div>
            <div className="activity-row-label">Input</div>
            <pre className="activity-row-pre">{skill.inputSummary}</pre>
          </div>
          {skill.result && (
            <div>
              <div className="activity-row-label">Result</div>
              <pre className="activity-row-pre">{skill.result}</pre>
            </div>
          )}
          {skill.error && (
            <pre className="activity-row-pre is-error">{skill.error}</pre>
          )}
        </div>
      )}
    </div>
  )
}
