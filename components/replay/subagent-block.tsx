'use client'

import { useState, useCallback } from 'react'
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useAgentTool, useSessionTurns } from '@/lib/agent-tools/client-hooks'
import type { TraceSubagentLink } from '@/types/trace'
import { TurnCard } from './turn-card'
import { getTurnKey } from './key-utils'

interface SubagentBlockProps {
  subagent: TraceSubagentLink
  parentTurnIndex: number
  depth?: number
}

const MAX_DEPTH = 2

export function SubagentBlock({ subagent, depth = 0 }: SubagentBlockProps) {
  const [expanded, setExpanded] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const { toolId, href } = useAgentTool()
  const router = useRouter()

  const { turns: childTurns, loading, error } = useSessionTurns(
    toolId,
    loaded ? subagent.subagentSessionId : null,
    { limit: 20 },
  )

  const loadError = loaded ? error : null

  const handleLoad = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setLoaded(true)
  }, [])

  const handleRetry = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setLoaded(false)
    window.setTimeout(() => setLoaded(true), 0)
  }, [])

  const handleOpenFull = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    router.push(href(`/sessions/${subagent.subagentSessionId}`))
  }, [subagent.subagentSessionId, href, router])

  const shortId = subagent.subagentSessionId.slice(-12)
  const durationText = subagent.durationMs != null
    ? (subagent.durationMs < 1000 ? `${subagent.durationMs}ms` : `${(subagent.durationMs / 1000).toFixed(1)}s`)
    : ''

  return (
    <div className="activity-row">
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className="activity-row-head"
      >
        <span className="activity-row-kind is-agent">Agent</span>
        <span className="activity-row-name">Subagent</span>
        <span className="activity-row-target mono" title={subagent.subagentSessionId}>{shortId}</span>
        <span className="activity-row-time num">{durationText}</span>
        <span className="dot activity-row-dot is-agent" />
        <span className="activity-row-chev">
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </span>
      </button>

      {expanded && (
        <div className="activity-row-body">
          {depth >= MAX_DEPTH ? (
            <div className="subagent-block-note">
              Max nesting depth reached
            </div>
          ) : !loaded ? (
            <button
              onClick={handleLoad}
              className="btn subagent-block-load"
            >
              Load subagent
            </button>
          ) : loading ? (
            <div className="subagent-block-loading">
              <div className="subagent-block-spinner" />
            </div>
          ) : loadError ? (
            <div className="subagent-block-error">
              <div className="subagent-block-error-title">Error</div>
              <div className="subagent-block-error-text">Could not load subagent turns.</div>
              <div className="subagent-block-error-actions">
                <button onClick={handleRetry} className="btn">Retry</button>
                <button onClick={() => setLoaded(false)} className="btn">Dismiss</button>
              </div>
            </div>
          ) : (
            <div className="subagent-block-children">
              {childTurns.slice(0, 5).map((turn, index) => (
                <TurnCard key={getTurnKey(turn, index)} turn={turn} />
              ))}
              <button
                onClick={handleOpenFull}
                className="btn subagent-block-open"
              >
                Open full session <ExternalLink />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
