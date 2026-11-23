'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  CornerLeftUp,
  Search,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  PanelRightOpen,
  PanelRightClose,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import type { TraceSession, TraceTurn } from '@/types/trace'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { describeSessionCost, formatSessionCost } from '@/lib/session-cost'
import { cn } from '@/lib/utils'
import { profileColorStyle } from '@/lib/profiles/profile-color'
import { useProfileNames } from '@/lib/profiles/use-profile-names'
import { SessionIdCopyButton } from '@/components/ui/session-id-copy-button'
import { ReplaySearchBar } from './replay-search-bar'
import { TurnCard } from './turn-card'
import { Spine } from './spine'
import { Inspector } from './inspector'
import { extractModel, formatTurnTokens } from './replay-format'
import { useReplayStore } from '@/stores/replay-store'

interface TraceThreadProps {
  session: TraceSession | null
  turns: TraceTurn[]
  sessionId: string
  onBackToSessions: () => void
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  totalTurns?: number
  /** Extra buttons in the header, before the inspector toggle (the terminal toggle). */
  headerActions?: React.ReactNode
  /** When set, it takes the place of the search bar and the turn list (the live terminal). */
  terminal?: React.ReactNode
  /** A panel right of the turn list or the terminal, below the header (the side column: shell and notes). */
  side?: React.ReactNode
}

const VIRTUALIZATION_THRESHOLD = 30

/**
 * WHAT: the status pill of the replay header: label, colour token and pulse flag.
 * WHY: the header always says what state the session is in, so a session that
 * neither runs nor failed shows "Idle" instead of no pill. Compaction is not a
 * status: a compacted session shows a separate "Compacted" chip, so a long
 * running session still reads "Live". Returns null only while there is no
 * session yet.
 */
export function deriveDisplayStatus(session: TraceSession | null): { label: string; color: string; pulse: boolean } | null {
  if (!session) return null
  if (session.status === 'active') return { label: 'Live', color: 'var(--status-success)', pulse: true }
  if (session.status === 'error') return { label: 'Error', color: 'var(--destructive)', pulse: false }
  if (session.status === 'aborted') return { label: 'Aborted', color: 'var(--destructive)', pulse: false }
  return { label: 'Idle', color: 'var(--muted-foreground)', pulse: false }
}

/**
 * Turns sorted newest first (highest turn number on top).
 * WHY: the replay reads like a live feed: your last prompt is on top and older
 * turns follow as you scroll down. Each turn still reads top-down (your
 * message, Claude's work, its reply). Sorting here keeps that order whatever
 * order the pages arrived in (live updates append new turns at the end).
 */
export function newestFirst(turns: TraceTurn[]): TraceTurn[] {
  return [...turns].sort((a, b) => b.index - a.index)
}

export function TraceThread({
  session,
  turns: loadedTurns,
  sessionId,
  onBackToSessions,
  hasMore,
  loadingMore,
  onLoadMore,
  totalTurns,
  headerActions,
  terminal,
  side,
}: TraceThreadProps) {
  const turns = useMemo(() => newestFirst(loadedTurns), [loadedTurns])
  // null until the user picks or scrolls: then the top (newest) turn is focused.
  const [picked, setFocused] = useState<number | null>(null)
  const focused = picked ?? turns[0]?.index ?? 0
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const searchMatches = useReplayStore((s) => s.searchMatches)
  const currentMatchIndex = useReplayStore((s) => s.currentMatchIndex)
  const setCurrentMatchIndex = useReplayStore((s) => s.setCurrentMatchIndex)
  const scrollRef = useRef<HTMLDivElement>(null)
  const isProgrammaticScroll = useRef(false)
  const skipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const loadedTotal = turns.length
  const totalAvailable = totalTurns ?? loadedTotal
  const totalLabel = totalAvailable > loadedTotal ? `${loadedTotal}/${totalAvailable}` : String(totalAvailable)

  const isVirtual = turns.length > VIRTUALIZATION_THRESHOLD || hasMore

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual owns its scroll subscription.
  const rowVirtualizer = useVirtualizer({
    count: isVirtual ? turns.length + (hasMore ? 1 : 0) : turns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 260,
    // Keyed by turn id: a live turn added on top must not reuse the sizes of
    // the rows below it.
    getItemKey: (index) => turns[index]?.id ?? 'load-more',
    overscan: 4,
    enabled: isVirtual,
  })

  useEffect(() => {
    rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false
  }, [rowVirtualizer])

  const virtualItems = rowVirtualizer.getVirtualItems()
  const lastVirtualIndex = virtualItems.length > 0
    ? virtualItems[virtualItems.length - 1].index
    : null

  useEffect(() => {
    if (!isVirtual || !hasMore || loadingMore || lastVirtualIndex == null) return
    if (lastVirtualIndex >= turns.length - 1) {
      onLoadMore()
    }
  }, [turns.length, hasMore, isVirtual, lastVirtualIndex, loadingMore, onLoadMore])

  const scrollToTurn = useCallback((idx: number) => {
    const container = scrollRef.current
    if (!container) return
    const turnIndex = turns.findIndex((turn) => turn.index === idx)
    if (isVirtual && turnIndex !== -1) {
      rowVirtualizer.scrollToIndex(turnIndex, { align: 'start' })
      return
    }
    // Scroll to the turn card itself, so its head row (number, meta, time) stays in view.
    const el = container.querySelector<HTMLElement>(`[data-turn="${idx}"]`)
    if (!el) return
    const containerRect = container.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    container.scrollTo({
      top: elRect.top - containerRect.top + container.scrollTop,
      behavior: 'smooth',
    })
  }, [turns, isVirtual, rowVirtualizer])

  const focus = useCallback(
    (idx: number) => {
      isProgrammaticScroll.current = true
      clearTimeout(skipTimer.current)
      skipTimer.current = setTimeout(() => { isProgrammaticScroll.current = false }, 800)
      setFocused(idx)
      scrollToTurn(idx)
    },
    [scrollToTurn]
  )

  const moveFocus = useCallback(
    (delta: number) => {
      if (turns.length === 0) return
      const currentPosition = Math.max(0, turns.findIndex((turn) => turn.index === focused))
      const nextPosition = Math.max(0, Math.min(currentPosition + delta, turns.length - 1))
      const nextTurn = turns[nextPosition]
      if (nextTurn) focus(nextTurn.index)
    },
    [focused, focus, turns],
  )

  useEffect(() => () => clearTimeout(skipTimer.current), [])

  // Scroll to matching turn when currentMatchIndex changes
  useEffect(() => {
    if (!searchMatches.length || currentMatchIndex === 0) return
    const match = searchMatches[currentMatchIndex - 1]
    if (!match) return
    const turn = turns.find((t) => t.id === match.turnId)
    if (turn) focus(turn.index)
  }, [currentMatchIndex, searchMatches, turns, focus])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'j') { e.preventDefault(); moveFocus(1) }
      if (e.key === 'k') { e.preventDefault(); moveFocus(-1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moveFocus])

  // Track which turn is in view while user scrolls manually
  useEffect(() => {
    const container = scrollRef.current
    if (!container) return
    const onScroll = () => {
      if (isProgrammaticScroll.current) return
      const turnEls = container.querySelectorAll<HTMLElement>('[data-turn]')
      const containerTop = container.getBoundingClientRect().top
      let best: { idx: number; top: number } | null = null
      for (const el of turnEls) {
        const top = el.getBoundingClientRect().top - containerTop
        if (top <= 60 && (best === null || top > best.top)) {
          best = { idx: Number(el.dataset.turn), top }
        }
      }
      if (best !== null && !isNaN(best.idx)) setFocused(best.idx)
    }
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => container.removeEventListener('scroll', onScroll)
  }, [])

  const displayStatus = deriveDisplayStatus(session)
  const model = session?.model || extractModel(turns)
  const focusedTurn = turns.find((turn) => turn.index === focused) ?? turns[0] ?? null
  // The turn number, not the list position: the list runs newest first.
  const focusedLabel = focusedTurn ? focusedTurn.index + 1 : 0

  const totalInput = session?.inputTokens ?? session?.metrics.inputTokens ?? 0
  const totalOutput = session?.outputTokens ?? session?.metrics.outputTokens ?? 0
  const cacheRead = session?.metrics.cacheReadTokens ?? 0
  const cacheWrite = session?.metrics.cacheWriteTokens ?? 0
  const cost = session?.estimatedCost != null ? formatSessionCost(session) : null

  // Parent session back-link
  const { href, definition } = useAgentTool()
  const router = useRouter()
  const parentSessionId = session?.parentSessionId
  const parentHref = parentSessionId ? href(`/sessions/${parentSessionId}`) : null
  const resolvedSessionId = session?.id ?? sessionId
  const visibleSessionId = session?.sourceSessionId ?? resolvedSessionId
  // The top row in the session's profile color, as its icon in the left bar.
  const profileStyle = profileColorStyle(session?.profile, useProfileNames())

  return (
    <div className="trace-thread">
      <header className={cn('trace-thread-head', profileStyle && 'has-profile')} style={profileStyle}>
        <button className="btn trace-thread-back" onClick={onBackToSessions}>
          {'‹'} Sessions
        </button>
        <div className="trace-thread-title-block">
          <h1 className="trace-thread-title">{session?.displayTitle || session?.name || visibleSessionId || '—'}</h1>
          <div className="trace-thread-sub">
            <SessionIdCopyButton
              sessionId={resolvedSessionId}
              displaySessionId={visibleSessionId}
              copySessionId={visibleSessionId}
              displayMode="head8"
              iconPlacement="end"
              className="chip is-mono trace-thread-id"
            />
            <span className="mono trace-thread-path" title={session?.project}>{session?.project || '—'}</span>
            {model && <span className="mono trace-thread-model">{model}</span>}
            {parentHref && (
              <button
                onClick={(e) => { e.stopPropagation(); router.push(parentHref) }}
                className="trace-thread-spawned"
                title={`Parent session: ${parentSessionId}`}
              >
                <CornerLeftUp className="trace-thread-spawned-icon" />
                Spawned
              </button>
            )}
          </div>
        </div>
        <div className="trace-thread-stats">
          <div className="trace-thread-stat">
            <span className="trace-thread-stat-label">Turns</span>
            <span className="trace-thread-stat-value num">{totalLabel}</span>
          </div>
          <div className="trace-thread-stat">
            <span className="trace-thread-stat-label">In</span>
            <span className="trace-thread-stat-value num">{formatTurnTokens(totalInput)}</span>
          </div>
          <div className="trace-thread-stat">
            <span className="trace-thread-stat-label">Out</span>
            <span className="trace-thread-stat-value num">{formatTurnTokens(totalOutput)}</span>
          </div>
          <div
            className="trace-thread-stat"
            title={`Cache tokens: ${cacheRead.toLocaleString('en-US')} read (earlier context reused), ${cacheWrite.toLocaleString('en-US')} written (stored for later turns).`}
          >
            <span className="trace-thread-stat-label">Cache</span>
            <span className="trace-thread-stat-value num">{formatTurnTokens(cacheRead)} / {formatTurnTokens(cacheWrite)}</span>
          </div>
          {cost && session && (
            <div className="trace-thread-stat" title={describeSessionCost(session)}>
              <span className="trace-thread-stat-label">Cost</span>
              <span className="trace-thread-stat-value num is-accent">{cost}</span>
            </div>
          )}
        </div>
        {displayStatus && (
          <span
            className={cn('status-pill', displayStatus.pulse && 'is-pulsing')}
            style={{ '--c': displayStatus.color } as React.CSSProperties}
          >
            {displayStatus.label}
          </span>
        )}
        {session?.metrics.isTruncated && (
          <span className="chip trace-thread-compacted" title={`${definition.label} compacted this session: earlier turns were summarized to free context.`}>
            Compacted
          </span>
        )}
        {headerActions}
        {/* The inspector shows the focused replay turn; the terminal has no turns. */}
        {!terminal && (
          <button
            className="icon-btn"
            title="Inspector"
            onClick={() => setInspectorOpen((o) => !o)}
          >
            {inspectorOpen ? <PanelRightClose /> : <PanelRightOpen />}
          </button>
        )}
      </header>

      {/* One fixed tree, so opening the side panel does not remount the terminal. */}
      <div className="trace-thread-body">
      <div className="trace-thread-main">
      {terminal ?? (<>
      <div className="trace-thread-bar">
        <ReplaySearchBar turns={turns} />
        <div className="trace-thread-steps">
          <button
            className="icon-btn"
            onClick={() => {
              if (searchMatches.length > 0) {
                setCurrentMatchIndex(currentMatchIndex < searchMatches.length ? currentMatchIndex + 1 : 1)
              } else {
                document.querySelector<HTMLInputElement>('.replay-search-input')?.focus()
              }
            }}
            title="Search (Enter for next match)"
          >
            <Search />
          </button>
          {searchMatches.length > 0 && (
            <>
              <button
                className="icon-btn"
                onClick={() => setCurrentMatchIndex(currentMatchIndex > 1 ? currentMatchIndex - 1 : searchMatches.length)}
                title="Prev match (Shift+Enter)"
              >
                <ChevronUp />
              </button>
              <button
                className="icon-btn"
                onClick={() => setCurrentMatchIndex(currentMatchIndex < searchMatches.length ? currentMatchIndex + 1 : 1)}
                title="Next match (Enter)"
              >
                <ChevronDown />
              </button>
            </>
          )}
        </div>
        <div className="trace-thread-nav">
          {/* Left lowers the turn number (older, further down), right raises it (newer, further up). */}
          <button className="icon-btn" onClick={() => moveFocus(1)} disabled={loadedTotal === 0} title="Older turn (j)">
            <ChevronLeft />
          </button>
          <span className="trace-thread-pos num">
            {String(focusedLabel).padStart(2, '0')} <span className="trace-thread-pos-of">of</span> {totalAvailable}
          </span>
          <button className="icon-btn" onClick={() => moveFocus(-1)} disabled={loadedTotal === 0} title="Newer turn (k)">
            <ChevronRight />
          </button>
          <span className="trace-thread-hint mono">j / k {'·'} /</span>
        </div>
      </div>

      <div className={cn('trace-thread-grid', inspectorOpen && 'has-inspector')}>
        <Spine turns={turns} focused={focused} onPick={focus} />

        <main className="trace-thread-turns" ref={scrollRef}>
          <div className="trace-thread-turns-pad">
            {turns.length === 0 && !hasMore ? (
              <div className="trace-thread-end">No turns</div>
            ) : isVirtual ? (
              <div
                className="trace-thread-virtual-space"
                style={{ '--space-height': `${rowVirtualizer.getTotalSize()}px` } as React.CSSProperties}
              >
                {virtualItems.map((virtualItem) => {
                  const turn = turns[virtualItem.index]
                  if (!turn) {
                    return (
                      <div
                        key="load-more"
                        ref={rowVirtualizer.measureElement}
                        data-index={virtualItem.index}
                        className="trace-thread-virtual-row trace-thread-load-row"
                        style={{ '--row-y': `${virtualItem.start}px` } as React.CSSProperties}
                      >
                        <button
                          type="button"
                          className="btn"
                          onClick={onLoadMore}
                          disabled={loadingMore}
                        >
                          {loadingMore ? 'Loading…' : 'Load more'}
                        </button>
                      </div>
                    )
                  }

                  return (
                    <div
                      key={turn.id}
                      ref={rowVirtualizer.measureElement}
                      data-index={virtualItem.index}
                      className="trace-thread-virtual-row"
                      style={{ '--row-y': `${virtualItem.start}px` } as React.CSSProperties}
                    >
                      <TurnCard
                        variant="thread"
                        turn={turn}
                        focused={focused === turn.index}
                        onFocus={() => setFocused(turn.index)}
                        projectPath={session?.cwd ?? session?.project}
                      />
                    </div>
                  )
                })}
              </div>
            ) : (
              turns.map((t) => (
                <TurnCard
                  key={t.id}
                  variant="thread"
                  turn={t}
                  focused={focused === t.index}
                  onFocus={() => setFocused(t.index)}
                  projectPath={session?.cwd ?? session?.project}
                />
              ))
            )}
            {!hasMore && turns.length > 0 && (
              <div className="trace-thread-end">Start of session</div>
            )}
          </div>
        </main>

        {inspectorOpen && (
          <Inspector turn={focusedTurn} session={session} onClose={() => setInspectorOpen(false)} />
        )}
      </div>
      </>)}
      </div>
      {side}
      </div>
    </div>
  )
}
