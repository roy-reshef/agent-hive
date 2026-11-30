'use client'

/**
 * Agent Tool Client Hooks
 *
 * WHAT: one import path for the tool context, the BFF data hooks and the
 * live updates. The code lives in lib/agent-tools/client/:
 * - context.tsx:        AgentToolProvider, useAgentTool
 * - api.ts:             fetch layer and response cache for the BFF
 * - session-hooks.ts:   session list, session detail, turns
 * - overview-hooks.ts:  profiles, totals, token charts, rankings, live agents, plan usage
 * - live-updates.ts:    SSE stream and the sessions-refresh event
 * WHY a barrel: components and tests keep importing from this path.
 * Named exports only: a 'use client' module may not use `export *`.
 *
 * Data hooks use the BFF proxy at /api/agent-tools/[tool]/...; they NEVER
 * call ingest directly.
 */

export { AgentToolContext, AgentToolProvider, useAgentTool } from './client/context'
export { IngestIndexingError, clearToolApiCacheForTests, withProfile } from './client/api'
export { useToolSessions, useSessionDetail, mergeTurns, useSessionTurns } from './client/session-hooks'
export {
  useProfiles,
  useOverviewAggregates,
  LIVE_AGENTS_POLL_MS,
  useLiveAgents,
  useAllLiveAgents,
  PLAN_USAGE_POLL_MS,
  usePlanUsage,
  useHourlyTokens,
  useDailyTokens,
  useAttentionMetrics,
  useTopModels,
  useTopProjects,
} from './client/overview-hooks'
export type { ProfilesResponse } from './client/overview-hooks'
export {
  SESSION_REFRESH_EVENT,
  SSE_RECONNECTED_EVENT,
  notifySessionsRefresh,
  useSSE,
  useSessionEvents,
  useIngestLiveUpdates,
} from './client/live-updates'
export type { IngestLiveUpdateStatus, SSEEvent } from './client/live-updates'
