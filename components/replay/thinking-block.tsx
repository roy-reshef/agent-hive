'use client'

import { useState } from 'react'
import { Brain, ChevronDown, ChevronRight } from 'lucide-react'
import type { TraceThinkingBlock } from '@/types/trace'
import { MarkdownContent } from './markdown-content'

interface ThinkingBlockProps {
  thinking: TraceThinkingBlock
}

export function ThinkingBlock({ thinking }: ThinkingBlockProps) {
  const [expanded, setExpanded] = useState(false) // default collapsed

  return (
    <div className="event-block is-thinking">
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className="event-block-head"
      >
        <span className="event-block-kind">
          <Brain />
          Thinking
        </span>
        {thinking.isRedacted ? (
          <span className="thinking-block-redacted">(redacted)</span>
        ) : (
          <span className="event-block-preview">
            {thinking.content.slice(0, 60)}...
          </span>
        )}
        {expanded ? <ChevronDown className="event-block-chevron" /> : <ChevronRight className="event-block-chevron" />}
      </button>

      {expanded && (
        <div className="event-block-body">
          {thinking.isRedacted ? (
            <div className="thinking-block-redacted-note">
              Thinking content was redacted in the source log.
            </div>
          ) : (
            <MarkdownContent
              content={thinking.content}
              className="event-block-content"
            />
          )}
        </div>
      )}
    </div>
  )
}
