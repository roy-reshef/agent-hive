'use client'

import { useState } from 'react'
import { Terminal, Info, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react'
import type { InjectedPart } from '@/lib/replay/parse-user-message'
import { cn } from '@/lib/utils'
import { MarkdownContent } from './markdown-content'

interface TagMeta {
  label: string
  icon: React.ReactNode
  /** Extra class on the block that sets its accent colour (see styles/replay.css). */
  tone: string
}

/**
 * WHAT: a tag name such as `local-command-stdout` as a sentence-case label, "Local command stdout".
 * WHY: injected blocks show their tag as a label, and every label in the app is sentence case.
 */
export function sentenceCaseTag(tagName: string): string {
  const words = tagName.replace(/[-_]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function getTagMeta(tagName: string): TagMeta {
  const key = tagName.toLowerCase().replace(/-/g, '_')

  if (key === 'system_reminder') {
    return { label: 'System reminder', icon: <Terminal />, tone: 'is-warning' }
  }
  if (key === 'local_command_caveat') {
    return { label: 'Caveat', icon: <AlertTriangle />, tone: 'is-warning' }
  }
  if (key === 'local_command_stdout' || key.startsWith('command_')) {
    return { label: sentenceCaseTag(tagName), icon: <Terminal />, tone: '' }
  }
  return { label: sentenceCaseTag(tagName), icon: <Info />, tone: '' }
}

export function InjectedContextBlock({ part }: { part: InjectedPart }) {
  const [expanded, setExpanded] = useState(false)
  const { label, icon, tone } = getTagMeta(part.tagName)
  const preview = part.content.replace(/\n+/g, ' ').slice(0, 80)
  const hasMore = part.content.length > 80 || part.content.includes('\n')

  return (
    <div className={cn('event-block', tone)}>
      <button
        onClick={() => setExpanded((p) => !p)}
        className="event-block-head"
      >
        <span className="event-block-kind">
          {icon}
          {label}
        </span>
        {!expanded && (
          <span className="event-block-preview mono">
            {preview}{hasMore ? '…' : ''}
          </span>
        )}
        {expanded
          ? <ChevronDown className="event-block-chevron" />
          : <ChevronRight className="event-block-chevron" />
        }
      </button>

      {expanded && (
        <div className="event-block-body">
          <MarkdownContent
            content={part.content}
            className="event-block-content"
          />
        </div>
      )}
    </div>
  )
}
