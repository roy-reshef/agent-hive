/**
 * Overview Response Types
 *
 * TypeScript interfaces for all BFF overview endpoint response shapes.
 * Matches the ingest API contracts from ingest/api/overview.ts.
 *
 * @module types/overview
 */

// ============================================================================
// Aggregate Types
// ============================================================================

export interface OverviewAggregates {
  /** Main sessions active right now (a message or file change in the last 10 minutes) */
  liveSessionCount?: number
  /** Main sessions with activity in the window (the ones you started; subagents not included) */
  sessionCount: number
  /** Subagent sessions: helpers that a main session started */
  subagentCount?: number
  /** Your messages in main sessions */
  turnCount: number
  /** Task prompts that main sessions gave their subagents */
  subagentTurnCount?: number
  projectCount: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  totalTokens: number
  totalCost: number | null
  pricingStatus: PricingStatus
}

export interface DailyTokenUsage {
  date: string
  sessionCount: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  totalTokens: number
  cost: number | null
  pricingStatus: PricingStatus
}

/** Token usage of one local hour today (GET /overview/hourly-tokens). */
export interface HourlyTokenUsage {
  /** Local hour, 0 to 23 */
  hour: number
  sessionCount: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  totalTokens: number
}

export interface HourlyTokensResponse {
  /** Today's local date, YYYY-MM-DD */
  date: string
  /** Hours 0 to the current local hour, zero-filled */
  hours: HourlyTokenUsage[]
}

/** One plan limit window: percent used (0-100, above 100 once over) and its reset time. */
export interface UsageWindow {
  percent: number
  resetsAt: string | null
}

/** Plan usage of one profile (GET /plan-usage): what Claude Code's /usage shows. */
export interface ProfilePlanUsage {
  name: string
  /** live: asked Anthropic now; saved: Claude Code's last reading; none: no data */
  source: 'live' | 'saved' | 'none'
  fetchedAt: string | null
  usage: {
    fiveHour: UsageWindow | null
    sevenDay: UsageWindow | null
    scoped: Array<{ label: string; percent: number; resetsAt: string | null }>
  } | null
  /** Why live numbers are missing (saved numbers may still be shown) */
  error?: string
}

export interface PlanUsageResponse {
  profiles: ProfilePlanUsage[]
}

export interface DailyTokensResponse {
  days: DailyTokenUsage[]
}

// ============================================================================
// Model Ranking Types
// ============================================================================

export interface ModelRanking {
  name: string
  sessionCount: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  totalTokens: number
  sharePercent: number
  cost: number | null
  pricingStatus: PricingStatus
}

export interface TopModelsResponse {
  models: ModelRanking[]
}

// ============================================================================
// Project Ranking Types
// ============================================================================

export interface ProjectRanking {
  project: string
  sessionCount: number
  turnCount: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  totalTokens: number
  rankWeight: number
  cost: number | null
  pricingStatus: PricingStatus
}

export interface TopProjectsResponse {
  projects: ProjectRanking[]
}

// ============================================================================
// Shared Types
// ============================================================================

/** Overview time windows offered in the UI. The ingest API also accepts window=all for scripts. */
export type TimeWindow = 'today' | '7d' | '30d'

// ============================================================================
// Attention metrics (GET /overview/metrics)
// ============================================================================

/** A wait for you at least this long is late (same as MISSION_LATE_MS in lib/hive/missions). */
export const METRICS_LATE_MS = 5 * 60_000

/** The waits of one kind in one period. */
export interface WaitStats {
  /** Waits with a known end */
  count: number
  /** Waits with no known end: open now, or ended with no look or answer */
  unfinished: number
  /** Median length in ms; null when there is no wait with a known end */
  medianMs: number | null
  longestMs: number | null
  /** Waits of METRICS_LATE_MS or more */
  late: number
}

/** What the agents waited for you in one period. */
export interface AttentionMetrics {
  /** A finished turn, until you first looked at its session page */
  seen: WaitStats
  /** A question or a permission prompt, until you answered */
  answered: WaitStats
  /** The most finished turns not seen yet, at one moment */
  mostUnseen: number
  /** The most agents live, at one moment */
  mostLive: number
}

export interface AttentionMetricsDay extends AttentionMetrics {
  /** Local day, YYYY-MM-DD */
  date: string
}

export interface AttentionMetricsResponse {
  /** When the log of the scope starts; null when it is empty */
  since: string | null
  totals: AttentionMetrics
  /** One entry per local day of the window, oldest first */
  days: AttentionMetricsDay[]
}
export type PricingStatus = 'priced' | 'partial' | 'unknown'
