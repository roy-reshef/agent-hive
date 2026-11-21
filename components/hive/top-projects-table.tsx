'use client'

import { HelpTip } from '@/components/ui/help-tip'
import { shortPath } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { formatTokens } from '@/lib/format'
import type { PricingStatus, ProjectRanking } from '@/types/overview'

// ============================================================================
// Constants
// ============================================================================

const PROJECT_COLORS = [
  'var(--accent)',
  'var(--cat-cyan)',
  'var(--cat-orange)',
  'var(--cat-magenta)',
  'var(--cat-mint)',
  'var(--cat-violet)',
  'var(--cat-red)',
  'var(--cat-periwinkle)',
]

const SORT_MODES = ['tokens', 'cost'] as const

// ============================================================================
// Helpers
// ============================================================================

/** This table's rounding (no B unit), from the one token formatter. */
function fmtTokens(n: number): string {
  return formatTokens(n, { maxUnit: 'M' })
}

function fmtCost(n: number | null, status?: PricingStatus): string {
  if (n == null) return '—'
  const value = n < 0.01 ? n.toFixed(4) : n < 1 ? n.toFixed(3) : n.toFixed(2)
  return `${status === 'partial' ? '~' : ''}$${value}`
}

// ============================================================================
// Sort Toggle
// ============================================================================

/**
 * Small segmented control in the card head: rank by tokens or by cost.
 */
function SortToggle({
  sortBy,
  onSortChange,
}: {
  sortBy: string
  onSortChange: (v: string) => void
}) {
  return (
    <span className="seg is-small">
      {SORT_MODES.map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => onSortChange(mode)}
          className={sortBy === mode ? 'seg-option is-active' : 'seg-option'}
        >
          {mode === 'tokens' ? 'Tokens' : 'Cost'}
        </button>
      ))}
    </span>
  )
}

// ============================================================================
// Ranking rows
// ============================================================================

/**
 * Ranked list of projects: colour square and short path, value and share, and
 * a share bar under each row. The first row is the leader. --c is the row
 * colour, --w the share bar width.
 *
 * @param items - Projects in rank order
 * @param sortBy - 'tokens' shows token totals, 'cost' shows cost
 */
function RankingRows({ items, sortBy }: { items: ProjectRanking[]; sortBy: string }) {
  return (
    <div className="ranking-list">
      {items.map((proj, i) => (
        <div
          key={proj.project}
          className="ranking-row"
          style={{ '--c': PROJECT_COLORS[i] ?? 'var(--accent-dim)' } as React.CSSProperties}
        >
          <span className="ranking-row-name" title={proj.project}>
            <span className="ranking-row-swatch" />
            <span className="ranking-row-label mono">{shortPath(proj.project)}</span>
          </span>
          <span className="ranking-row-num num">
            {sortBy === 'cost' ? fmtCost(proj.cost, proj.pricingStatus) : fmtTokens(proj.totalTokens)}
            {' · '}
            {proj.rankWeight.toFixed(1)}%
          </span>
          <span className="ranking-row-bar">
            <span
              className="ranking-row-bar-fill"
              style={{ '--w': `${proj.rankWeight}%` } as React.CSSProperties}
            />
          </span>
        </div>
      ))}
    </div>
  )
}

// ============================================================================
// Skeleton
// ============================================================================

function RankingSkeleton() {
  return (
    <div className="ranking-list">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="ranking-skel-row">
          <Skeleton className="ranking-skel-line" />
          <Skeleton className="ranking-skel-bar" />
        </div>
      ))}
    </div>
  )
}

// ============================================================================
// Props
// ============================================================================

interface TopProjectsTableProps {
  projects: ProjectRanking[]
  loading: boolean
  error?: string | null
  sortBy: string
  onSortChange: (sortBy: string) => void
}

// ============================================================================
// Component
// ============================================================================

/**
 * "Top projects" list of the Hive panel's Models & projects tab, with the
 * tokens / cost toggle.
 */
export function TopProjectsTable({ projects, loading, error, sortBy, onSortChange }: TopProjectsTableProps) {
  return (
    <div className="ranking-card">
      <div className="card-head">
        <span className="card-title">
          Top projects
          <HelpTip topic="Top projects"><p>Projects (the working folders your sessions ran in) ranked by tokens, or by estimated cost with the Cost switch, in this period. The bar shows each project&apos;s share of the total.</p></HelpTip>
        </span>
        <SortToggle sortBy={sortBy} onSortChange={onSortChange} />
      </div>
      {loading ? (
        <RankingSkeleton />
      ) : error ? (
        <p className="hive-panel-message">Load error: {error}</p>
      ) : projects.length === 0 ? (
        <p className="hive-panel-message">No projects found for the selected time window.</p>
      ) : (
        <RankingRows items={projects} sortBy={sortBy} />
      )}
    </div>
  )
}
