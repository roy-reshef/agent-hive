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
export type PricingStatus = 'priced' | 'partial' | 'unknown'
