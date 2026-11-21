/**
 * Sessions API Routes
 *
 * REST API endpoints for session listing and detail retrieval.
 * Provides filtering by source, project, status with pagination and sorting.
 *
 * @module ingest/api/sessions
 */

import { Hono } from 'hono';
import { getDatabase } from '../db';
import { isTraceSource, TraceSession, SessionStatus, TraceSource, type CostParts } from '@/types/trace';
import {
  estimateModelCost,
  rollUpCosts,
  sumCostParts,
  type PricingStatus,
  type TokenUsageForPricing,
} from '../pricing/model-pricing.js';
import { getDisplayModelName } from '../pricing/normalize-model.js';
import { profileFilter, profileOfPath, UNKNOWN_PROFILE_ERROR } from './profiles.js';
import { parsePagination } from './params.js';
import type { SessionListResult } from '../../types/api.js';
import { sessionTotalTokensSql } from '../tokens.js';

export const sessionsRoutes = new Hono();

const VALID_SESSION_SORTS = [
  'updated_at',
  'started_at',
  'ended_at',
  'title',
  'project',
  'turns',
  'tokens',
  'cost',
  'activity',
] as const;

function column(alias: string | undefined, name: string): string {
  return alias ? `${alias}.${name}` : name;
}

/**
 * How recent a session's last activity must be for the session to count as live.
 *
 * WHY: Claude Code writes no "session ended" record, so the only signal that
 * works everywhere (also without tmux) is recent writes: the last line timestamp
 * or the file mtime. 10 minutes covers normal pauses, such as long tool runs,
 * and drops a closed session from LIVE soon after.
 */
export const LIVE_WINDOW_MS = 10 * 60 * 1000;

/**
 * ISO timestamp before which activity no longer counts as live.
 *
 * @param nowMs - Current time in epoch milliseconds
 */
export function liveThresholdIso(nowMs: number): string {
  return new Date(nowMs - LIVE_WINDOW_MS).toISOString();
}

/**
 * Status to show for a session.
 *
 * WHAT: a stored 'idle' or 'active' becomes 'active' when the last activity is
 * within LIVE_WINDOW_MS of now, else 'idle'. Other statuses (error, aborted)
 * pass through.
 * WHY: liveness depends on when the session is read, not when it was parsed,
 * so it is derived at read time instead of stored.
 *
 * @param stored    - Status column value
 * @param updatedAt - Latest of ended_at, started_at and file_mtime (ISO, UTC)
 * @param nowMs     - Current time in epoch milliseconds
 */
export function deriveSessionStatus(
  stored: string,
  updatedAt: string | null | undefined,
  nowMs: number
): SessionStatus {
  if (stored !== 'idle' && stored !== 'active') return stored as SessionStatus;
  return updatedAt && updatedAt >= liveThresholdIso(nowMs) ? 'active' : 'idle';
}

export function updatedAtExpr(alias?: string): string {
  return `MAX(COALESCE(${column(alias, 'ended_at')}, ''), COALESCE(${column(alias, 'started_at')}, ''), COALESCE(${column(alias, 'file_mtime')}, ''))`;
}

const TIME_WINDOWS = ['today', '7d', '30d', 'all'] as const;

/** True for a period the app offers: today, 7d, 30d, or all (no bound). */
export function isTimeWindow(value: string): value is typeof TIME_WINDOWS[number] {
  return (TIME_WINDOWS as readonly string[]).includes(value);
}

/**
 * SQL for the start of a window as a UTC ISO string, to compare with message
 * timestamps (stored as UTC ISO strings, so a plain string compare works).
 *
 * WHY these bounds: they match the token rollups (getRollupDateCondition in
 * overview.ts): Today starts at local midnight, 7D and 30D at local midnight
 * 6 and 29 days ago. So sessions, turns and tokens of one window cover the
 * same time on every page.
 *
 * @returns null for the all-time window (no bound)
 */
export function activityStartSql(window: string): string | null {
  const days = window === 'today' ? 0 : window === '7d' ? 6 : window === '30d' ? 29 : null;
  if (days === null) return null;
  return `strftime('%Y-%m-%dT%H:%M:%fZ', datetime('now', 'localtime', 'start of day', '-${days} days'), 'utc')`;
}

export function sessionDisplayTitleExpr(alias?: string): string {
  return `COALESCE(${column(alias, 'name')}, ${column(alias, 'project')} || ' — ' || COALESCE(substr(${column(alias, 'started_at')}, 1, 10), 'unknown'))`;
}

function isValidSessionSort(sort: string): sort is typeof VALID_SESSION_SORTS[number] {
  return (VALID_SESSION_SORTS as readonly string[]).includes(sort);
}

interface SessionDisplayTitleParts {
  displayTitle?: string | null;
  name?: string | null;
  project: string;
  startedAt?: string | null;
  updatedAt?: string | null;
}

export function resolveSessionDisplayTitle({
  displayTitle,
  name,
  project,
  startedAt,
  updatedAt,
}: SessionDisplayTitleParts): string {
  return displayTitle || name || `${project} — ${(startedAt ?? updatedAt)?.split('T')[0] || 'unknown'}`;
}

// ============================================================================
// GET /api/v1/sessions - List sessions
// ============================================================================

sessionsRoutes.get('/api/v1/sessions', (c) => {
  // Parse query parameters
  const source = c.req.query('source') as TraceSource | null;
  const project = c.req.query('project') || null;
  const status = c.req.query('status') as SessionStatus | 'truncated' | null;
  const q = (c.req.query('q') || c.req.query('search') || '').trim();
  const sort = c.req.query('sort') || 'updated_at';
  const order = c.req.query('order') || 'desc'; // asc or desc
  const includeChildren = c.req.query('includeChildren') === 'true';
  const window = c.req.query('window') || null;

  // Parse and validate limit/offset (reject negative values, cap the limit)
  const page = parsePagination(c.req.query('limit'), c.req.query('offset'), 50);
  if ('error' in page) return c.json({ error: page.error }, 400);
  const { offset, limit: cappedLimit } = page;

  if (source && !isTraceSource(source)) {
    return c.json({ error: 'Invalid source parameter' }, 400);
  }

  if (status && !['active', 'idle', 'aborted', 'error', 'unknown', 'truncated'].includes(status)) {
    return c.json({ error: 'Invalid status parameter' }, 400);
  }

  if (window && !isTimeWindow(window)) {
    return c.json({ error: 'Invalid window parameter. Must be "today", "7d", "30d", or "all"' }, 400);
  }

  // Validate sort parameter (only allow safe column names/aliases)
  if (!isValidSessionSort(sort)) {
    return c.json({ error: 'Invalid sort parameter. Must be one of: updated_at, started_at, ended_at, title, project, turns, tokens, cost, activity' }, 400);
  }

  // Validate order parameter
  if (order !== 'asc' && order !== 'desc') {
    return c.json({ error: 'Invalid order parameter. Must be "asc" or "desc"' }, 400);
  }

  const profileCond = profileFilter(c.req.query('profile'), 's.id');
  if (profileCond === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);

  const db = getDatabase();

  // Build query conditions
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (profileCond) {
    conditions.push(profileCond.sql);
    params.push(...profileCond.params);
  }

  if (source) {
    conditions.push('s.source = ?');
    params.push(source);
  }

  if (project) {
    conditions.push('s.project = ?');
    params.push(project);
  }

  if (status) {
    if (status === 'truncated') {
      conditions.push('s.is_truncated = 1');
    } else if (status === 'active' || status === 'idle') {
      // Same rule as deriveSessionStatus(), in SQL.
      conditions.push(
        `s.status IN ('active', 'idle') AND ${updatedAtExpr('s')} ${status === 'active' ? '>=' : '<'} ?`
      );
      params.push(liveThresholdIso(Date.now()));
    } else {
      conditions.push('s.status = ?');
      params.push(status);
    }
  }

  if (q) {
    const like = `%${q.toLowerCase()}%`;
    conditions.push(`(
      LOWER(COALESCE(s.name, '')) LIKE ?
      OR LOWER(s.project) LIKE ?
      OR LOWER(s.id) LIKE ?
    )`);
    params.push(like, like, like);
  }

  // A session is in the period when it has a message in it (also when it
  // started earlier): the rule the overview uses to count sessions.
  const activityStart = window ? activityStartSql(window) : null;
  if (activityStart) {
    conditions.push(`EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.timestamp >= ${activityStart})`);
  }

  if (!includeChildren) {
    conditions.push('(s.relationship_type IS NULL OR s.relationship_type = ?)');
    params.push('root');
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  // Get total count
  const countResult = db.prepare(`
    SELECT COUNT(*) as total
    FROM sessions s
    ${whereClause}
  `).get(...params) as { total: number };

  // Get sessions
  const orderBy =
    sort === 'updated_at' ? 'updated_at'
      : sort === 'ended_at' ? 'ended_at'
        : sort === 'started_at' ? 'started_at'
          : sort === 'title' ? 'display_title'
            : sort === 'project' ? 'project'
              : sort === 'turns' ? 'user_message_count'
                : sort === 'activity' ? 'activity_count'
                  // Cost is priced in code (sortByEstimatedCost below); SQL
                  // gives the update order for equal costs.
                  : sort === 'cost' ? 'updated_at'
                    : 'computed_total_tokens';
  const orderDir = order === 'asc' ? 'ASC' : 'DESC';
  const sortByCost = sort === 'cost';

  const sessions = db.prepare(`
    SELECT
      s.id, s.source, s.project, s.name, s.started_at, s.ended_at, s.status,
      s.root_session_id, s.parent_session_id, s.relationship_type, s.source_session_id,
      s.message_count, s.user_message_count, s.total_output_tokens, s.total_input_tokens,
      s.total_cache_read_tokens, s.total_cache_write_tokens, s.total_reasoning_tokens, s.total_tokens,
      s.has_tool_calls, s.parser_malformed_lines, s.is_truncated, s.termination_status,
      s.last_sync_at, s.file_mtime, s.file_path, s.cwd, s.git_branch,
      ${updatedAtExpr('s')} as updated_at,
      ${sessionDisplayTitleExpr('s')} as display_title,
      ${sessionTotalTokensSql('s')} as computed_total_tokens,
      (
        SELECT m.model
        FROM messages m
        WHERE m.session_id = s.id
          AND TRIM(COALESCE(m.model, '')) <> ''
          AND m.model <> '<synthetic>'
        ORDER BY m.ordinal DESC
        LIMIT 1
      ) as model,
      (
        SELECT m.content
        FROM messages m
        WHERE m.session_id = s.id
          AND m.role = 'user'
          AND TRIM(COALESCE(m.content, '')) <> ''
        ORDER BY m.ordinal ASC
        LIMIT 1
      ) as summary,
      (
        SELECT COUNT(*)
        FROM tool_calls tc
        WHERE tc.session_id = s.id
      ) as tool_call_count,
      (
        SELECT COUNT(*)
        FROM subagent_links sl
        WHERE sl.session_id = s.id
      ) as subagent_count,
      (
        (SELECT COUNT(*) FROM tool_calls tc WHERE tc.session_id = s.id)
        + (SELECT COUNT(*) FROM subagent_links sl WHERE sl.session_id = s.id)
      ) as activity_count
    FROM sessions s
    ${whereClause}
    ORDER BY ${orderBy} ${orderDir} NULLS LAST, updated_at DESC, id ASC
    ${sortByCost ? '' : 'LIMIT ? OFFSET ?'}
  `).all(...params, ...(sortByCost ? [] : [cappedLimit, offset])) as SessionRow[];

  const modelUsage = getSessionModelUsage(db, sessions.map((row) => row.id));

  const responseBody: SessionListResult = {
    sessions: sortByCost
      ? sortByEstimatedCost(sessions.map(row => parseSessionRow(row, modelUsage.get(row.id))), orderDir)
        .slice(offset, offset + cappedLimit)
      : sessions.map(row => parseSessionRow(row, modelUsage.get(row.id))),
    pagination: {
      total: countResult.total,
      limit: cappedLimit,
      offset,
      hasMore: offset + cappedLimit < countResult.total
    }
  };

  return c.json(responseBody);
});

// ============================================================================
// GET /api/v1/sessions/:id - Get session by ID
// ============================================================================

sessionsRoutes.get('/api/v1/sessions/:id', (c) => {
  const sessionId = c.req.param('id');

  // Validate session ID format BEFORE DB access (prevent injection via format check)
  if (!/^[a-zA-Z0-9:\-_.]{1,256}$/.test(sessionId)) {
    return c.json({ error: 'Invalid session ID format', sessionId }, 400);
  }

  const db = getDatabase();

  const session = db.prepare(`
    SELECT
      s.id, s.source, s.project, s.name, s.started_at, s.ended_at, s.status,
      s.root_session_id, s.parent_session_id, s.relationship_type, s.source_session_id,
      s.message_count, s.user_message_count, s.total_output_tokens, s.total_input_tokens,
      s.total_cache_read_tokens, s.total_cache_write_tokens, s.total_reasoning_tokens, s.total_tokens,
      s.has_tool_calls, s.parser_malformed_lines, s.is_truncated, s.termination_status,
      s.last_sync_at, s.file_mtime, s.file_path, s.cwd, s.git_branch,
      ${updatedAtExpr('s')} as updated_at,
      ${sessionDisplayTitleExpr('s')} as display_title,
      ${sessionTotalTokensSql('s')} as computed_total_tokens,
      (
        SELECT m.model
        FROM messages m
        WHERE m.session_id = s.id
          AND TRIM(COALESCE(m.model, '')) <> ''
          AND m.model <> '<synthetic>'
        ORDER BY m.ordinal DESC
        LIMIT 1
      ) as model,
      (
        SELECT m.content
        FROM messages m
        WHERE m.session_id = s.id
          AND m.role = 'user'
          AND TRIM(COALESCE(m.content, '')) <> ''
        ORDER BY m.ordinal ASC
        LIMIT 1
      ) as summary,
      (
        SELECT COUNT(*)
        FROM tool_calls tc
        WHERE tc.session_id = s.id
      ) as tool_call_count,
      (
        SELECT COUNT(*)
        FROM subagent_links sl
        WHERE sl.session_id = s.id
      ) as subagent_count
    FROM sessions s
    WHERE s.id = ?
  `).get(sessionId) as SessionRow | undefined;

  if (!session) {
    return c.json({
      error: 'Session not found',
      sessionId
    }, 404);
  }

  return c.json(parseSessionRow(session, getSessionModelUsage(db, [session.id]).get(session.id)));
});

// ============================================================================
// Types
// ============================================================================

interface SessionRow {
  id: string;
  source: string;
  project: string;
  name: string | null;
  started_at: string | null;
  ended_at: string | null;
  status: string;
  root_session_id: string | null;
  parent_session_id: string | null;
  relationship_type: string | null;
  source_session_id: string | null;
  message_count: number;
  user_message_count: number;
  total_output_tokens: number;
  total_input_tokens: number;
  total_cache_read_tokens?: number;
  total_cache_write_tokens?: number;
  total_reasoning_tokens?: number;
  total_tokens?: number;
  has_tool_calls: number;
  parser_malformed_lines: number;
  is_truncated: number;
  termination_status: string | null;
  last_sync_at: string | null;
  file_mtime: string | null;
  file_path?: string | null;
  updated_at: string | null;
  cwd: string | null;
  git_branch: string | null;
  display_title?: string | null;
  computed_total_tokens?: number;
  model?: string | null;
  summary?: string | null;
  tool_call_count?: number;
  subagent_count?: number;
}

// ============================================================================
// Helpers
// ============================================================================

/** One model's tokens in a session ('' when the model is unknown). */
export interface SessionModelUsage extends TokenUsageForPricing {
  model: string;
}

/**
 * Token usage per model of each session, from the daily rollup.
 *
 * WHY: the rollup has one row per session, day and model, so it gives each
 * model's share of a session without reading the messages.
 */
function getSessionModelUsage(db: ReturnType<typeof getDatabase>, sessionIds: string[]): Map<string, SessionModelUsage[]> {
  if (sessionIds.length === 0) return new Map();
  const rows = db.prepare(`
    SELECT
      session_id, model,
      SUM(input_tokens) AS input_tokens,
      SUM(output_tokens) AS output_tokens,
      SUM(cache_read_tokens) AS cache_read_tokens,
      SUM(cache_write_tokens) AS cache_write_tokens,
      SUM(reasoning_tokens) AS reasoning_tokens
    FROM session_token_daily
    WHERE session_id IN (SELECT value FROM json_each(?))
    GROUP BY session_id, model
  `).all(JSON.stringify(sessionIds)) as Array<{
    session_id: string;
    model: string;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    reasoning_tokens: number;
  }>;
  const bySession = new Map<string, SessionModelUsage[]>();
  for (const row of rows) {
    const usage: SessionModelUsage = {
      model: row.model,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cacheReadTokens: row.cache_read_tokens,
      cacheWriteTokens: row.cache_write_tokens,
      reasoningTokens: row.reasoning_tokens,
    };
    bySession.set(row.session_id, [...(bySession.get(row.session_id) ?? []), usage]);
  }
  return bySession;
}

/**
 * Estimated cost of a session: each model's tokens at that model's price.
 *
 * WHY: a session can switch models (for example Opus, then Haiku). Pricing
 * all its tokens at the latest model gave a wrong cost when prices differ.
 *
 * WHAT: prices each usage row with its own model; a row without one ('' or
 * '<synthetic>') uses `latestModel`. Without usage rows (none written yet),
 * prices `totals` at `latestModel`. The status is 'partial'
 * when some of the tokens have no known price. `parts` splits the cost by
 * token type, for the cost tooltip.
 */
export function estimateSessionCost(
  usage: SessionModelUsage[],
  latestModel: string | null | undefined,
  totals: TokenUsageForPricing,
): { cost: number | null; pricingStatus: PricingStatus; parts?: CostParts } {
  if (usage.length === 0) {
    const { cost, pricingStatus, parts } = estimateModelCost(latestModel, totals);
    return { cost, pricingStatus, parts };
  }
  const modelOf = (model: string) => (['', '<synthetic>'].includes(model.trim()) ? latestModel : model);
  const estimates = usage.map((row) => estimateModelCost(modelOf(row.model), row));
  const { cost, pricingStatus } = rollUpCosts(estimates);
  return { cost, pricingStatus, parts: sumCostParts(estimates) };
}

/**
 * Sorts sessions by estimated cost; sessions without a cost go last.
 *
 * WHY in code, not SQL: the cost is priced in code, per model
 * (estimateSessionCost), so SQL has no cost to sort by.
 *
 * WHAT: a stable sort, so sessions with equal cost keep their order.
 */
export function sortByEstimatedCost<T extends { estimatedCost?: number | null }>(sessions: T[], order: 'ASC' | 'DESC'): T[] {
  const sign = order === 'ASC' ? 1 : -1;
  return [...sessions].sort((a, b) => {
    if (a.estimatedCost == null || b.estimatedCost == null) {
      return Number(a.estimatedCost == null) - Number(b.estimatedCost == null);
    }
    return sign * (a.estimatedCost - b.estimatedCost);
  });
}

function parseSessionRow(row: SessionRow, modelUsage: SessionModelUsage[] = [], nowMs: number = Date.now()): TraceSession {
  const inputTokens = row.total_input_tokens || 0;
  const outputTokens = row.total_output_tokens || 0;
  const cacheReadTokens = row.total_cache_read_tokens || 0;
  const cacheWriteTokens = row.total_cache_write_tokens || 0;
  const reasoningTokens = row.total_reasoning_tokens || 0;
  const channelTotal = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens + reasoningTokens;
  const totalTokens = row.total_tokens || row.computed_total_tokens || channelTotal;

  const costEstimate = estimateSessionCost(modelUsage, row.model, {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
  });

  const summary = normalizeSummary(row.summary);
  const toolCalls = row.tool_call_count || 0;
  const subagents = row.subagent_count || 0;

  return {
    id: row.id,
    source: row.source as TraceSource,
    project: row.project,
    profile: profileOfPath(row.file_path),
    name: row.name || undefined,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    updatedAt: row.updated_at || undefined,
    lastSyncAt: row.last_sync_at || undefined,
    status: deriveSessionStatus(row.status, row.updated_at, nowMs),
    rootSessionId: row.root_session_id || undefined,
    parentSessionId: row.parent_session_id || undefined,
    relationshipType: (row.relationship_type as TraceSession['relationshipType']) || undefined,
    sourceSessionId: row.source_session_id || undefined,
    cwd: row.cwd || undefined,
    gitBranch: row.git_branch || undefined,
    model: getDisplayModelName(row.model) || undefined,
    summary: summary || undefined,
    metrics: {
      messageCount: row.message_count,
      userMessageCount: row.user_message_count,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      reasoningTokens,
      totalTokens,
      hasToolCalls: row.has_tool_calls === 1,
      terminationStatus: row.termination_status || undefined,
      parserMalformedLines: row.parser_malformed_lines,
      isTruncated: row.is_truncated === 1
    },
    turns: [], // Turns loaded separately via /sessions/:id/turns
    activityCounts: {
      toolCalls,
      skills: 0,
      subagents,
      thinking: 0,
      system: row.parser_malformed_lines > 0 || row.is_truncated === 1 ? 1 : 0,
    },
    // Enrichment fields
    displayTitle: resolveSessionDisplayTitle({
      displayTitle: row.display_title,
      name: row.name,
      project: row.project,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
    }),
    durationMs: row.started_at && row.ended_at
      ? new Date(row.ended_at).getTime() - new Date(row.started_at).getTime()
      : null,
    totalTurns: row.user_message_count,
    inputTokens,
    outputTokens,
    estimatedCost: costEstimate.cost,
    estimatedCostParts: costEstimate.parts,
    costPricingStatus: costEstimate.pricingStatus,
  };
}

export function normalizeSummary(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = value.replace(/\s+/g, ' ').trim();
  if (!compact) return null;
  return compact.length > 180 ? `${compact.slice(0, 177)}...` : compact;
}
