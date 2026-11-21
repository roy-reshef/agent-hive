'use client'

import { useState, useCallback, useMemo } from 'react'
import { ChevronDown, ChevronRight, Copy, Check } from 'lucide-react'
import type { TraceToolCall } from '@/types/trace'
import { cn, relPath } from '@/lib/utils'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import type { ToolDisplay } from './tool-formatters'
import { categoryStyle } from './category-style'

function DiffContent({ content }: { content: string }) {
  return (
    <pre className="activity-row-pre tool-block-diff">
      {content.split('\n').map((line, i) => {
        const isAdd = line.startsWith('+') && !line.startsWith('+++')
        const isDel = line.startsWith('-') && !line.startsWith('---')
        const isHdr = line.startsWith('@@') || line.startsWith('***') || line.startsWith('file:')
        return (
          <span
            key={i}
            className={cn('tool-block-diff-line', isAdd ? 'is-add' : isDel ? 'is-del' : isHdr && 'is-hdr')}
          >
            {line || ' '}
          </span>
        )
      })}
    </pre>
  )
}

function isDiffKind(display: ToolDisplay): boolean {
  return display.kind === 'claude-edit' || display.kind === 'claude-multiedit'
}

interface ToolBlockProps {
  tool: TraceToolCall
  projectPath?: string
}

function extractFilePath(tool: TraceToolCall, displayFilePath?: string): string {
  if (displayFilePath) return displayFilePath
  try {
    const p = JSON.parse(tool.inputJson)
    return p.file_path || p.path || ''
  } catch {
    return ''
  }
}

/**
 * WHAT: the shell command of a tool call (its `command` input), or '' when it has none.
 * WHY: a Bash call has no file path, so its row shows the command next to the kind
 * pill instead; the user then reads what ran without opening the row.
 */
export function extractCommand(tool: TraceToolCall): string {
  try {
    const p = JSON.parse(tool.inputJson)
    return typeof p?.command === 'string' ? p.command : ''
  } catch {
    return ''
  }
}

export function ToolBlock({ tool, projectPath }: ToolBlockProps) {
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const [inputCollapsed, setInputCollapsed] = useState(true)

  // The provider formats its own tool inputs (Claude: Edit, MultiEdit, Write).
  const { formatToolDisplay } = useAgentTool().definition.ui.replay
  const display = useMemo(() => formatToolDisplay(tool), [formatToolDisplay, tool])
  const lineCount = display.content.split('\n').length
  const isLongInput = lineCount > 10

  const kindMeta = categoryStyle(tool.category)
  const rawFilePath = extractFilePath(tool, 'filePath' in display ? display.filePath : undefined)
  const filePath = relPath(rawFilePath, projectPath)
  const command = filePath ? '' : extractCommand(tool)
  const toolName = tool.displayName || tool.name
  // The pill already names the kind; repeat the tool name only when it adds something (Write under Edit).
  const showName = toolName.toLowerCase() !== kindMeta.label.toLowerCase()
  const durationText = tool.durationMs != null
    ? (tool.durationMs < 1000 ? `${tool.durationMs}ms` : `${(tool.durationMs / 1000).toFixed(1)}s`)
    : ''
  const dotColor =
    tool.status === 'success' ? 'var(--status-success)' :
    tool.status === 'error' ? 'var(--destructive)' :
    'var(--status-warning)'

  const handleCopy = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation()
    await navigator.clipboard.writeText(display.copyText)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }, [display])

  return (
    <div className={cn('activity-row', tool.status === 'error' && 'is-error')}>
      {/* Header — div[role=button] to avoid nesting <button> inside <button> (EL-001) */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((prev) => !prev)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded((prev) => !prev) } }}
        className="activity-row-head"
      >
        <span className="activity-row-kind" style={{ '--c': kindMeta.color } as React.CSSProperties}>
          {kindMeta.label}
        </span>
        {showName && <span className="activity-row-name">{toolName}</span>}
        <span className="activity-row-target mono" title={rawFilePath || command}>{filePath || command}</span>
        <span className="activity-row-time num">{durationText}</span>
        <span
          className={cn('dot activity-row-dot', tool.status === 'pending' && 'is-pending')}
          style={{ '--c': dotColor } as React.CSSProperties}
        />
        <button
          onClick={handleCopy}
          className="tool-block-copy"
          title={copied ? 'Copied!' : 'Copy'}
        >
          {copied
            ? <Check className="tool-block-copy-icon is-copied" />
            : <Copy className="tool-block-copy-icon" />}
        </button>
        <span className="activity-row-chev">
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </span>
      </div>

      {expanded && (
        <div className="activity-row-body">
          {tool.inputJson && (
            <div>
              <div className="activity-row-label">
                Input
                {isLongInput && (
                  <button
                    onClick={(e) => { e.stopPropagation(); setInputCollapsed((p) => !p) }}
                    className="tool-block-toggle"
                  >
                    {inputCollapsed ? 'Expand' : 'Collapse'}
                  </button>
                )}
              </div>
              {isDiffKind(display) ? (
                <div className={cn(isLongInput && inputCollapsed && 'tool-block-diff-collapsed')}>
                  <DiffContent content={display.content} />
                </div>
              ) : (
                <pre className={cn('activity-row-pre', isLongInput && inputCollapsed && 'tool-block-input-collapsed')}>
                  {display.content}
                </pre>
              )}
            </div>
          )}

          {tool.resultEvents.length > 0 && (
            <div>
              <div className="activity-row-label">Result</div>
              {tool.resultEvents.map((event, i) => (
                <pre key={i} className={cn('activity-row-pre', i < tool.resultEvents.length - 1 && 'tool-block-result-spaced')}>
                  {event.timestamp && (
                    <span className="tool-block-result-time">
                      {new Date(event.timestamp).toLocaleTimeString()}
                    </span>
                  )}
                  {event.content}
                </pre>
              ))}
            </div>
          )}

          {tool.error && (
            <pre className="activity-row-pre is-error">{tool.error}</pre>
          )}
        </div>
      )}
    </div>
  )
}
