'use client'

import { useState, useMemo, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowDown, ArrowUp, Bot, ChevronRight, Search } from 'lucide-react'
import { useToolSessions, useAgentTool, useProfiles } from '@/lib/agent-tools/client-hooks'
import { useProfileStore } from '@/stores/profile-store'
import { shortPath } from '@/lib/utils'
import { describeSessionCost } from '@/lib/session-cost'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { formatTokens } from '@/lib/format'
import { SessionIdCopyButton } from '@/components/ui/session-id-copy-button'
import { TIME_WINDOWS, storedPeriod } from '@/components/ui/time-window-selector'
import type { TimeWindow } from '@/types/overview'
import type { TraceSession } from '@/types/trace'

type RowStatus = 'LIVE' | 'IDLE' | 'ERROR'

/**
 * Label, colour token, pulse flag and legend hint for each derived status.
 * WHY: the status cell is a shared .status-pill; it takes its colour from --c,
 * and only a live session pulses. The legend above the table shows the hint.
 */
const STATUS_META: Record<RowStatus, { label: string; color: string; pulse: boolean; hint: string }> = {
  LIVE: { label: 'Live', color: 'var(--status-success)', pulse: true, hint: 'active in the last 10 min' },
  IDLE: { label: 'Idle', color: 'var(--muted-foreground)', pulse: false, hint: 'no activity for 10 min' },
  ERROR: { label: 'Error', color: 'var(--destructive)', pulse: false, hint: 'failed or aborted' },
}

/** Pause in typing before the search request goes out. */
const SEARCH_DEBOUNCE_MS = 300

/** localStorage key of the sessions list's period. */
export const SESSIONS_PERIOD_STORAGE_KEY = 'agenthive:sessions-period'

/** The sessions list's period; only this page follows it. */
const useSessionsPeriod = storedPeriod(SESSIONS_PERIOD_STORAGE_KEY)

/**
 * Options of the list control: Live, then the periods.
 * WHY no Recent: a period already shows the recent sessions.
 */
const SHOW_OPTIONS: { id: 'live' | TimeWindow; label: string }[] = [{ id: 'live', label: 'Live' }, ...TIME_WINDOWS]

const SORT_QUERY: Record<string, string> = {
  updated: 'updated_at',
  title: 'title',
  project: 'project',
  cost: 'cost',
  turns: 'turns',
  tokens: 'tokens',
  tools: 'activity',
}

/**
 * Row status: Error, Live or Idle.
 * WHY no "Truncated" status: compaction is not a state. A long live session is
 * usually compacted, and it must still read as Live; compaction shows as a
 * separate Compacted chip.
 */
function deriveStatus(s: TraceSession): RowStatus {
  if (s.status === 'error' || s.status === 'aborted') return 'ERROR'
  if (s.status === 'active') return 'LIVE'
  return 'IDLE'
}

/** Short token count for the table and the subline: 950, 309.4K, 1.4M, 1.8B. */
function fmtTok(n: number): string {
  return formatTokens(n, { bigDecimals: 1 })
}

function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return `${ms}ms`
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const mins = Math.floor(seconds / 60)
  if (mins < 60) return `${mins}m`
  return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

function relativeTime(dateStr: string | null | undefined): string {
  if (!dateStr) return '—'
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  return `${Math.floor(days / 30)}mo ago`
}

/** Status pill for a row (Live pulses), plus a Compacted chip when Claude Code compacted the session. */
function StatusCell({ status, compacted }: { status: RowStatus; compacted: boolean }) {
  const meta = STATUS_META[status]
  return (
    <span className="sl-status-cell">
      <span
        className={`status-pill${meta.pulse ? ' is-pulsing' : ''}`}
        style={{ '--c': meta.color } as React.CSSProperties}
      >
        {meta.label}
      </span>
      {compacted && (
        <span className="chip sl-compacted" title="Claude Code compacted this session: earlier turns were summarized to free context.">
          Compacted
        </span>
      )}
    </span>
  )
}

/** Tool-call counter chip, plus a subagent chip when the session spawned subagents. */
function ActivityChips({ tools, subagents }: { tools: number; subagents: number }) {
  return (
    <span className="sl-tools">
      <span className="chip num" title={`${tools} tool calls`}>{tools}</span>
      {subagents > 0 && (
        <span className="chip num sl-subagents" title={`${subagents} subagent calls`}>
          <Bot className="sl-subagents-icon" aria-hidden="true" />
          {subagents}
        </span>
      )}
    </span>
  )
}

/**
 * One-row key to the colours and chips of the table: the status colours, the
 * Compacted chip and the tool and subagent chips. Only the status has colour.
 * WHY: these carry meaning that the column names do not say. The samples use
 * the same classes as the rows, so the key always matches the table.
 */
export function SessionsLegend() {
  return (
    <div className="legend sl-legend" aria-label="Legend">
      {(Object.keys(STATUS_META) as RowStatus[]).map((status) => (
        <span key={status} className="legend-item">
          <span
            className="legend-swatch is-dot"
            style={{ '--c': STATUS_META[status].color } as React.CSSProperties}
          />
          <b>{STATUS_META[status].label}</b> {STATUS_META[status].hint}
        </span>
      ))}
      <span className="legend-item">
        <span className="chip sl-compacted">Compacted</span> earlier turns summarized to free context
      </span>
      <span className="legend-item">
        <span className="chip num">12</span> tool calls
      </span>
      <span className="legend-item">
        <span className="chip num sl-subagents"><Bot className="sl-subagents-icon" aria-hidden="true" />3</span> subagents
      </span>
    </div>
  )
}

function SortHeader({
  col,
  current,
  order,
  onClick,
  className,
  children,
}: {
  col: keyof typeof SORT_QUERY
  current: keyof typeof SORT_QUERY
  order: 'asc' | 'desc'
  onClick: (col: keyof typeof SORT_QUERY) => void
  className?: string
  children: ReactNode
}) {
  const active = current === col
  const Arrow = order === 'desc' ? ArrowDown : ArrowUp
  return (
    <button
      type="button"
      className={`sl-th sl-th-sort${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      onClick={() => onClick(col)}
      title={active ? `Sort ${order === 'desc' ? 'ascending' : 'descending'}` : `Sort by ${String(col)}`}
    >
      {children}
      {active && <Arrow className="sl-th-sort-arrow" aria-hidden="true" />}
    </button>
  )
}

function SessionRow({
  s,
  openSession,
  showProfile,
}: {
  s: TraceSession
  openSession: (id: string) => void
  /** Tag the row with its profile (when ALL profiles are shown) */
  showProfile: boolean
}) {
  const visibleSessionId = s.sourceSessionId ?? s.id
  const status = deriveStatus(s)
  const inputTokens = s.metrics.inputTokens ?? s.inputTokens ?? 0
  const outputTokens = s.metrics.outputTokens ?? s.outputTokens ?? 0
  const cacheRead = s.metrics.cacheReadTokens ?? 0
  const cacheWrite = s.metrics.cacheWriteTokens ?? 0
  const turns = s.totalTurns ?? s.metrics.userMessageCount
  const cost = s.estimatedCost != null ? `$${s.estimatedCost.toFixed(2)}` : '—'
  const label = s.displayTitle || s.name || visibleSessionId
  const toolCount = s.activityCounts?.toolCalls ?? 0
  const subagentCount = s.activityCounts?.subagents ?? 0
  const summary = s.summary || s.gitBranch || visibleSessionId
  const model = s.model || '—'

  return (
    <div
      role="button"
      tabIndex={0}
      className="sl-grid sl-row"
      onClick={() => openSession(s.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSession(s.id) }
      }}
    >
      <span className="sl-cell sl-session">
        <span className="sl-session-title-row">
          <span className="sl-session-title">{label}</span>
          {showProfile && s.profile && <span className="tag">{s.profile}</span>}
        </span>
        <span className="sl-session-summary">{summary}</span>
        <SessionIdCopyButton
          sessionId={s.id}
          displaySessionId={visibleSessionId}
          copySessionId={visibleSessionId}
          displayMode="head8"
          className="sl-session-id mono"
        />
      </span>
      <span className="sl-cell"><StatusCell status={status} compacted={s.metrics.isTruncated} /></span>
      <span className="sl-cell">
        <span className="chip is-mono sl-project" title={s.project}>
          <span className="sl-project-name">{shortPath(s.project)}</span>
        </span>
      </span>
      <span className="sl-cell sl-model mono" title={model}>{model}</span>
      <span className="sl-cell is-num num">{turns}</span>
      <span className="sl-cell is-num"><ActivityChips tools={toolCount} subagents={subagentCount} /></span>
      <span className="sl-cell is-num num">{fmtTok(inputTokens)} / {fmtTok(outputTokens)}</span>
      <span className="sl-cell is-num num">{fmtTok(cacheRead)} / {fmtTok(cacheWrite)}</span>
      <span className="sl-cell is-num num is-muted">{fmtDuration(s.durationMs)}</span>
      <span className="sl-cell is-num num" title={s.estimatedCost != null ? describeSessionCost(s) : undefined}>{cost}</span>
      <span className="sl-cell is-num num is-muted">{relativeTime(s.updatedAt || s.startedAt)}</span>
    </div>
  )
}

export function SessionsListPage() {
  const router = useRouter()
  const { toolId, href } = useAgentTool()

  const [q, setQ] = useState('')
  // The request waits for a pause in typing; the box shows each letter at once.
  const searchText = useDebouncedValue(q, SEARCH_DEBOUNCE_MS)
  // ?scope=live opens the Live list. Live is not saved: it shows what runs
  // now, so the page opens on the saved period.
  const searchParams = useSearchParams()
  const [live, setLive] = useState(() => searchParams?.get('scope') === 'live')
  const [sort, setSort] = useState<keyof typeof SORT_QUERY>('updated')
  const [order, setOrder] = useState<'asc' | 'desc'>('desc')
  const [groupByProject, setGroupByProject] = useState(false)
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set())
  // The page's period: the list shows sessions with a message in it.
  const [timeWindow, setTimeWindow] = useSessionsPeriod()

  const isMetricSort = sort === 'turns' || sort === 'cost' || sort === 'tokens' || sort === 'tools'

  /**
   * A click on the Live / period control.
   * WHY Live keeps the period: a click on a period after Live returns to it.
   *
   * @param id - 'live', or the clicked period
   */
  function handleShowClick(id: 'live' | TimeWindow) {
    setLive(id === 'live')
    if (id !== 'live') setTimeWindow(id)
  }

  function handleSortClick(col: keyof typeof SORT_QUERY) {
    if (sort === col) {
      setOrder(prev => prev === 'desc' ? 'asc' : 'desc')
    } else {
      setSort(col)
      setOrder('desc')
    }
  }

  const query = useMemo(() => {
    const next: Record<string, string> = {
      limit: isMetricSort ? '1000' : '100',
      sort: SORT_QUERY[sort] ?? 'updated_at',
      order,
    }
    const trimmedQuery = searchText.trim()
    if (trimmedQuery) next.q = trimmedQuery
    // Live: sessions active in the last 10 min, with no period, so a session
    // that started before midnight and still runs stays in the list.
    if (live) next.status = 'active'
    else next.window = timeWindow
    return next
  }, [searchText, sort, order, live, isMetricSort, timeWindow])

  const toolResult = useToolSessions(toolId, query)
  const { profiles } = useProfiles(toolId)
  const selectedProfile = useProfileStore((st) => st.profile)
  const showProfile = selectedProfile === null && profiles.length > 1

  const rawSessions = toolResult.sessions
  // Ingest filters by Live or period, and by search, so the list needs no filter here.
  const filtered = rawSessions
  const paginationTotal = toolResult.pagination?.total
  const loading = toolResult.loading
  const error = toolResult.error
  const indexing = toolResult.indexing
  const hasMore = toolResult.pagination?.hasMore ?? false
  const isLoadingMore = toolResult.isLoadingMore
  const loadMore = toolResult.loadMore

  function openSession(sessionId: string) {
    router.push(href('/sessions/' + sessionId))
  }

  function handleToggleGroupByProject() {
    if (groupByProject) setExpandedProjects(new Set())
    setGroupByProject((prev) => !prev)
  }

  const sessionCount = paginationTotal ?? filtered.length

  // Group sessions by project when groupByProject is active
  const groupedByProject = useMemo(() => {
    if (!groupByProject) return null
    const map: Record<string, TraceSession[]> = {}
    for (const s of filtered) {
      const key = s.project || '-'
      if (!map[key]) map[key] = []
      map[key].push(s)
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
  }, [filtered, groupByProject])

  if (indexing && rawSessions.length === 0) {
    return (
      <div className="sl-root">
        <div className="sl-empty is-page">
          <span className="status-pill is-pulsing sl-indexing">Indexing</span>
          <div className="sl-empty-title">Building index</div>
          <div className="sl-empty-body">Building the session index. The list refreshes when it is done.</div>
        </div>
      </div>
    )
  }

  if (loading && rawSessions.length === 0) {
    return (
      <div className="sl-loading">
        <div className="sl-loading-spinner" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="sl-root">
        <div className="sl-empty is-page">
          <div className="sl-empty-title">Ingest unreachable</div>
          <div className="sl-empty-body">Ensure the ingest service is running.</div>
        </div>
      </div>
    )
  }

  return (
    <div className="sl-root">
      {/* Page header: title, session count */}
      <div className="sl-head">
        <div>
          <h1 className="sl-title">Sessions</h1>
          <div className="sl-subline">
            {/* Tokens and cost of a period are in the Token usage tab. No
                turns: the rows' turns are whole sessions, so their sum does
                not match the period's turns on the overview. */}
            {sessionCount} sessions
          </div>
        </div>
      </div>

      {/* Filter row */}
      <div className="sl-filters">
        <label className="sl-search">
          <Search className="sl-search-icon" aria-hidden="true" />
          <input
            className="sl-search-input"
            placeholder="Search by title, project or id"
            aria-label="Search sessions"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <div role="group" aria-label="Live or period" className="seg">
          {SHOW_OPTIONS.map((option) => {
            const active = live ? option.id === 'live' : option.id === timeWindow
            return (
              <button
                key={option.id}
                type="button"
                className={active ? 'seg-option is-active' : 'seg-option'}
                aria-pressed={active}
                onClick={() => handleShowClick(option.id)}
              >
                {option.label}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={groupByProject}
          className="sl-switch"
          onClick={handleToggleGroupByProject}
        >
          <span className="sl-switch-track" aria-hidden="true" />
          Group by project
        </button>
      </div>

      <SessionsLegend />

      {/* Table card: sticky column headers, then rows (flat or grouped by project) */}
      <div className="card sl-table-card">
        <div className="sl-table">
          <div className="sl-grid sl-thead">
            <span className="sl-th">Session</span>
            <span className="sl-th">Status</span>
            <span className="sl-th">Project</span>
            <span className="sl-th">Model</span>
            <SortHeader col="turns" current={sort} order={order} onClick={handleSortClick} className="is-num">Turns</SortHeader>
            <span className="sl-th is-num">Tools</span>
            <SortHeader col="tokens" current={sort} order={order} onClick={handleSortClick} className="is-num">In / out</SortHeader>
            <span className="sl-th is-num" title="Cache tokens: read (earlier context reused) / written (stored for later turns)">Cache read / write</span>
            <span className="sl-th is-num">Duration</span>
            <SortHeader col="cost" current={sort} order={order} onClick={handleSortClick} className="is-num">Cost</SortHeader>
            <SortHeader col="updated" current={sort} order={order} onClick={handleSortClick} className="is-num">Updated</SortHeader>
          </div>

          {filtered.length === 0 ? (
            <div className="sl-empty">
              <div className="sl-empty-title">No match</div>
              <div className="sl-empty-body">Try clearing the search or status filter, or pick a longer period in the header.</div>
            </div>
          ) : groupedByProject ? (
            groupedByProject.map(([project, sessions]) => {
              const isOpen = expandedProjects.has(project)
              return (
                <div key={project}>
                  <button
                    type="button"
                    className="sl-group"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedProjects(prev => {
                      const next = new Set(prev)
                      if (next.has(project)) next.delete(project)
                      else next.add(project)
                      return next
                    })}
                  >
                    <ChevronRight className={`sl-group-chevron${isOpen ? ' is-open' : ''}`} aria-hidden="true" />
                    <span className="sl-group-name mono">{shortPath(project)}</span>
                    <span className="chip num">{sessions.length}</span>
                  </button>
                  {isOpen && sessions.map((s) => <SessionRow key={s.id} s={s} openSession={openSession} showProfile={showProfile} />)}
                </div>
              )
            })
          ) : (
            filtered.map((s) => <SessionRow key={s.id} s={s} openSession={openSession} showProfile={showProfile} />)
          )}
        </div>
        {hasMore && filtered.length > 0 && (
          <div className="sl-load-more">
            <button type="button" className="btn" onClick={() => loadMore()} disabled={isLoadingMore}>
              {isLoadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
