'use client'

import { HelpTip } from '@/components/ui/help-tip'
import { Skeleton } from '@/components/ui/skeleton'
import { formatTokens } from '@/lib/format'
import type { ModelRanking, PricingStatus } from '@/types/overview'

// ============================================================================
// Constants
// ============================================================================

const MODEL_COLORS = [
  'var(--accent)',
  'var(--cat-cyan)',
  'var(--cat-orange)',
  'var(--cat-magenta)',
  'var(--cat-mint)',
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
 * Ranked list of models: colour square and name, value and share, and a share
 * bar under each row. The first row is the leader. --c is the row colour,
 * --w the share bar width.
 *
 * @param items - Models in rank order
 * @param sortBy - 'tokens' shows token totals, 'cost' shows cost
 */
function RankingRows({ items, sortBy }: { items: ModelRanking[]; sortBy: string }) {
  return (
    <div className="ranking-list">
      {items.map((model, i) => (
        <div
          key={model.name}
          className="ranking-row"
          style={{ '--c': MODEL_COLORS[i] ?? 'var(--accent-dim)' } as React.CSSProperties}
        >
          <span className="ranking-row-name" title={model.name}>
            <span className="ranking-row-swatch" />
            <span className="ranking-row-label mono">{model.name}</span>
          </span>
          <span className="ranking-row-num num">
            {sortBy === 'cost' ? fmtCost(model.cost, model.pricingStatus) : fmtTokens(model.totalTokens)}
            {' · '}
            {model.sharePercent.toFixed(1)}%
          </span>
          <span className="ranking-row-bar">
            <span
              className="ranking-row-bar-fill"
              style={{ '--w': `${model.sharePercent}%` } as React.CSSProperties}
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

interface TopModelsTableProps {
  models: ModelRanking[]
  loading: boolean
  error?: string | null
  sortBy: string
  onSortChange: (sortBy: string) => void
}

// ============================================================================
// Component
// ============================================================================

/**
 * "Top models" list of the Hive panel's Models & projects tab, with the
 * tokens / cost toggle.
 */
export function TopModelsTable({ models, loading, error, sortBy, onSortChange }: TopModelsTableProps) {
  return (
    <div className="ranking-card">
      <div className="card-head">
        <span className="card-title">
          Top models
          <HelpTip topic="Top models"><p>Models ranked by tokens, or by estimated cost with the Cost switch, in this period. The bar shows each model&apos;s share of the total; the first row is the leader.</p></HelpTip>
        </span>
        <SortToggle sortBy={sortBy} onSortChange={onSortChange} />
      </div>
      {loading ? (
        <RankingSkeleton />
      ) : error ? (
        <p className="hive-panel-message">Load error: {error}</p>
      ) : models.length === 0 ? (
        <p className="hive-panel-message">No models found for the selected time window.</p>
      ) : (
        <RankingRows items={models} sortBy={sortBy} />
      )}
    </div>
  )
}
