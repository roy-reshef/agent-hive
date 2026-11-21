/**
 * Response shapes of the ingest REST API that the BFF and the browser share.
 *
 * WHY one file: the BFF passes these bodies through unchanged, so ingest, the
 * BFF (lib/agent-tools/server-adapter.ts) and the client hooks read the same
 * shape. A changed field then fails the compiler in each layer, instead of
 * one copy drifting from the others.
 */

import type { TraceSession, TraceTurn } from './trace'

/** Paging block of a list response (sessions, turns). */
export interface ApiPagination {
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

/** GET /api/v1/sessions: one page of sessions. */
export interface SessionListResult {
  sessions: TraceSession[]
  pagination: ApiPagination
}

/** GET /api/v1/sessions/:id/turns: one page of assembled turns. */
export interface TurnsListResult {
  sessionId: string
  turns: TraceTurn[]
  pagination: ApiPagination
}

/** The sync scheduler part of GET /health that the UI reads. */
export interface IngestSchedulerHealth {
  active?: boolean
  queued?: boolean
  activeSourceType?: string | null
}

/** GET /health: readiness, version and sync state of ingest. */
export interface IngestHealthResponse {
  status: string
  ready?: boolean
  version?: string
  sync?: {
    phase?: string | null
    currentSource?: string | null
    scheduler?: IngestSchedulerHealth | null
  } | null
}
