'use client'

import { useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react'
import type { TraceSystemEvent } from '@/types/trace'

interface SystemEventBlockProps {
  event: TraceSystemEvent
}

export function SystemEventBlock({ event }: SystemEventBlockProps) {
  const [expanded, setExpanded] = useState(false) // default collapsed per TURN-06
  const label = 'System'
  const subtypeLabel = event.subtype
  const preview = event.content.replace(/\n+/g, ' ').slice(0, 80)
  const hasMore = event.content.length > 80 || event.content.includes('\n')

  return (
    <div className="event-block is-system">
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className="event-block-head"
      >
        <span className="event-block-kind">
          <AlertTriangle />
          {label}
        </span>
        <span className="chip is-mono system-event-block-subtype">
          {subtypeLabel}
        </span>
        {!expanded && (
          <span className="event-block-preview mono">
            {preview}{hasMore ? '...' : ''}
          </span>
        )}
        {expanded ? <ChevronDown className="event-block-chevron" /> : <ChevronRight className="event-block-chevron" />}
      </button>

      {expanded && (
        <div className="event-block-body">
          <div className="event-block-content system-event-block-text">
            {event.content}
          </div>
        </div>
      )}
    </div>
  )
}
